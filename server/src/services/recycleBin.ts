/**
 * 把文件放进 Windows 回收站，全软件删除原图只走这里。绝不彻底删除：
 * Windows 在真正动手前会告诉我们这个文件能不能进回收站（PreDeleteItem 的 TSF_DELETE_RECYCLE_IF_POSSIBLE），
 * 不能进就中止，文件留在原处。网络位置、没有回收站的磁盘都会走到这一步；另按卷检查回收站开关、容量和已用空间。
 * Node 没有回收站接口，用系统自带的 PowerShell 调用 Windows 的 IFileOperation；一次删除只开一个进程，逐个文件问答。
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { lstat } from 'node:fs/promises'
import { createInterface } from 'node:readline'

/** no-bin 进不了回收站；missing 文件不在；in-use 被别的软件占用；denied 没有权限；failed 其他 */
const FAILURES = ['unconfirmed', 'not-file', 'folder', 'symlink', 'junction', 'cloud-only', 'no-bin', 'no-space', 'too-long', 'unsafe-path', 'changed', 'missing', 'in-use', 'denied', 'failed'] as const
export type RecycleFailure = typeof FAILURES[number]
/** null 表示已经放进回收站 */
export type RecycleOutcome = RecycleFailure | null

export interface Recycler {
  inspect?(file: string): Promise<RecycleOutcome>
  recycle(file: string, stamp: { fileSize: number; lastModified: string }): Promise<RecycleOutcome>
  close(): void
}

// 单独保留容量计算，测试用模拟的每卷用量，不接触系统回收站。
export const BIN_SPACE = String.raw`
public class BinSpace {
  const long MB = 1048576L;
  readonly System.Collections.Generic.Dictionary<string, long> left = new System.Collections.Generic.Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);

  public bool Reserve(string volume, long size, Func<long> query) {
    long free;
    if (!left.TryGetValue(volume, out free)) {
      try { free = query(); }
      catch { free = -1; }
      left[volume] = free;
    }
    if (free < 0) throw new NotSupportedException();
    // 保守计入目录项和分配单元的开销。即使操作中途失败，也不把不确定的额度还回去。
    if (size < 0 || size > free - 8192) return false;
    left[volume] = free - size - 8192;
    return true;
  }

  public static long Available(long limitMB, long volumeBytes, long used, int policy = 100) {
    // 没有容量设置时只按卷大小的 1% 估算，最多 256 MiB。给其他进程留出 10%，最多 128 MiB。
    long limit = limitMB < 0 ? Math.Min(volumeBytes / 100, 256 * MB) : limitMB * MB;
    if (policy < 100) limit = Math.Min(limit, volumeBytes / 100 * Math.Max(0, policy));
    if (used < 0 || used >= limit) return 0;
    return Math.Max(0, limit - used - Math.Min(limit / 10, 128 * MB));
  }
}
`

// FindFirstFile 只取目录项元数据，不打开占位文件。不能用 ReparsePoint 一概拒绝云盘。
export const ENTRY_CHECK = String.raw`
public static class Entry {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct FindData {
    public uint Attributes;
    public System.Runtime.InteropServices.ComTypes.FILETIME Created, Accessed, Written;
    public uint SizeHigh, SizeLow, Tag, Reserved;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string AltName;
  }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr FindFirstFile(string path, out FindData data);
  [DllImport("kernel32.dll")] static extern bool FindClose(IntPtr handle);

  public static string Problem(uint attributes, uint tag, bool leaf) {
    if ((attributes & 0x400) != 0) {
      if (tag == 0) return "not-file";
      if ((tag & 0x20000000) != 0) return tag == 0xA0000003 ? "junction" : "symlink";
    }
    if (!leaf) return null;
    if ((attributes & 0x10) != 0) return "folder";
    if ((attributes & 0x441000) != 0) return "cloud-only";
    return (attributes & 0x40) != 0 ? "not-file" : null;
  }

  public static string Check(string file) {
    string root = Path.GetPathRoot(file);
    if (String.IsNullOrEmpty(root) || root.Length != 3 || file.IndexOfAny(new char[] {'*','?'}) >= 0) return "no-bin";
    if (file == root) return "folder";
    string current = root;
    foreach (string part in file.Substring(root.Length).Split('\\')) {
      if (part.Length == 0 || part.EndsWith(".", StringComparison.Ordinal) || part.EndsWith(" ", StringComparison.Ordinal)) return "unsafe-path";
      current = Path.Combine(current, part);
      FindData data;
      IntPtr h = FindFirstFile(current, out data);
      if (h == new IntPtr(-1)) {
        int error = Marshal.GetLastWin32Error();
        return error == 2 || error == 3 ? "missing" : error == 5 ? "denied" : "not-file";
      }
      FindClose(h);
      string problem = Problem(data.Attributes, data.Tag, current == file);
      if (problem != null) return problem;
    }
    return null;
  }
}
`

const HELPER = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IShellItem {
  void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
  void GetParent(out IShellItem parent);
  void GetDisplayName(uint format, [MarshalAs(UnmanagedType.LPWStr)] out string name);
}

[ComImport, Guid("04b0f1a7-9490-44bc-96e1-4296a31252e2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ISink {
  [PreserveSig] int StartOperations();
  [PreserveSig] int FinishOperations(int hr);
  [PreserveSig] int PreRenameItem(uint f, IShellItem i, IntPtr n);
  [PreserveSig] int PostRenameItem(uint f, IShellItem i, IntPtr n, int hr, IShellItem c);
  [PreserveSig] int PreMoveItem(uint f, IShellItem i, IShellItem d, IntPtr n);
  [PreserveSig] int PostMoveItem(uint f, IShellItem i, IShellItem d, IntPtr n, int hr, IShellItem c);
  [PreserveSig] int PreCopyItem(uint f, IShellItem i, IShellItem d, IntPtr n);
  [PreserveSig] int PostCopyItem(uint f, IShellItem i, IShellItem d, IntPtr n, int hr, IShellItem c);
  [PreserveSig] int PreDeleteItem(uint f, IShellItem i);
  [PreserveSig] int PostDeleteItem(uint f, IShellItem i, int hr, IShellItem c);
  [PreserveSig] int PreNewItem(uint f, IShellItem d, IntPtr n);
  [PreserveSig] int PostNewItem(uint f, IShellItem d, IntPtr n, IntPtr t, uint a, int hr, IShellItem c);
  [PreserveSig] int UpdateProgress(uint t, uint s);
  [PreserveSig] int ResetTimer();
  [PreserveSig] int PauseTimer();
  [PreserveSig] int ResumeTimer();
}

[ComImport, Guid("947aab5f-0a5c-4c13-b4d6-4bf7836fc9f8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IFileOperation {
  uint Advise(ISink s);
  void Unadvise(uint c);
  void SetOperationFlags(uint f);
  void SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)] string m);
  void SetProgressDialog(IntPtr d);
  void SetProperties(IntPtr p);
  void SetOwnerWindow(IntPtr w);
  void ApplyPropertiesToItem(IShellItem i);
  void ApplyPropertiesToItems(IntPtr i);
  void RenameItem(IShellItem i, [MarshalAs(UnmanagedType.LPWStr)] string n, ISink s);
  void RenameItems(IntPtr i, [MarshalAs(UnmanagedType.LPWStr)] string n);
  void MoveItem(IShellItem i, IShellItem d, [MarshalAs(UnmanagedType.LPWStr)] string n, ISink s);
  void MoveItems(IntPtr i, IShellItem d);
  void CopyItem(IShellItem i, IShellItem d, [MarshalAs(UnmanagedType.LPWStr)] string n, ISink s);
  void CopyItems(IntPtr i, IShellItem d);
  void DeleteItem(IShellItem i, ISink s);
  void DeleteItems(IntPtr i);
  void NewItem(IShellItem d, uint a, [MarshalAs(UnmanagedType.LPWStr)] string n, [MarshalAs(UnmanagedType.LPWStr)] string t, ISink s);
  [PreserveSig] int PerformOperations();
  bool GetAnyOperationsAborted();
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public class Sink : ISink {
  public bool NoBin; public string Destination; public int Result;
  readonly string source;
  public Sink(string file) { source = file; }
  static string FilePath(IShellItem item) {
    string file;
    item.GetDisplayName(0x80058000, out file); // SIGDN_FILESYSPATH
    return file;
  }
  public int StartOperations() { return 0; }
  public int FinishOperations(int hr) { return 0; }
  public int PreRenameItem(uint f, IShellItem i, IntPtr n) { return 0; }
  public int PostRenameItem(uint f, IShellItem i, IntPtr n, int hr, IShellItem c) { return 0; }
  public int PreMoveItem(uint f, IShellItem i, IShellItem d, IntPtr n) { return 0; }
  public int PostMoveItem(uint f, IShellItem i, IShellItem d, IntPtr n, int hr, IShellItem c) { return 0; }
  public int PreCopyItem(uint f, IShellItem i, IShellItem d, IntPtr n) { return 0; }
  public int PostCopyItem(uint f, IShellItem i, IShellItem d, IntPtr n, int hr, IShellItem c) { return 0; }
  public int PreDeleteItem(uint f, IShellItem i) {
    // 只允许本次指定的一个普通文件，并且 Windows 仍声明要放进回收站。
    try {
      if ((f & 0x80) != 0 && String.Equals(FilePath(i), source, StringComparison.OrdinalIgnoreCase) && Entry.Check(source) == null) return 0;
    } catch { }
    NoBin = true;
    return unchecked((int)0x80004004);
  }
  public int PostDeleteItem(uint f, IShellItem i, int hr, IShellItem c) {
    Result = hr;
    try { Destination = hr >= 0 && c != null ? FilePath(c) : null; }
    catch { Destination = null; }
    return 0;
  }
  public int PreNewItem(uint f, IShellItem d, IntPtr n) { return 0; }
  public int PostNewItem(uint f, IShellItem d, IntPtr n, IntPtr t, uint a, int hr, IShellItem c) { return 0; }
  public int UpdateProgress(uint t, uint s) { return 0; }
  public int ResetTimer() { return 0; }
  public int PauseTimer() { return 0; }
  public int ResumeTimer() { return 0; }
}

${BIN_SPACE}
${ENTRY_CHECK}
public static class PhotoMapBin {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string p, IntPtr b, [MarshalAs(UnmanagedType.LPStruct)] Guid r, out IShellItem i);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool GetVolumePathName(string p, StringBuilder v, int n);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool GetVolumeNameForVolumeMountPoint(string p, StringBuilder v, int n);

  [StructLayout(LayoutKind.Sequential)]
  struct BinInfo { public uint Size; public long Bytes; public long Items; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHQueryRecycleBin(string root, ref BinInfo info);
  static readonly BinSpace space = new BinSpace();

  static long Query(string root, string id) {
    using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume\" + id)) {
      if (k != null && Convert.ToInt32(k.GetValue("NukeOnDelete", 0)) != 0) throw new NotSupportedException();
      object max = k == null ? null : k.GetValue("MaxCapacity");
      long limit = max == null ? -1 : Convert.ToInt32(max);
      BinInfo info = new BinInfo();
      info.Size = (uint)Marshal.SizeOf(typeof(BinInfo));
      if (SHQueryRecycleBin(root, ref info) != 0 || info.Bytes < 0) throw new NotSupportedException();
      int policy = 100;
      using (RegistryKey rules = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer"))
        if (rules != null) policy = Convert.ToInt32(rules.GetValue("RecycleBinSize", 100));
      return BinSpace.Available(limit, limit < 0 || policy < 100 ? new DriveInfo(root).TotalSize : 0, info.Bytes, policy);
    }
  }

  static string CheckBin(string file, long size) {
    const string Policy = @"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer";
    foreach (RegistryKey root in new[] { Registry.CurrentUser, Registry.LocalMachine })
      using (RegistryKey k = root.OpenSubKey(Policy))
        if (k != null && Convert.ToInt32(k.GetValue("NoRecycleFiles", 0)) != 0) return "no-bin";
    StringBuilder mount = new StringBuilder(1024), volume = new StringBuilder(64);
    if (!GetVolumePathName(file, mount, mount.Capacity) || !GetVolumeNameForVolumeMountPoint(mount.ToString(), volume, volume.Capacity)) return "no-bin";
    string name = volume.ToString();
    int at = name.IndexOf('{');
    if (at < 0) return "no-bin";
    string id = name.Substring(at).TrimEnd('\\');
    try {
      return space.Reserve(id, size, () => Query(mount.ToString(), id)) ? null : "no-space";
    } catch { return "no-bin"; }
  }

  static string Reason(int hr) {
    uint c = unchecked((uint)hr);
    if (c == 0x800700CE) return "too-long";
    if (c == 0x80070070) return "no-space";
    if (c == 0x80070020 || c == 0x80070021 || c == 0x80270027 || c == 0x80270028) return "in-use";
    if (c == 0x80070005 || c == 0x80270002 || c == 0x80270021) return "denied";
    if (c == 0x80070002 || c == 0x80070003 || c == 0x80270023) return "missing";
    return "failed " + c.ToString("x8");
  }

  static string Recycle(string file, long size, long modified) {
    foreach (string part in file.Split('\\', '/'))
      if (part.EndsWith(".", StringComparison.Ordinal) || part.EndsWith(" ", StringComparison.Ordinal)) return "unsafe-path";
    if (file.Length >= 260) return "too-long";
    if (file.StartsWith(@"\\") || !Path.IsPathRooted(file)) return "no-bin";
    string issue = Entry.Check(file);
    if (issue != null) return issue;
    string refusal = CheckBin(file, size);
    if (refusal != null) return refusal;
    IFileOperation op = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3ad05575-8857-4850-9277-11b85bdb8e09")));
    try {
      Sink sink = new Sink(file);
      IShellItem item;
      SHCreateItemFromParsingName(file, IntPtr.Zero, typeof(IShellItem).GUID, out item);
      op.SetOperationFlags(0x0004 | 0x0010 | 0x0040 | 0x0400 | 0x00080000);
      FileInfo current = new FileInfo(file);
      // 和 Node 的 fs.Stats.mtime 一样，从秒和小数部分换算成毫秒，加半毫秒后取整。
      long ticks = current.LastWriteTimeUtc.Ticks - 621355968000000000L;
      double ms = ticks / 10000000L * 1000L + ticks % 10000000L / 10000.0;
      if (current.Length != size || (long)(ms + 0.5) != modified) return "changed";
      op.DeleteItem(item, sink);
      int hr = op.PerformOperations();
      if (!File.Exists(file)) {
        if (hr < 0 || sink.NoBin || sink.Result < 0 || String.IsNullOrEmpty(sink.Destination)) return "unconfirmed";
        return "ok " + Convert.ToBase64String(Encoding.UTF8.GetBytes(sink.Destination));
      }
      if (sink.NoBin) return "no-bin";
      return Reason(sink.Result < 0 ? sink.Result : hr);
    } finally { Marshal.FinalReleaseComObject(op); }
  }

  public static void Run() {
    StreamReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    StreamWriter output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    output.AutoFlush = true;
    string line;
    while ((line = input.ReadLine()) != null) {
      string r;
      try {
        string[] fields = line.Split(' ');
        string file = Encoding.UTF8.GetString(Convert.FromBase64String(fields[0]));
        r = fields.Length == 1 ? (Entry.Check(file) ?? "ready") : Recycle(file, long.Parse(fields[1]), long.Parse(fields[2]));
      }
      catch (Exception e) { r = Reason(Marshal.GetHRForException(e)); }
      output.WriteLine("result " + r);
    }
  }
}
'@
[PhotoMapBin]::Run()
`

/** 单个文件最多等这么久（含首次启动） */
const TIMEOUT_MS = 120_000

/** 在 normalize 之前拒绝 Windows 会改写的路径，不让同名文件代替原文件。 */
export function pathProblem(file: string): RecycleFailure | null {
  if (file.split(/[\\/]/).some((part) => /[. ]$/.test(part))) return 'unsafe-path'
  if (file.length >= 260) return 'too-long'
  return null
}

/** 只信 PostDeleteItem 给出的新位置，不能用原文件消失推断回收成功。 */
export async function verifyDestination(destination: string, size: number): Promise<RecycleOutcome> {
  try {
    const info = await lstat(destination)
    return info.isFile() && info.size === size ? null : 'unconfirmed'
  } catch {
    return 'unconfirmed'
  }
}

function openWindowsRecycler(onVerified?: (destination: string) => void): Recycler {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command', HELPER], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, cwd: process.env.SystemRoot || 'C:\\Windows' })
  let waiting: ((r: string) => void) | null = null
  let dead = false
  const answer = (r: string) => {
    const w = waiting
    waiting = null
    w?.(r)
  }
  const die = () => {
    dead = true
    answer('failed')
  }
  child.on('error', (e) => {
    console.error('[RecycleBin] 启动失败：', e)
    die()
  })
  child.on('exit', die)
  child.stdin.on('error', die)
  child.stderr.on('data', (d) => console.error(`[RecycleBin] ${String(d).trim()}`))
  createInterface({ input: child.stdout }).on('line', (line) => {
    if (!/^result (?:ok [A-Za-z0-9+/]+=*|failed [0-9a-f]{8}|[a-z-]+)$/.test(line)) {
      child.kill()
      die()
      return
    }
    answer(line.slice(7))
  })
  async function request(file: string, stamp?: { fileSize: number; lastModified: string }): Promise<RecycleOutcome> {
    const problem = pathProblem(file)
    if (problem) return problem
    if (!file || /[*?]/.test(file)) return 'not-file'
    if (dead) return 'failed'
    const response = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => {
        console.error('[RecycleBin] 等待超时')
        child.kill()
        die()
      }, TIMEOUT_MS)
      waiting = (r) => {
        clearTimeout(timer)
        resolve(r)
      }
      const fields = [Buffer.from(path.win32.normalize(file)).toString('base64')]
      if (stamp) fields.push(String(stamp.fileSize), String(Date.parse(stamp.lastModified)))
      child.stdin.write(fields.join(' ') + '\n')
    })
    const [word, code] = response.split(' ')
    if (!stamp && word === 'ready') return null
    if (word !== 'ok') {
      if (code) console.error(`[RecycleBin] Windows 返回错误 0x${code}`)
      return FAILURES.find((f) => f === word) ?? 'failed'
    }
    if (!stamp || !code) return 'unconfirmed'
    const destination = Buffer.from(code, 'base64').toString('utf8')
    if (!path.isAbsolute(destination) || await verifyDestination(destination, stamp.fileSize)) return 'unconfirmed'
    onVerified?.(destination)
    return null
  }
  return {
    inspect: (file) => request(file),
    recycle: request,
    close() {
      child.stdin.end()
    },
  }
}

/** 只有 Windows 有这套回收站；别的系统上一律按进不了回收站处理，不删文件 */
export const openRecycler = (onVerified?: (destination: string) => void): Recycler =>
  process.platform === 'win32' ? openWindowsRecycler(onVerified) : { recycle: async () => 'no-bin', close: () => {} }

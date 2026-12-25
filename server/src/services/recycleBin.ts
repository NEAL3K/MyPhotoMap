/**
 * 把文件放进 Windows 回收站，全软件删除原图只走这里。绝不彻底删除：
 * Windows 在真正动手前会告诉我们这个文件能不能进回收站（PreDeleteItem 的 TSF_DELETE_RECYCLE_IF_POSSIBLE），
 * 不能进就中止，文件留在原处。网络位置、没有回收站的磁盘都会走到这一步；回收站被关掉或文件比回收站还大的，另外按系统设置先查一遍。
 * Node 没有回收站接口，用系统自带的 PowerShell 调用 Windows 的 IFileOperation；一次删除只开一个进程，逐个文件问答。
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline'

/** no-bin 进不了回收站；missing 文件不在；in-use 被别的软件占用；denied 没有权限；failed 其他 */
export type RecycleFailure = 'no-bin' | 'missing' | 'in-use' | 'denied' | 'failed'
/** null 表示已经放进回收站 */
export type RecycleOutcome = RecycleFailure | null

export interface Recycler {
  recycle(file: string): Promise<RecycleOutcome>
  close(): void
}

const HELPER = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IShellItem { }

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
  public bool NoBin; public bool InBin; public int Result;
  public int StartOperations() { return 0; }
  public int FinishOperations(int hr) { return 0; }
  public int PreRenameItem(uint f, IShellItem i, IntPtr n) { return 0; }
  public int PostRenameItem(uint f, IShellItem i, IntPtr n, int hr, IShellItem c) { return 0; }
  public int PreMoveItem(uint f, IShellItem i, IShellItem d, IntPtr n) { return 0; }
  public int PostMoveItem(uint f, IShellItem i, IShellItem d, IntPtr n, int hr, IShellItem c) { return 0; }
  public int PreCopyItem(uint f, IShellItem i, IShellItem d, IntPtr n) { return 0; }
  public int PostCopyItem(uint f, IShellItem i, IShellItem d, IntPtr n, int hr, IShellItem c) { return 0; }
  public int PreDeleteItem(uint f, IShellItem i) {
    if ((f & 0x80) != 0) return 0;
    NoBin = true;
    return unchecked((int)0x80004004);
  }
  public int PostDeleteItem(uint f, IShellItem i, int hr, IShellItem c) { Result = hr; InBin = c != null; return 0; }
  public int PreNewItem(uint f, IShellItem d, IntPtr n) { return 0; }
  public int PostNewItem(uint f, IShellItem d, IntPtr n, IntPtr t, uint a, int hr, IShellItem c) { return 0; }
  public int UpdateProgress(uint t, uint s) { return 0; }
  public int ResetTimer() { return 0; }
  public int PauseTimer() { return 0; }
  public int ResumeTimer() { return 0; }
}

public static class PhotoMapBin {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string p, IntPtr b, [MarshalAs(UnmanagedType.LPStruct)] Guid r, out IShellItem i);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool GetVolumePathName(string p, StringBuilder v, int n);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool GetVolumeNameForVolumeMountPoint(string p, StringBuilder v, int n);

  static bool BinRefuses(string file) {
    const string Policy = @"Software\Microsoft\Windows\CurrentVersion\Policies\Explorer";
    foreach (RegistryKey root in new[] { Registry.CurrentUser, Registry.LocalMachine })
      using (RegistryKey k = root.OpenSubKey(Policy))
        if (k != null && Convert.ToInt32(k.GetValue("NoRecycleFiles", 0)) != 0) return true;
    StringBuilder mount = new StringBuilder(1024), volume = new StringBuilder(64);
    // 无法确认卷信息时也不能冒险要求系统删除。
    if (!GetVolumePathName(file, mount, mount.Capacity) || !GetVolumeNameForVolumeMountPoint(mount.ToString(), volume, volume.Capacity)) return true;
    string name = volume.ToString();
    int at = name.IndexOf('{');
    if (at < 0) return true;
    using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\BitBucket\Volume\" + name.Substring(at).TrimEnd('\\'))) {
      if (k == null) return false;
      if (Convert.ToInt32(k.GetValue("NukeOnDelete", 0)) != 0) return true;
      object max = k.GetValue("MaxCapacity");
      return max != null && new FileInfo(file).Length > (long)(uint)Convert.ToInt32(max) * 1048576L;
    }
  }

  static string Reason(int hr) {
    uint c = unchecked((uint)hr);
    if (c == 0x80070020 || c == 0x80070021 || c == 0x80270027 || c == 0x80270028) return "in-use";
    if (c == 0x80070005 || c == 0x80270002 || c == 0x80270021) return "denied";
    if (c == 0x80070002 || c == 0x80070003 || c == 0x80270023) return "missing";
    return "failed " + c.ToString("x8");
  }

  static string Recycle(string file) {
    if (!File.Exists(file)) return "missing";
    if (BinRefuses(file)) return "no-bin";
    IFileOperation op = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3ad05575-8857-4850-9277-11b85bdb8e09")));
    try {
      Sink sink = new Sink();
      IShellItem item;
      SHCreateItemFromParsingName(file, IntPtr.Zero, typeof(IShellItem).GUID, out item);
      op.SetOperationFlags(0x0004 | 0x0010 | 0x0040 | 0x0400 | 0x00080000);
      op.DeleteItem(item, sink);
      int hr = op.PerformOperations();
      if (sink.NoBin) return "no-bin";
      if (sink.InBin && sink.Result >= 0 && !File.Exists(file)) return "ok";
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
      try { r = Recycle(Encoding.UTF8.GetString(Convert.FromBase64String(line))); }
      catch (Exception e) { r = Reason(Marshal.GetHRForException(e)); }
      output.WriteLine("result " + r);
    }
  }
}
'@
[PhotoMapBin]::Run()
`

const FAILURES: RecycleFailure[] = ['no-bin', 'missing', 'in-use', 'denied', 'failed']
/** 单个文件最多等这么久（含首次启动） */
const TIMEOUT_MS = 120_000

function openWindowsRecycler(): Recycler {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const child = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command', HELPER], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, cwd: process.env.SystemRoot || 'C:\\Windows' })
  let waiting: ((r: RecycleOutcome) => void) | null = null
  let dead = false
  const answer = (r: RecycleOutcome) => {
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
    if (!line.startsWith('result ')) return
    const [word, code] = line.slice(7).trim().split(' ')
    if (code) console.error(`[RecycleBin] Windows 返回错误 0x${code}`)
    answer(word === 'ok' ? null : (FAILURES.find((f) => f === word) ?? 'failed'))
  })
  return {
    recycle(file) {
      if (dead) return Promise.resolve('failed')
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          console.error('[RecycleBin] 等待超时')
          child.kill()
          die()
        }, TIMEOUT_MS)
        waiting = (r) => {
          clearTimeout(timer)
          resolve(r)
        }
        child.stdin.write(`${Buffer.from(path.win32.normalize(file)).toString('base64')}\n`)
      })
    },
    close() {
      child.stdin.end()
    },
  }
}

/** 只有 Windows 有这套回收站；别的系统上一律按进不了回收站处理，不删文件 */
export const openRecycler = (): Recycler =>
  process.platform === 'win32' ? openWindowsRecycler() : { recycle: async () => 'no-bin', close: () => {} }

import { spawn } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { BigIntStats } from 'node:fs'

// 与 Windows BY_HANDLE_FILE_INFORMATION 一致。文件号必须保留 64 位，不经过 JS number。
export function pickStamp(s: BigIntStats) {
  return [s.dev, BigInt.asUintN(64, s.ino), s.size, s.mtimeNs / 100n + 116444736000000000n].join(':')
}

// keep：去向里从盘符往下数，前几级文件夹必须已经存在；其余的由选片新建
export type LinkCheck = { source: string; target: string; stamp: string; keep?: number; existingOnly?: boolean }
export type LinkState = 'new' | 'same' | 'conflict' | 'unsafe' | 'changed' | 'failed' | 'missing'

// 与回收站一样每次操作共用一个系统进程。输入仅走标准输入，不插入命令。
// 原片和去向都从卷根开始逐段相对已固定的目录句柄打开，不跟随任何重解析点。最终仅允许
// FileLinkInformation，目标是去向目录句柄下同名的一个目录项，ReplaceIfExists 恒为 0。
const helper = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
using H = Microsoft.Win32.SafeHandles.SafeFileHandle;
public sealed class PickLink : IDisposable {
  [StructLayout(LayoutKind.Sequential)] struct Name { public ushort Length, Max; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)] struct Attr {
    public int Length; public IntPtr Root, Name; public int Flags; public IntPtr Security, Quality;
  }
  [StructLayout(LayoutKind.Sequential)] struct IO { public IntPtr Status, Info; }
  [StructLayout(LayoutKind.Sequential)] struct Info {
    public uint Flags, CreatedLo, CreatedHi, ReadLo, ReadHi, WriteLo, WriteHi, Volume, SizeHi, SizeLo, Links, IdHi, IdLo;
    static ulong Join(uint hi, uint lo) { return ((ulong)hi << 32) | lo; }
    public string Id { get { return Volume + ":" + Join(IdHi, IdLo); } }
    public string Stamp { get { return Id + ":" + Join(SizeHi,SizeLo) + ":" + Join(WriteHi,WriteLo); } }
  }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
  static extern H CreateFile(string file, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr template);
  [DllImport("kernel32.dll")] static extern bool GetFileInformationByHandle(H h, out Info info);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern uint GetFinalPathNameByHandle(H h, StringBuilder text, uint size, uint flags);
  [DllImport("ntdll.dll")] static extern int NtCreateFile(out H h, uint access, ref Attr attr, out IO io,
      IntPtr allocation, uint attributes, uint sharing, uint disposition, uint options, IntPtr ea, uint eaLength);
  [DllImport("ntdll.dll")] static extern int NtSetInformationFile(H h, out IO io, byte[] buffer, int size, int kind);

  // 去向那边该是文件夹的位置放着文件，或反过来
  sealed class Taken : IOException { }
  bool placing;
  readonly List<H> handles = new List<H>();
  public void Dispose() { foreach (H h in handles) h.Dispose(); }
  static Info Inspect(H h, bool dir, string expected) {
    Info i;
    var text = new StringBuilder(1024);
    if (h.IsInvalid || !GetFileInformationByHandle(h,out i) || (i.Flags & 0x441440) != 0 ||
        dir != ((i.Flags & 16) != 0) || (i.IdHi == 0 && i.IdLo == 0) ||
        GetFinalPathNameByHandle(h,text,1024,0) == 0 ||
        !String.Equals(text.ToString(), @"\\?\" + expected,StringComparison.OrdinalIgnoreCase))
      throw new IOException();
    return i;
  }
  // FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT | FILE_DIRECTORY_FILE / FILE_NON_DIRECTORY_FILE
  // 目录和原文件不共享删除。只有真正创建链接时才为原片请求 Windows 链接操作所需的 DELETE 权限。
  H Child(H parent, string name, bool dir, bool createDir, bool linkSource, bool target) {
    var n = new Name { Length=(ushort)(name.Length*2), Max=(ushort)(name.Length*2), Buffer=Marshal.StringToHGlobalUni(name) };
    var a = new Attr { Length=Marshal.SizeOf(typeof(Attr)), Root=parent.DangerousGetHandle(),
      Name=Marshal.AllocHGlobal(Marshal.SizeOf(typeof(Name))), Flags=64 };
    try {
      Marshal.StructureToPtr(n,a.Name,false);
      H h; IO io;
      int status=NtCreateFile(out h, 0x100080u | (dir ? 32u : 1u) | (linkSource ? 0x10000u : 0u),
        ref a,out io,IntPtr.Zero,0,target ? 7u : dir ? 3u : 1u,createDir ? 3u : 1u,0x200020u | (dir ? 1u : 64u),IntPtr.Zero,0);
      if (status == unchecked((int)0xc0000034)) return null;
      if (placing && (status == unchecked((int)0xc0000035) || status == unchecked((int)0xc00000ba) ||
          status == unchecked((int)0xc0000103))) throw new Taken();
      if (status != 0) throw new IOException();
      handles.Add(h);
      return h;
    } finally { Marshal.FreeHGlobal(n.Buffer); Marshal.FreeHGlobal(a.Name); }
  }
  static int Link(H source, H dest, string name) {
    byte[] bytes = Encoding.Unicode.GetBytes(name);
    int off = 2 * IntPtr.Size;
    byte[] data = new byte[off + 4 + bytes.Length + 2];
    Buffer.BlockCopy(BitConverter.GetBytes(dest.DangerousGetHandle().ToInt64()),0,data,IntPtr.Size,IntPtr.Size);
    Buffer.BlockCopy(BitConverter.GetBytes(bytes.Length),0,data,off,4);
    Buffer.BlockCopy(bytes,0,data,off+4,bytes.Length);
    IO io;
    return NtSetInformationFile(source,out io,data,data.Length,11);
  }
  // 打开 file 所在的文件夹。第 keep 级以下没有就新建，keep 以内缺了返回 null。
  H Folder(string file, int keep) {
    string[] parts=file.Split('\\');
    var drive=new DriveInfo(parts[0]);
    if ((drive.DriveType!=DriveType.Fixed && drive.DriveType!=DriveType.Removable) || drive.DriveFormat!="NTFS") throw new IOException();
    string current=parts[0]+@"\";
    H dir=CreateFile(current,0x80,7,IntPtr.Zero,3,0x02200000,IntPtr.Zero);
    handles.Add(dir);
    Inspect(dir,true,current);
    for (int j=1;j<parts.Length-1;j++) {
      dir=Child(dir,parts[j],true,j>keep,false,false);
      if (dir==null) return null;
      current=Path.Combine(current,parts[j]);
      Inspect(dir,true,current);
    }
    return dir;
  }
  string Run(string action, string stamp, int keep, string file, string dest) {
    bool write=action=="write";
    if (action=="folder") return Folder(dest,keep)==null ? "missing" : "same";
    H dir=Folder(file,int.MaxValue);
    if (dir==null) return "changed";
    string leaf=Path.GetFileName(file);
    H src=Child(dir,leaf,false,false,false,false);
    if (src==null) return "changed";
    Info original=Inspect(src,false,file);
    if (action=="check" ? original.Id!=stamp : original.Stamp!=stamp) return "changed";
    placing=true;
    H picked=Folder(dest,write ? keep : int.MaxValue);
    if (picked==null) return write ? "missing" : "failed";
    H found=Child(picked,leaf,false,false,false,true);
    if (found!=null) return Inspect(found,false,dest).Id==original.Id ? "same" : "conflict";
    if (!write) return "failed";
    src.Dispose();
    src=Child(dir,leaf,false,false,true,false);
    if (src==null || Inspect(src,false,file).Stamp!=stamp) return "changed";
    int status=Link(src,picked,leaf);
    found=Child(picked,leaf,false,false,false,true);
    if (found==null) return "failed";
    if (Inspect(found,false,dest).Id!=original.Id) return "conflict";
    return status==0 ? "new" : "same";
  }
  static string Text(string value) { return Encoding.UTF8.GetString(Convert.FromBase64String(value)); }
  public static void Batch() {
    Console.WriteLine("ready");
    string line;
    while ((line=Console.ReadLine())!=null) {
      try {
        var fields=line.Split(' ');
        using (var op=new PickLink()) Console.WriteLine(op.Run(fields[0],fields[1],int.Parse(fields[2]),Text(fields[3]),Text(fields[4])));
      } catch (Taken) { Console.WriteLine("conflict"); }
      catch { Console.WriteLine("unsafe"); }
    }
  }
}
'@
[PickLink]::Batch()
`

// 仅本地规范化的盘符路径，拒绝设备名、备用流、通配符和 Windows 会改写的名字。
export function safePickPath(file: string) {
  return /^[A-Z]:\//.test(file) && file.length < 260 &&
    !file.split('/').slice(1).some(s => !s || /[. ]$|[<>:"\\|?*\x00-\x1f]/.test(s) ||
      /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(s))
}

const encode = (file: string) => Buffer.from(path.win32.normalize(file)).toString('base64')

/** 能不能当选片夹：本机 NTFS 盘上已有的普通文件夹，路径里没有符号链接、目录联接 */
export async function usablePickFolder(folder: string) {
  let usable = false
  await run([`folder 0 999 ${encode(folder)} ${encode(folder + '/x')}`], (_, s) => { usable = s === 'same' })
  return usable
}

export async function windowsLinks(
  items: LinkCheck[], write: boolean, onResult: (index: number, state: LinkState) => void, signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  if (!items.length) return
  if (items.some(x => !safePickPath(x.source) || !safePickPath(x.target) || !/^[0-9:]+$/.test(x.stamp) ||
      x.source[0] !== x.target[0] || path.posix.basename(x.source) !== path.posix.basename(x.target))) throw new Error('不能核实文件路径')
  await run(items.map(x => [!write ? 'check' : x.existingOnly ? 'verify' : 'write', x.stamp, x.keep ?? 999,
    encode(x.source), encode(x.target)].join(' ')), onResult, signal)
}

async function run(lines: string[], onResult: (index: number, state: LinkState) => void, signal?: AbortSignal) {
  if (process.platform !== 'win32') throw new Error('仅支持 Windows')
  const cwd = process.env.SystemRoot || 'C:\\Windows'
  const ps = path.join(cwd, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const child = spawn(ps, ['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(helper,'utf16le').toString('base64')],
    { cwd, windowsHide: true, stdio: ['pipe','pipe','ignore'] })
  await new Promise<void>((resolve,reject) => {
    let index = 0
    let ready = false
    const timeout = setTimeout(() => child.kill(), 60000)
    // 每个结果登记好才发下一份，进程退出或登记失败时不会继续建立未登记的链接。
    const next = () => {
      // 断开时只收齐已发出这一项的结果，绝不继续发送后续原片。
      if (index >= lines.length || signal?.aborted) return child.stdin.end()
      child.stdin.write(lines[index] + '\n')
    }
    const output = createInterface({ input: child.stdout })
    child.stdin.on('error', () => child.kill())
    child.on('error', () => child.kill())
    output.on('line', s => {
      if (!ready && s === 'ready') {
        ready = true
        next()
        return
      }
      if (!ready || !/^(new|same|conflict|changed|unsafe|failed|missing)$/.test(s) || index >= lines.length) return void child.kill()
      try { onResult(index++, s as LinkState); next() } catch { index = lines.length + 1; child.kill() }
    })
    child.on('close', code => {
      clearTimeout(timeout)
      if (code === 0 && index === lines.length) resolve()
      else reject(new Error('未能确认全部结果，请重新核对'))
    })
  })
}

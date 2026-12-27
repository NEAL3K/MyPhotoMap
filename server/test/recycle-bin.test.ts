import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { openRecycler, BIN_SPACE, ENTRY_CHECK, pathProblem, verifyDestination } = await import('../src/services/recycleBin')
const windows = process.platform === 'win32'
const real = windows && process.env.PHOTOMAP_TEST_REAL_BIN === '1'
const stamp = (file: string) => {
  const stat = fs.statSync(file)
  return { fileSize: stat.size, lastModified: stat.mtime.toISOString() }
}

// 只动本测试在临时目录里新建的小文本文件；放进回收站的那几个会留在回收站里，名字以 photomap-test- 开头
const make = (name: string) => {
  const file = path.join(home.dir, name)
  fs.writeFileSync(file, 'PhotoMap test')
  return file
}

describe('回收站', () => {
  it('拒绝任一段以点或空格结尾的路径，长路径有独立提示', () => {
    for (const file of ['D:/trip./a.jpg', 'D:/a /trip/a.jpg', 'D:/trip/a.jpg.', 'D:/a.jpg ']) {
      assert.equal(pathProblem(file), 'unsafe-path')
      assert.equal(pathProblem(file.replaceAll('/', '\\')), 'unsafe-path')
    }
    assert.equal(pathProblem('D:/trip.2024/a.jpg'), null)
    assert.equal(pathProblem('D:/' + 'x'.repeat(253) + '.jpg'), 'too-long')
  })

  it('区分云端、已同步和链接，按盘扣减回收站空间并受组策略限制', { skip: !windows }, () => {
    // 只编译容量计算，不加载文件操作接口。
    const script = `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
${ENTRY_CHECK}
${BIN_SPACE}
public static class TestSpace {
  public static void Run() {
    const long MB = 1048576;
    if (Entry.Problem(0x400, 0x9000001A, true) != null || Entry.Problem(0x410, 0x9000101A, false) != null) throw new Exception("synced");
    foreach (uint attr in new uint[]{0x1000,0x40000,0x400000})
      if (Entry.Problem(0x400 | attr, 0x9000001A, true) != "cloud-only") throw new Exception("cloud");
    if (Entry.Problem(0x400, 0, true) == null || Entry.Problem(0x400, 0xA000000C, true) != "symlink" ||
        Entry.Problem(0x410, 0xA0000003, false) != "junction") throw new Exception("link");
    if (BinSpace.Available(100, 1000 * MB, 0, 2) != 18 * MB || BinSpace.Available(10, 1000 * MB, 0, 2) != 9 * MB) throw new Exception("policy");
    int calls = 0;
    var bin = new BinSpace();
    Func<long> query = () => { calls++; return BinSpace.Available(100, 0, 80 * MB); };
    if (!bin.Reserve("one", 6 * MB, query) || bin.Reserve("one", 5 * MB, query) || calls != 1) throw new Exception("batch");
    if (!bin.Reserve("two", 6 * MB, query) || calls != 2) throw new Exception("volume");
    if (bin.Reserve("full", 1, () => BinSpace.Available(100, 0, 100 * MB))) throw new Exception("full");
    if (bin.Reserve("near", MB, () => BinSpace.Available(100, 0, 95 * MB))) throw new Exception("margin");
    Func<long> fresh = () => BinSpace.Available(-1, 100000 * MB, 0);
    if (!bin.Reserve("new", 40 * MB, fresh) || bin.Reserve("new", 300 * MB, fresh)) throw new Exception("default");
  }
}
'@
[TestSpace]::Run()`
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true })
    assert.equal(r.status, 0, r.stderr)
  })

  it('入口只允许普通文件，不接受目录、盘根、通配符、空路径和目录联接下的文件', { skip: !windows }, async () => {
    const folder = path.join(home.dir, 'folder')
    fs.mkdirSync(folder)
    const file = make('folder/keep.txt')
    const junction = path.join(home.dir, 'junction')
    fs.symlinkSync(folder, junction, windows ? 'junction' : 'dir')
    for (const bad of [folder, path.parse(folder).root]) assert.equal(await fileProblem(bad), 'folder')
    for (const bad of ['', path.join(folder, '*')]) assert.equal(await fileProblem(bad), 'not-file')
    for (const bad of [junction, path.join(junction, 'keep.txt')]) assert.equal(await fileProblem(bad), 'junction')
    assert.equal(await fileProblem(file), null)
    assert.equal(fs.readFileSync(file, 'utf8'), 'PhotoMap test')
  })

  it('文件符号链接不能代替普通文件', { skip: !windows }, async (t) => {
    const file = make('link-target.txt')
    const link = path.join(home.dir, 'link.txt')
    try {
      fs.symlinkSync(file, link, 'file')
    } catch (e) {
      if (windows && (e as NodeJS.ErrnoException).code === 'EPERM') return t.skip('当前账户不能创建文件符号链接')
      throw e
    }
    assert.equal(await fileProblem(link), 'symlink')
    assert.equal(await verifyDestination(link, stamp(file).fileSize), 'unconfirmed')
  })

  it('回收位置必须是存在且大小吻合的普通文件', async () => {
    const file = make('destination.txt')
    assert.equal(await verifyDestination(file, stamp(file).fileSize), null)
    assert.equal(await verifyDestination(file, 0), 'unconfirmed')
    assert.equal(await verifyDestination(home.dir, 0), 'unconfirmed')
    assert.equal(await verifyDestination(path.join(home.dir, 'absent'), 0), 'unconfirmed')
  })

  const bin = openRecycler()
  const fileProblem = bin.inspect!
  const recycle = (file: string) => bin.recycle(file, stamp(file))
  after(async () => {
    bin.close()
    await home.cleanup()
  })

  it('放进回收站后原处没有了，中文、空格、引号和正斜杠的路径都行', { skip: !real }, async () => {
    for (const name of ['photomap-test-a.txt', "photomap-test 中文 'b' [1].txt"]) {
      const file = make(name)
      // 覆盖半毫秒以上的尾数，Windows 端直接截断会误报「文件有变化」。
      fs.utimesSync(file, 1710000000, 1710000000.0008)
      assert.equal(stamp(file).lastModified, '2024-03-09T16:00:00.001Z')
      assert.equal(await recycle(file.replace(/\\/g, '/')), null)
      assert.equal(fs.existsSync(file), false)
    }
  })

  it('Windows 操作前再次核对大小和修改时间，不匹配时文件留在原处', { skip: !real }, async () => {
    const file = make('photomap-test-changed.txt')
    const saved = stamp(file)
    assert.equal(await bin.recycle(file, { ...saved, fileSize: saved.fileSize + 1 }), 'changed')
    assert.equal(await bin.recycle(file, { ...saved, lastModified: new Date(0).toISOString() }), 'changed')
    assert.equal(fs.readFileSync(file, 'utf8'), 'PhotoMap test')
  })

  it('网络位置没有回收站：不删除，文件留在原处', { skip: !real }, async (t) => {
    const file = make('photomap-test-unc.txt')
    const unc = `\\\\localhost\\${file[0]}$${file.slice(2)}`
    if (!fs.existsSync(unc)) return t.skip('这台电脑不能用管理共享')
    assert.equal(await recycle(unc), 'no-bin')
    assert.equal(fs.readFileSync(file, 'utf8'), 'PhotoMap test')
  })

  it('文件被占用、文件不在：说明原因，后面的文件照常处理', { skip: !real }, async () => {
    const file = make('photomap-test-locked.txt')
    const { spawn } = await import('node:child_process')
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${file}','Open','Read','None'); 'held'; [Console]::In.ReadLine(); $f.Close()`])
    await new Promise((r) => holder.stdout.once('data', r))
    try {
      assert.equal(await recycle(file), 'in-use')
      assert.equal(fs.existsSync(file), true)
    } finally {
      holder.stdin.end('\n')
      await new Promise((r) => holder.once('exit', r))
    }
    assert.equal(await bin.recycle(path.join(home.dir, 'none.txt'), stamp(file)), 'missing')
    assert.equal(await recycle(make('photomap-test-after.txt')), null)
  })

  it('批量放入真实回收站，逐一核对 300 个文件的内容，保留旁边的 RAW 和文件夹', { skip: !real || process.env.GITHUB_ACTIONS !== 'true' }, async () => {
    const folder = path.join(home.dir, 'batch')
    fs.mkdirSync(folder)
    const keep = make('batch/keep.arw')
    const nested = path.join(folder, 'nested')
    fs.mkdirSync(nested)
    const sentinel = make('batch/nested/keep.jpg')
    const destinations: string[] = []
    const batch = openRecycler((file) => destinations.push(file))
    const contents = Array.from({ length: 300 }, (_, i) => Buffer.from('photo-' + i.toString().padStart(3, '0')))
    try {
      for (const [i, bytes] of contents.entries()) {
        const file = path.join(folder, 'photomap-test-' + i + '.jpg')
        fs.writeFileSync(file, bytes)
        assert.equal(await batch.recycle(file, stamp(file)), null)
        assert.ok(!fs.existsSync(file))
      }
    } finally {
      batch.close()
    }
    assert.equal(new Set(destinations).size, contents.length)
    for (const [i, file] of destinations.entries()) {
      assert.match(file, /\\\$Recycle\.Bin\\[^\\]+\\\$R/i)
      assert.deepEqual(fs.readFileSync(file), contents[i])
    }
    assert.deepEqual(fs.readdirSync(folder).sort(), ['keep.arw', 'nested'])
    for (const file of [keep, sentinel]) assert.equal(fs.readFileSync(file, 'utf8'), 'PhotoMap test')
  })

  it('不是 Windows 时不删除任何文件', { skip: windows }, async () => {
    const file = make('photomap-test-other.txt')
    assert.equal(await recycle(file), 'no-bin')
    assert.equal(fs.existsSync(file), true)
  })
})

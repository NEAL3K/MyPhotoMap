import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { openRecycler, BIN_SPACE, pathProblem } = await import('../src/services/recycleBin')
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

  it('每盘只查一次，扣除已用空间、本批文件和余量，未设置上限时保守估算', { skip: !windows }, () => {
    // 只编译容量计算，不加载文件操作接口。
    const script = `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
${BIN_SPACE}
public static class TestSpace {
  public static void Run() {
    const long MB = 1048576;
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

  const bin = openRecycler()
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

  it('不是 Windows 时不删除任何文件', { skip: windows }, async () => {
    const file = make('photomap-test-other.txt')
    assert.equal(await recycle(file), 'no-bin')
    assert.equal(fs.existsSync(file), true)
  })
})

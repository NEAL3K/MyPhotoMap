import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()
const { openRecycler } = await import('../src/services/recycleBin')
const windows = process.platform === 'win32'

// 只动本测试在临时目录里新建的小文本文件；放进回收站的那几个会留在回收站里，名字以 photomap-test- 开头
const make = (name: string) => {
  const file = path.join(home.dir, name)
  fs.writeFileSync(file, 'PhotoMap test')
  return file
}

describe('回收站', () => {
  const bin = openRecycler()
  after(async () => {
    bin.close()
    await home.cleanup()
  })

  it('放进回收站后原处没有了，中文、空格、引号和正斜杠的路径都行', { skip: !windows }, async () => {
    for (const name of ['photomap-test-a.txt', "photomap-test 中文 'b' [1].txt"]) {
      const file = make(name)
      assert.equal(await bin.recycle(file.replace(/\\/g, '/')), null)
      assert.equal(fs.existsSync(file), false)
    }
  })

  it('网络位置没有回收站：不删除，文件留在原处', { skip: !windows }, async (t) => {
    const file = make('photomap-test-unc.txt')
    const unc = `\\\\localhost\\${file[0]}$${file.slice(2)}`
    if (!fs.existsSync(unc)) return t.skip('这台电脑不能用管理共享')
    assert.equal(await bin.recycle(unc), 'no-bin')
    assert.equal(fs.readFileSync(file, 'utf8'), 'PhotoMap test')
  })

  it('文件被占用、文件不在：说明原因，后面的文件照常处理', { skip: !windows }, async () => {
    const file = make('photomap-test-locked.txt')
    const { spawn } = await import('node:child_process')
    const holder = spawn('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${file}','Open','Read','None'); 'held'; [Console]::In.ReadLine(); $f.Close()`])
    await new Promise((r) => holder.stdout.once('data', r))
    try {
      assert.equal(await bin.recycle(file), 'in-use')
      assert.equal(fs.existsSync(file), true)
    } finally {
      holder.stdin.end('\n')
      await new Promise((r) => holder.once('exit', r))
    }
    assert.equal(await bin.recycle(path.join(home.dir, 'none.txt')), 'missing')
    assert.equal(await bin.recycle(make('photomap-test-after.txt')), null)
  })

  it('不是 Windows 时不删除任何文件', { skip: windows }, async () => {
    const file = make('photomap-test-other.txt')
    assert.equal(await bin.recycle(file), 'no-bin')
    assert.equal(fs.existsSync(file), true)
  })
})

import assert from 'node:assert/strict'
import { Worker } from 'node:worker_threads'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import express from 'express'
import { useTempHome } from './helpers'

const home = useTempHome()

const { getSetting, prepareDB, setSetting } = await import('../src/db')
const { defaultHeicDecodes, getCpuThreadInfo, getHeicDecodeChoice, getHeicDecodes, heicMemoryGb, setHeicDecodeChoice, setScanThreads } =
  await import('../src/services/librarySettings')
const { decodeHeic } = await import('../src/services/heicDecoder')
const { configRouter } = await import('../src/routes/config')

prepareDB()
const { maxThreads } = getCpuThreadInfo()
const GB = 1024 ** 3

describe('HEIC 同时解码数', () => {
  it('默认值看电脑内存和物理核心数', () => {
    assert.equal(defaultHeicDecodes(47 * GB, 8), 8)
    assert.equal(defaultHeicDecodes(16 * GB, 8), 8)
    assert.equal(defaultHeicDecodes(8 * GB, 8), 5)
    assert.equal(defaultHeicDecodes(2 * GB, 8), 1)
    assert.equal(defaultHeicDecodes(128 * GB, 24) <= 24, true)
  })

  it('内存估算随张数增加', () => {
    assert.equal(heicMemoryGb(1), 0.7)
    assert.equal(heicMemoryGb(8), 2.8)
    for (let n = 2; n <= 32; n++) assert.ok(heicMemoryGb(n) > heicMemoryGb(n - 1), String(n))
  })

  it('不超过扫描线程数；线程调低再调回来，用户的选择还在', () => {
    setHeicDecodeChoice(maxThreads)
    setScanThreads(1)
    assert.equal(getHeicDecodes(), 1)
    assert.equal(getHeicDecodeChoice(), maxThreads)
    setScanThreads(maxThreads)
    assert.equal(getHeicDecodes(), maxThreads)
  })
})

describe('保存接口', () => {
  let server: Server
  let url = ''
  before(async () => {
    server = express().use(express.json()).use('/api/config', configRouter).listen(0, '127.0.0.1')
    await new Promise((r) => server.once('listening', r))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/config/scan-threads`
  })
  const put = (body: unknown) => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  it('两项分开保存，互不影响；越界和空请求被拒', async () => {
    setSetting('heicDecodeCount', '')
    await put({ threadCount: 1 })
    assert.equal(getSetting('heicDecodeCount'), '', '只改扫描线程时，HEIC 仍是没改过')
    const saved = await (await put({ heicDecodeChoice: maxThreads })).json() as any
    assert.deepEqual([saved.threadCount, saved.heicDecodeChoice, saved.heicMemoryGb.length], [1, maxThreads, maxThreads])
    for (const body of [{}, { heicDecodeChoice: 0 }, { heicDecodeChoice: maxThreads + 1 }, { threadCount: 1.5 }]) assert.equal((await put(body)).status, 400)
  })

  after(() => { server.close() })
})

describe('解码线程', () => {
  // 用 Pillow HEIF 生成的纯红色 32×16 图片，测试时无需安装编码器。
  const red = Buffer.from('AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAXxtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABoAABAAAAAAAAADYAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA/GlwcnAAAADcaXBjbwAAAHVodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQApQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbqrprm4CGgwIAAAAyAAAADAIRiAAEABkQBwXPBiQAAABNjb2xybmNseAABAA0ABoAAAAAUaXNwZQAAAAAAAABAAAAAQAAAAChjbGFwAAAAIAAAAAEAAAAQAAAAAf///+AAAAAC////0AAAAAIAAAAQcGl4aQAAAAADCAgIAAAAGGlwbWEAAAAAAAAAAQABBYECAwWEAAAAPm1kYXQAAAAyKAGvBPIWhzRxZNLf/Jd///8rTey/kupBJtUI7P1SxGAmv3XroGTEzROpbNAoK6inXqY=', 'base64')

  async function checkRed(result: ReturnType<typeof decodeHeic>) {
    const { width, height, data } = await result
    assert.deepEqual([width, height, data.length], [32, 16, 32 * 16 * 4])
    assert.ok(data[0] > 240 && data[1] < 15 && data[2] < 15 && data[3] === 255)
  }

  it('解码线程意外退出只影响正在解码的那张，其他线程和后续解码正常', async (t) => {
    const post = Worker.prototype.postMessage
    t.mock.method(Worker.prototype, 'postMessage', function (this: Worker, ...args: Parameters<typeof post>) {
      post.apply(this, args)
      void this.terminate()
    }, { times: 1 })
    const failed = assert.rejects(decodeHeic(red), /HEIC 解码线程意外结束/)
    await Promise.all([failed, checkRed(decodeHeic(red))])
    await Promise.all([checkRed(decodeHeic(red)), checkRed(decodeHeic(red))])
  })

  it('成功解码 HEIC 并传回 RGBA 像素', async () => {
    await checkRed(decodeHeic(red))
  })

  it('文件损坏时报原来的错误，之后还能继续用；不拦着进程退出', async () => {
    const small = Buffer.from('not a heic file at all')
    const results = await Promise.allSettled([1, 2, 3].map(() => decodeHeic(small)))
    for (const r of results) assert.match(String((r as PromiseRejectedResult).reason), /not a HEIC image/)
    await assert.rejects(decodeHeic(small), /not a HEIC image/)
    assert.equal(small.toString(), 'not a heic file at all')
  })
})

after(() => home.cleanup())

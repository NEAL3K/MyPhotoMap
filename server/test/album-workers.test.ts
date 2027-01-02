import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { pauseAlbumReads, resumeAlbumReads, runAlbumWorker, warmReader } from '../src/services/albumWorkers'

function start() {
  return new Worker(`
    const { parentPort, threadId } = require('node:worker_threads')
    parentPort.on('message', request => {
      if (request === 'crash') throw new Error('reader crashed')
      if (request !== 'hold') parentPort.postMessage({ request, threadId })
    })
  `, { eval: true })
}

const read = (request: string, signal = new AbortController().signal) =>
  runAlbumWorker<{ request: string; threadId: number }>(start, signal, request)

afterEach(async () => { await pauseAlbumReads() })

test('同一线程依次处理两次请求，各自收到对应的回复', async () => {
  resumeAlbumReads()
  const first = await read('one')
  const second = await read('two')
  assert.equal(first?.request, 'one')
  assert.equal(second?.request, 'two')
  assert.equal(second?.threadId, first?.threadId)
})

test('一个线程崩溃后，即使另一个仍在运行，队列也会继续', async () => {
  resumeAlbumReads()
  const controller = new AbortController()
  const busy = read('hold', controller.signal)
  const failed = assert.rejects(read('crash'), /reader crashed/)
  const queued = read('queued')
  try {
    await failed
    assert.equal((await queued)?.request, 'queued')
  } finally {
    controller.abort()
    await busy
  }
})

test('取消最后一次读取和重置完成后，分别补回一个预加载线程', async () => {
  resumeAlbumReads()
  const created: Worker[] = []
  warmReader(() => {
    const worker = start()
    created.push(worker)
    return worker
  })
  const controller = new AbortController()
  const busy = read('hold', controller.signal)
  controller.abort()
  await busy
  assert.equal(created.length, 2)
  assert.equal((await read('next'))?.threadId, created[1].threadId)
  await pauseAlbumReads()
  assert.equal(created.length, 2)
  resumeAlbumReads()
  assert.equal(created.length, 3)
  assert.equal((await read('fresh'))?.threadId, created[2].threadId)
})

/**
 * HEIC 解码放在独立线程里：解码是连续的计算，一张要半秒以上，留在主线程会让网页一直等。
 * 线程按需创建，空闲一会儿后结束，把内存还给系统。
 */
import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'

export type DecodedImage = { width: number; height: number; data: Uint8Array }

const IDLE_MS = 10_000

// 直接用源码字符串启动，安装版打包成一个文件后也不用另带线程脚本
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
const decode = require(workerData)
parentPort.on('message', async (buffer) => {
  try {
    const { width, height, data } = await decode({ buffer })
    parentPort.postMessage({ width, height, data }, [data.buffer])
  } catch (e) {
    parentPort.postMessage({ error: String((e && e.message) || e) })
  }
})`

type Job = { resolve: (image: DecodedImage) => void; reject: (e: Error) => void }
type Decoder = { worker: Worker; job: Job | null; timer?: NodeJS.Timeout }
const idle: Decoder[] = []

function createDecoder(): Decoder {
  const worker = new Worker(WORKER_SOURCE, { eval: true, workerData: createRequire(import.meta.url).resolve('heic-decode') })
  const decoder: Decoder = { worker, job: null }
  worker.on('message', (r: DecodedImage | { error: string }) => {
    const job = decoder.job!
    decoder.job = null
    // 空闲的线程不拦着进程退出
    worker.unref()
    decoder.timer = setTimeout(() => remove(decoder), IDLE_MS)
    decoder.timer.unref()
    idle.push(decoder)
    if ('error' in r) job.reject(new Error(r.error))
    else job.resolve(r)
  })
  // 线程自己结束（多半是内存不够）：这一张报错，后面的另开线程
  const lost = (e: Error) => {
    remove(decoder)
    decoder.job?.reject(e)
    decoder.job = null
  }
  worker.on('error', lost)
  worker.on('exit', (code) => lost(new Error(`HEIC 解码线程意外结束（${code}）`)))
  return decoder
}

function remove(decoder: Decoder) {
  const i = idle.indexOf(decoder)
  if (i >= 0) idle.splice(i, 1)
  clearTimeout(decoder.timer)
  void decoder.worker.terminate()
}

/** 解码一张 HEIC，得到已转正的 RGBA 像素。同时调用几次就开几个线程，张数由调用方限制 */
export function decodeHeic(file: Buffer): Promise<DecodedImage> {
  const decoder = idle.pop() ?? createDecoder()
  clearTimeout(decoder.timer)
  decoder.worker.ref()
  return new Promise<DecodedImage>((resolve, reject) => {
    decoder.job = { resolve, reject }
    // 复制一份再转交：小文件的 Buffer 和别的数据共用一块内存
    const copy = new Uint8Array(file)
    decoder.worker.postMessage(copy, [copy.buffer])
  })
}

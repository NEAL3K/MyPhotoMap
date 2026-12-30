import { GpxError, MAX_GPX_BYTES, type GpxTrack } from './gpx'

const TIMEOUT = 20_000

/** 在后台线程里读一个 GPX 文件。cancel 之后结果不会再回来；超时也会停掉线程 */
export function readGpx(file: File): { done: Promise<GpxTrack>; cancel: () => void } {
  let stop = () => {}
  const done = new Promise<GpxTrack>((resolve, reject) => {
    if (!/\.gpx$/i.test(file.name)) return reject(new GpxError('type'))
    if (file.size > MAX_GPX_BYTES) return reject(new GpxError('size'))
    const worker = new Worker(new URL('./gpxWorker.ts', import.meta.url), { type: 'module' })
    const timer = setTimeout(() => finish(() => reject(new GpxError('timeout'))), TIMEOUT)
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      worker.terminate()
      settle()
    }
    stop = () => finish(() => {})
    worker.onmessage = ({ data }) => finish(() => (data.track ? resolve(data.track) : reject(new GpxError(data.error))))
    worker.onerror = (e) => {
      e.preventDefault()
      finish(() => reject(new GpxError('read')))
    }
    worker.postMessage(file)
  })
  return { done, cancel: () => stop() }
}

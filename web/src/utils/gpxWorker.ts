import { GpxError, parseGpx } from './gpx'

// 读文件、解码、解析都在后台线程，只把整理好的数组交回页面
self.onmessage = async (e: MessageEvent<File>) => {
  const post = (data: unknown, move: Transferable[] = []) => (self as unknown as Worker).postMessage(data, move)
  let bytes: ArrayBuffer
  try { bytes = await e.data.arrayBuffer() } catch { return post({ error: 'read' }) }
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return post({ error: 'encoding' }) }
  try {
    const track = parseGpx(text)
    post({ track }, [track.t, track.lat, track.lng, track.run, track.order, track.blocked].map((a) => a.buffer as ArrayBuffer))
  } catch (err) {
    post({ error: err instanceof GpxError ? err.code : 'format' })
  }
}

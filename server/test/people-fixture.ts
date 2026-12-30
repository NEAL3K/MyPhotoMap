import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir } from 'node:fs/promises'
import sharp from 'sharp'
import type { AiModel } from '../src/services/ai/contracts'

export const model: AiModel = {
  task: 'facial-recognition', modelName: 'buffalo_l', revision: 'd09715916a0778919a770c343533641e250b8699',
  preprocessing: 'rgb-scrfd640-arcface112-v1', dimension: 512, normalization: 'none', device: 'cpu', ready: true,
}

// 由 JPEG 宽度辨认合成样片，不依赖文件名或元数据。最后两张分别为合照、无人照片。
const samples = [[0], [0], [0], [0], [0], [1], [1], [1], [2], [2], [2], [0, 1], []]
const width = 400
export async function pictures(root: string) {
  await mkdir(root, { recursive: true })
  for (const [i, ids] of samples.entries()) {
    const faces = ids.map((id, j) => `<g transform="translate(${130 + j * 160} 110)">
      <circle r="64" fill="${['#ebaa70', '#7dbcac', '#ae97d6'][id]}"/>
      <path d="M-28 -10v6 M28 -10v6 M-18 17 Q0 36 18 17" fill="none" stroke="#383328" stroke-linecap="round" stroke-width="8"/>
      </g>`).join('')
    await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width + i}" height="220">
      <rect width="100%" height="100%" fill="#f7f4e9"/>${faces}</svg>`)).jpeg().toFile(`${root}/${i}.jpg`)
  }
}

export async function services() {
  const mtKey = randomUUID()
  const key = randomUUID()
  const state = { calls: 0, mtCalls: 0, offline: false, fail: 0, ambiguous: false, hold: undefined as Promise<void> | undefined }
  const server = createServer(async (req, res) => {
    if (state.offline) return req.socket.destroy()
    const mt = req.url === '/check' || req.url === '/represent'
    const names = { detector_backend: 'insightface', recognition_model: model.modelName }
    if (req.url === '/ping') return res.end('pong')
    if (mt ? req.headers['api-key'] !== mtKey : req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end()
    if (req.url === '/check') return res.end(JSON.stringify({ ...names, result: 'pass' }))
    if (req.url === '/v1/capabilities') return res.end(JSON.stringify({ protocolVersion: 1, serviceVersion: '1', features: [model.task], models: [model] }))
    if (!mt && req.url !== '/predict') return res.writeHead(404).end()
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': req.headers['content-type']! } }).formData()
    const file = form.get(mt ? 'file' : 'image') as File
    const meta = await sharp(Buffer.from(await file.arrayBuffer())).metadata()
    const i = meta.width - width
    const ids = state.ambiguous && i === 0 ? [0, 0] : samples[i] ?? []
    if (mt) state.mtCalls++
    else {
      if (++state.calls === state.fail) return res.writeHead(503).end()
      await state.hold
    }
    const faces = ids.map((id, j) => {
      const x = 70 + (state.ambiguous && i === 0 ? 3 : 160) * j + Number(!mt)
      // 两边故意用互换的特征。若混算，同维同名也会认错人。
      const embedding = Array(512).fill(0)
      embedding[mt ? id : 2 - id] = 4
      return mt ? { embedding, facial_area: { x, y: 50, w: 120, h: 120 }, face_confidence: 1 }
        : { embedding: JSON.stringify(embedding), boundingBox: { x1: x, y1: 50, x2: x + 120, y2: 170 }, score: 1 }
    })
    res.end(JSON.stringify(mt ? { ...names, result: faces } : { imageWidth: meta.width, imageHeight: meta.height, [model.task]: faces.reverse() }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = 'http://127.0.0.1:' + (server.address() as { port: number }).port
  return { state, mt: { address, key: mtKey }, local: { address, key }, close() { server.closeAllConnections(); server.close() } }
}

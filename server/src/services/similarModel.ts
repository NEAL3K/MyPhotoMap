/**
 * 画面相似用的本机模型：EmbeddingGemma 2（q8，图像 70 档），把一张画面算成 768 个数，两张的点积越大越像。
 *
 * 模型和运行组件都不随软件带，由用户在配置里指明位置（config.ts 的 SIMILAR）；没配置时只是不能算画面相似。
 * 推理在单独的子进程里跑：占内存 1 GB 以上，也不能卡住网页。第一次要用时才启动，空闲一会儿后结束。全程不联网。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs, { promises as fsp } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { SIMILAR } from '../config'
import { decodeHeic } from './heicDecoder'
import { imageSource } from './raw'

/** 向量随模型、档位和图片处理方式一起变，改了任何一项都要换这个名字，旧向量不再使用 */
export const MODEL_ID = 'embeddinggemma-2-q8-70/1'
export const VECTOR_SIZE = 768
/** 一次交给模型几张。取消要等手上这一批算完 */
export const BATCH_SIZE = 4
const IDLE_MS = 60_000
const BATCH_TIMEOUT_MS = 180_000

// 这一套权重的四个文件；换成别的版本或别的量化，分数就不能和现在的阈值比
const MODEL_FILES: { name: string; size: number; sha256?: string }[] = [
  { name: 'model_quantized.onnx', size: 495165, sha256: 'd06edd601f851c633a2519304cbeb8dc6170d7ceb61b436625c17fb9b6e74953' },
  { name: 'model_quantized.onnx_data', size: 313724928 },
  { name: 'vision_encoder_quantized.onnx', size: 162495, sha256: 'bb0de2df53a2448a32dc7908a187c168c8afd514d4d6f674f7f46024875fa4e3' },
  { name: 'vision_encoder_quantized.onnx_data', size: 195228672 },
]

/** off：没有配置；model / runtime：配置了，但那个文件夹里的文件不对；ready：可以用 */
export type SimilarState = 'off' | 'model' | 'runtime' | 'ready'

export async function similarState({ MODEL_DIR, RUNTIME_DIR } = SIMILAR): Promise<SimilarState> {
  if (!MODEL_DIR && !RUNTIME_DIR) return 'off'
  try {
    for (const f of MODEL_FILES) {
      const file = path.join(MODEL_DIR, 'onnx', f.name)
      if (!MODEL_DIR || (await fsp.stat(file)).size !== f.size) return 'model'
      if (f.sha256 && crypto.createHash('sha256').update(await fsp.readFile(file)).digest('hex') !== f.sha256) return 'model'
    }
  } catch {
    return 'model'
  }
  const ok = RUNTIME_DIR && ['onnxruntime-node', 'onnxruntime-common'].every((name) => fs.existsSync(path.join(RUNTIME_DIR, name, 'package.json')))
  return ok ? 'ready' : 'runtime'
}

export type Pixels = { width: number; height: number; data: Uint8Array }

// 模型的输入只有四百像素左右，先缩到这么大再交给子进程，不必传整张原图
const PIXELS_EDGE = 1024

/** 读出一张照片按显示方向摆正的画面（sRGB，每像素三个字节） */
export async function loadPixels(file: string): Promise<Pixels> {
  let image: sharp.Sharp
  if (/\.hei[cf]$/i.test(file)) {
    const { width, height, data } = await decodeHeic(await fsp.readFile(file))
    image = sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } })
  } else {
    image = sharp(await imageSource(file)).rotate()
  }
  const { data, info } = await image
    .resize(PIXELS_EDGE, PIXELS_EDGE, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' })
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.channels !== 3) throw new Error('unexpected channels')
  return { width: info.width, height: info.height, data }
}

// 与 heicDecoder.ts 相同：直接用源码字符串启动，安装版打包成一个文件后也不用另带脚本。
// 图片处理要和模型训练时一致：双三次缩放（系数 -0.5，先横后竖，取整到 8 位），切成 16×16 的小块，每 3×3 块算一个标记
const CHILD_SOURCE = String.raw`
const path = require('node:path')
const { createRequire } = require('node:module')
try { require('node:os').setPriority(10) } catch {}
const BUDGET = 70, PATCH = 16, CELL = 48, SLOTS = BUDGET * 9, DIM = 768

function targetSize(w, h) {
  const scale = Math.sqrt((BUDGET * CELL * CELL) / (w * h))
  let W = CELL * Math.floor((scale * w) / CELL), H = CELL * Math.floor((scale * h) / CELL)
  if (!W) { W = CELL; H = CELL * Math.min(Math.floor(h / w), BUDGET) }
  if (!H) { H = CELL; W = CELL * Math.min(Math.floor(w / h), BUDGET) }
  return [W, H]
}
function kernel(x) {
  x = Math.abs(x)
  if (x < 1) return (1.5 * x - 2.5) * x * x + 1
  return x < 2 ? ((-0.5 * x + 2.5) * x - 4) * x + 2 : 0
}
function taps(from, to) {
  const ratio = from / to, spread = Math.max(1, ratio), out = []
  for (let i = 0; i < to; i++) {
    const center = (i + 0.5) * ratio
    const first = Math.max(0, Math.trunc(center - 2 * spread + 0.5)), last = Math.min(from, Math.trunc(center + 2 * spread + 0.5))
    const w = []
    for (let k = first; k < last; k++) w.push(kernel((k + 0.5 - center) / spread))
    const sum = w.reduce((a, b) => a + b, 0)
    out.push({ first, weights: Int32Array.from(w, (v) => Math.trunc((v / sum) * 4194304 + (v < 0 ? -0.5 : 0.5))) })
  }
  return out
}
// stride：沿缩放方向相邻两个样本隔多少字节；lines：有多少条互不相干的线，lineStart 给出每条的起点
function scaleAxis(src, dst, table, lines, srcStart, dstStart, srcStride, dstStride) {
  for (let l = 0; l < lines; l++) {
    const s0 = srcStart(l), d0 = dstStart(l)
    for (let i = 0; i < table.length; i++) {
      const { first, weights } = table[i]
      let sum = 2097152
      for (let k = 0, at = s0 + first * srcStride; k < weights.length; k++, at += srcStride) sum += src[at] * weights[k]
      dst[d0 + i * dstStride] = sum >> 22 // 目标是 Uint8ClampedArray，超出 0–255 的自动截断
    }
  }
}
function resize({ data, width, height }, W, H) {
  let rows = data
  if (W !== width) {
    rows = new Uint8ClampedArray(W * height * 3)
    const at = (w) => (l) => Math.floor(l / 3) * w * 3 + (l % 3)
    scaleAxis(data, rows, taps(width, W), height * 3, at(width), at(W), 3, 3)
  }
  if (H === height) return rows
  const out = new Uint8ClampedArray(W * H * 3)
  scaleAxis(rows, out, taps(height, H), W * 3, (l) => l, (l) => l, W * 3, W * 3)
  return out
}

let ort, main, vision
async function load({ modelDir, runtimeDir }) {
  ort = createRequire(path.join(runtimeDir, 'index.js'))('onnxruntime-node')
  const options = {
    executionProviders: ['cpu'], intraOpNumThreads: 4, interOpNumThreads: 1, executionMode: 'sequential', graphOptimizationLevel: 'all',
    extra: { session: { 'intra_op.allow_spinning': '0', 'inter_op.allow_spinning': '0' } },
  }
  const open = (name) => ort.InferenceSession.create(path.join(modelDir, 'onnx', name + '_quantized.onnx'), options)
  vision = await open('vision_encoder')
  main = await open('model')
}
async function embed(images) {
  const n = images.length
  const pixels = new Float32Array(n * SLOTS * DIM), positions = new BigInt64Array(n * SLOTS * 2).fill(-1n)
  const rows = images.map((image, index) => {
    const [W, H] = targetSize(image.width, image.height)
    const rgb = resize(image, W, H), cols = W / PATCH, count = cols * (H / PATCH)
    for (let p = 0; p < count; p++) {
      const x = p % cols, y = Math.floor(p / cols), slot = index * SLOTS + p
      positions[slot * 2] = BigInt(x)
      positions[slot * 2 + 1] = BigInt(y)
      for (let r = 0; r < PATCH; r++) {
        const from = ((y * PATCH + r) * W + x * PATCH) * 3, to = slot * DIM + r * PATCH * 3
        for (let c = 0; c < PATCH * 3; c++) pixels[to + c] = rgb[from + c] / 255
      }
    }
    return [2, 255999, ...new Array(count / 9).fill(258880), 258882, 1]
  })
  const length = Math.max(...rows.map((r) => r.length))
  const ids = new BigInt64Array(n * length), mask = new BigInt64Array(n * length)
  rows.forEach((row, i) => row.forEach((id, k) => { ids[i * length + k] = BigInt(id); mask[i * length + k] = 1n }))
  const empty = () => new ort.Tensor('float32', new Float32Array(0), [0, 512])
  const seen = await vision.run({
    pixel_values: new ort.Tensor('float32', pixels, [n, SLOTS, DIM]),
    pixel_position_ids: new ort.Tensor('int64', positions, [n, SLOTS, 2]),
  }, ['image_features'])
  const { sentence_embedding } = await main.run({
    input_ids: new ort.Tensor('int64', ids, [n, length]), attention_mask: new ort.Tensor('int64', mask, [n, length]),
    image_features: seen.image_features, audio_features: empty(), video_features: empty(),
  }, ['sentence_embedding'])
  return images.map((_, i) => {
    const v = sentence_embedding.data.slice(i * DIM, (i + 1) * DIM)
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0))
    if (v.length !== DIM || !(norm > 0) || !Number.isFinite(norm)) throw new Error('unexpected model output')
    return v.map((x) => x / norm)
  })
}
process.on('disconnect', () => process.exit(0))
process.on('message', async ({ config, images }) => {
  try {
    if (!main) await load(config)
    process.send({ vectors: await embed(images) })
  } catch (e) {
    process.send({ error: String((e && e.message) || e) })
  }
})`

type Reply = { vectors: Float32Array[] } | { error: string }
let child: ChildProcess | null = null
let idleTimer: NodeJS.Timeout | undefined
let queue: Promise<unknown> = Promise.resolve()

function start(): ChildProcess {
  const c = spawn(process.execPath, ['-e', CHILD_SOURCE], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    serialization: 'advanced',
    windowsHide: true,
    // 不把密钥等环境变量带过去，只留系统加载组件要用的
    env: Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'HOME', 'LD_LIBRARY_PATH'].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))),
  })
  c.on('exit', () => {
    if (child === c) child = null
  })
  // 空着的子进程不拦着软件退出
  c.unref()
  c.channel?.unref()
  return c
}

export function stopModel(): void {
  clearTimeout(idleTimer)
  child?.kill()
  child = null
}

function send(images: Pixels[]): Promise<Float32Array[]> {
  clearTimeout(idleTimer)
  const c = (child ??= start())
  c.channel?.ref()
  return new Promise<Float32Array[]>((resolve, reject) => {
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      c.off('message', onMessage)
      c.off('exit', onExit)
      c.off('error', onError)
      c.channel?.unref()
      settle()
    }
    const onMessage = (r: Reply) => finish(() => {
      idleTimer = setTimeout(stopModel, IDLE_MS)
      idleTimer.unref()
      if ('error' in r) reject(new Error(r.error))
      else resolve(r.vectors)
    })
    const onExit = (code: number | null) => finish(() => reject(new Error(`模型进程意外结束（${code}）`)))
    const onError = (e: Error) => finish(() => {
      stopModel()
      reject(e)
    })
    const timer = setTimeout(() => {
      stopModel() // 触发上面的 exit
    }, BATCH_TIMEOUT_MS)
    c.on('message', onMessage)
    c.on('exit', onExit)
    c.on('error', onError)
    c.send({ config: { modelDir: SIMILAR.MODEL_DIR, runtimeDir: SIMILAR.RUNTIME_DIR }, images }, (e) => {
      if (e) onError(e)
    })
  })
}

/** 算出这几张画面的单位向量，顺序与传入的一致。一次最多 BATCH_SIZE 张 */
export function embedImages(images: Pixels[]): Promise<Float32Array[]> {
  const job = queue.then(() => send(images))
  queue = job.catch(() => {})
  return job
}

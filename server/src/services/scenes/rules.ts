import { createHash } from 'node:crypto'
import { AiError, modelKey } from '../ai/client'
import type { AiModel } from '../ai/contracts'

// 场景独立验证 scene-preview-v2（XM3600、COCO，2026-12-30）。仅移入 enabledForPreview
// 的三项及其 promptIndices 选中的原文。未校准的设备、量化和处理流程不能沿用阈值。
export const previewModel: AiModel = {
  task: 'clip', modelName: 'embeddinggemma-2-70-fp16', revision: 'daa72c51243991dfcaf9f9137d2c573d8f7790c0',
  preprocessing: 'gemma2-rgb70-searchquery-v1', dimension: 768, normalization: 'l2', device: 'cuda', ready: true,
}
// 来源规则固定了送图版本。核心升级处理链时必须另行验证，不能跟着 modelKey 自动放行。
export const previewKey = modelKey(previewModel)
const devices = new Set(['cuda', 'cpu', 'directml'])
export const verifiedDevice = (device: string | null): device is string => !!device && devices.has(device)
// 服务端负责添加一次 SearchQuery 前缀，encodeText 只收原文。前缀也是文本缓存身份的一部分。
export const textKey = (device: string) => JSON.stringify([previewKey, device, 'task: search result | query: '])
export const cacheDevices = [...devices]
export const compatible = (m: AiModel | null) => !!m && modelKey(m) === previewKey && JSON.parse(previewKey)[0] === 'jpeg-v1'

export type Rule = { id: string; label: string; threshold: number; prompts: string[] }
export const rules: Rule[] = [
  { id: 'food', label: '美食', threshold: 0.655,
    prompts: ['做好的美食', '摆盘的菜肴或甜点', 'prepared food', 'a serving of cooked food or dessert'] },
  { id: 'dog', label: '狗', threshold: 0.66, prompts: ['一只狗', '照片里的宠物狗或小狗'] },
  { id: 'boat', label: '船', threshold: 0.665, prompts: ['水上航行的船', '停泊的小船或大船'] },
]

export function ruleKey(r: Rule, textDevices: string) {
  return createHash('sha256').update(JSON.stringify([textKey(textDevices), 'mean_cosine-v1', r.id, r.prompts, r.threshold])).digest('hex')
}

// 不修改索引给出的原向量。各描述单独归一化，避免较长向量造成加权。
export function unit(vector: Float32Array) {
  if (vector.length !== previewModel.dimension) throw new AiError('protocol')
  let square = 0
  for (const n of vector) square += n * n
  if (!Number.isFinite(square) || square <= 0) throw new AiError('protocol')
  const norm = Math.sqrt(square)
  return Float64Array.from(vector, n => n / norm)
}

export function score(image: Float64Array, texts: Float64Array[]) {
  const evidence = texts.map(text => {
    let dot = 0
    for (let i = 0; i < image.length; i++) dot += image[i] * text[i]
    return dot
  })
  return { evidence, mean: evidence.reduce((sum, n) => sum + n, 0) / evidence.length }
}

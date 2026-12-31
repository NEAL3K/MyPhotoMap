import { ui } from '../../composables/uiText'
import { immichProtocol, type AiFeature, type AiState, type ModelFile, type ModelId, type ModelOption } from '../../utils/aiApi'

export const taskNames = { 'facial-recognition': '人物识别', clip: '搜图', ocr: '文本识别' } as const

/** 模型显示的名称和档次，按 MyPhotoMap AI 的模型编号对应。不在表里的直接写编号 */
const names: Record<string, { name: string; tag?: '高性能' | '轻量' } | undefined> = {
  'embeddinggemma-2-70-fp16': { name: 'EmbeddingGemma 2', tag: '高性能' },
  'embeddinggemma-2-70-q8': { name: 'EmbeddingGemma 2 Q8' },
  'siglip2-b16-224-fp16': { name: 'SigLIP2 B/16', tag: '轻量' },
  'siglip2-b16-224': { name: 'SigLIP2 B/16 FP32' },
  'chinese-clip-b16-rgb': { name: 'Chinese-CLIP' },
  'PP-OCRv6_medium': { name: 'PP-OCRv6 medium', tag: '高性能' },
  'PP-OCRv6_small': { name: 'PP-OCRv6 small', tag: '轻量' },
  'PP-OCRv5_server': { name: 'PP-OCRv5 server' },
}
export const modelName = (id: string) => names[id]?.name ?? id
export function modelTag(id: string) {
  const tag = names[id]?.tag
  return tag ? ui(tag) : ''
}

export const sameModel = (a: Omit<ModelId, 'task'> | null, b: Omit<ModelId, 'task'> | null) =>
  !!a && !!b && a.modelName === b.modelName && a.revision === b.revision
/** 选中的那一款 */
export const chosenOption = (f: AiFeature): ModelOption | undefined => f.options.find(o => sameModel(o, f.model))
/** 下载到百分之几，没在下载时是 null。不到头时不写成 100% */
export const downloadPercent = (file?: ModelFile) => file?.status !== 'downloading' ? null
  : file.bytes ? Math.min(99, Math.floor(file.downloadedBytes / file.bytes * 100)) : 0
/** 服务给的原因是错误码，只有磁盘满了要主人处理 */
export const downloadProblem = (file?: ModelFile) => file?.status !== 'failed' ? ''
  : file.error === 'disk_full' ? ui('下载失败，磁盘空间不足') : ui('下载失败')
/** 现在能用的结果一共多少张，换模型要重新识别的就是这些 */
export const usableCount = (f: AiFeature) => f.libraries.reduce((n, l) => n + l.usable, 0)

/** 只能自己准备的模型，导入时文件夹里须有的文件。与 MyPhotoMap AI 的模型清单一致 */
export const importFiles: Record<string, string[] | undefined> = {
  'siglip2-b16-224': ['textual\\model.onnx', 'textual\\model.safetensors', 'textual\\tokenizer.json', 'visual\\model.onnx', 'visual\\model.safetensors'],
}

/** 能不能设置 Immich ML。地址由环境变量指定时不能改 */
export function immichSupport(state?: AiState) {
  const support = state?.immich
  return state?.source !== 'env' && support?.protocol === immichProtocol ? support : undefined
}
/** 正在用 Immich ML */
export const usingImmich = (state?: AiState) => !!state?.immich?.installedModels?.length

const sourceRoles = { detection: '文字检测', recognition: '文字识别', orientation: '方向识别', model: '模型' } as const
/** 多来源只用于展示。遇到旧版或无法完整显示的清单，仍用原来的 source */
export function modelSources(file?: ModelFile) {
  const list = file?.sources
  if (!Array.isArray(list) || list.length < 2) return []
  for (const item of list) {
    if (!item || typeof item.role !== 'string' || !Object.prototype.hasOwnProperty.call(sourceRoles, item.role) ||
      typeof item.source !== 'string') return []
    try {
      const url = new URL(item.source)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return []
    } catch { return [] }
  }
  if (list.every(item => item.source === list[0].source)) return []
  return list.map(item => ({ role: ui(sourceRoles[item.role]), source: item.source }))
}

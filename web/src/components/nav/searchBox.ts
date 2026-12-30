import { ref } from 'vue'
import type { AiTask } from '../../utils/aiApi'

/** 综合搜索、文件名和文件夹、文本识别内容、以文搜图、以图搜图。离开画廊再回来时保留上次选的类型 */
export type SearchKind = 'all' | 'name' | 'ocr' | 'clip' | 'image'
export const searchKind = ref<SearchKind>('all')

/** 下拉栏的各项。max 与各自接口的长度上限一致；ai 是要用到的识别，综合搜索只查数据库，不需要 */
export const SEARCH_KINDS = {
  all: { name: '综合搜索', hint: '文件名、文件夹或照片里的字', note: '下面两种一起找', max: 255 },
  name: { name: '文件名和文件夹', hint: '如 IMG_2041', note: '如 IMG_2041', max: 255 },
  ocr: { name: '文本识别内容', hint: '如茶馆', note: '如茶馆', max: 256, ai: 'ocr' },
  clip: { name: '以文搜图', hint: '如傍晚在海边散步的人', note: '如傍晚在海边散步的人', max: 512, ai: 'clip' },
  image: { name: '以图搜图', hint: '', note: '选一张图片，找相似的', max: 0, ai: 'clip' },
} as const satisfies Record<SearchKind, { name: string; hint: string; note: string; max: number; ai?: AiTask }>

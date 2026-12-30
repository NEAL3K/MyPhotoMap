import { ref } from 'vue'

/** 画面、照片文字、文件名。离开画廊再回来时保留上次选的类型 */
export type SearchKind = 'clip' | 'ocr' | 'name'
export const searchKind = ref<SearchKind>('clip')

/**
 * 全局设置、图库和对照照片窗口的打开/定位状态，供任意页面跳转到指定分类、字段或「添加图库」向导。
 */
import { ref } from 'vue'
import type { CompareTarget } from '../components/compare/compareNavigation'
import type { CategoryId } from '../components/settings/registry'

export const settingsOpen = ref(false)
export const settingsCategory = ref<CategoryId>('general')
export const settingsFocus = ref<string | null>(null)
export const settingsFocusNonce = ref(0)

export const libraryOpen = ref(false)
export const libraryRoot = ref<string | undefined>(undefined)
export const libraryStartAdd = ref(false)

/** 关闭时没有目标。仅从大图主动查找才会在打开时自动开始。 */
export const compareTarget = ref<CompareTarget | null>(null)
export function openCompare(target: CompareTarget = { mode: 'browse' }) {
  compareTarget.value = target
}

// 后台查找的 target 不是照片。只在发起查找的窗口记住对应的单张，重开时不重复提交。
let lastSingle: { task: string; photo: string } | undefined
export function rememberCompareTask(task: string, photo: string | null) {
  lastSingle = photo ? { task, photo } : undefined
}
export function openCompareTask(task?: string) {
  if (lastSingle && task === lastSingle.task) openCompare({ mode: 'single', photo: lastSingle.photo })
  else openCompare()
}

export function openSettings(category?: CategoryId, focus?: string) {
  settingsCategory.value = category ?? 'general'
  if (focus) {
    settingsFocus.value = focus
    settingsFocusNonce.value++
  } else {
    settingsFocus.value = null
  }
  settingsOpen.value = true
}

export function clearSettingsFocus() {
  settingsFocus.value = null
}

export function openLibrary(options?: { root?: string; startAdd?: boolean }) {
  libraryRoot.value = options?.root
  libraryStartAdd.value = Boolean(options?.startAdd)
  libraryOpen.value = true
}

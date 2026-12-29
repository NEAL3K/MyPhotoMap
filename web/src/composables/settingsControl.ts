/**
 * 全局设置对话框与图库对话框的打开/定位状态，供任意页面跳转到指定分类、字段或「添加图库」向导。
 */
import { ref } from 'vue'
import type { CategoryId } from '../components/settings/registry'

export const settingsOpen = ref(false)
export const settingsCategory = ref<CategoryId>('general')
export const settingsFocus = ref<string | null>(null)
export const settingsFocusNonce = ref(0)

export const picksWindow = ref<'photos' | 'settings' | null>(null)

export const libraryOpen = ref(false)
export const libraryRoot = ref<string | undefined>(undefined)
export const libraryStartAdd = ref(false)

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

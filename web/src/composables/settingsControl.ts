/**
 * 全局设置、图库、人物和对照照片对话框的打开/定位状态，供任意页面跳转到指定分类、字段或「添加图库」向导。
 */
import { ref } from 'vue'
import type { AiTask } from '../utils/aiApi'
import type { CompareTarget } from '../components/compare/compareNavigation'
import type { CategoryId } from '../components/settings/registry'

export const settingsOpen = ref(false)
export const settingsCategory = ref<CategoryId>('general')
export const settingsFocus = ref<string | null>(null)
export const settingsFocusNonce = ref(0)

export const picksWindow = ref<'photos' | 'settings' | null>(null)

export const libraryOpen = ref(false)
export const libraryRoot = ref<string | undefined>(undefined)
export const libraryStartAdd = ref(false)

/** 关闭时没有目标。大图入口定位到这张照片所在的已有分组。 */
export const compareTarget = ref<CompareTarget | null>(null)
export function openCompare(target: CompareTarget = { mode: 'browse' }) {
  compareTarget.value = target
}

export const aiSettingsTask = ref<AiTask | null>(null)
export function openAiSettings(task: AiTask = 'clip') {
  aiSettingsTask.value = task
}

export const peopleOpen = ref(false)
/** 要看的人物；每次都是新对象，窗口已经开着时再指定同一个人也会切过去 */
export const peopleTarget = ref<{ id: number } | null>(null)

/** 打开人物窗口；带上 personId 直接看这个人 */
export function openPeople(personId?: number) {
  peopleTarget.value = personId === undefined ? null : { id: personId }
  peopleOpen.value = true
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

/**
 * 全局设置、图库、人物对话框的打开/定位状态，供任意页面跳转到指定分类、字段或「添加图库」向导。
 */
import { ref } from 'vue'
import type { AiTask } from '../utils/aiApi'
import type { CategoryId } from '../components/settings/registry'

export const settingsOpen = ref(false)
export const settingsCategory = ref<CategoryId>('general')
export const settingsFocus = ref<string | null>(null)
export const settingsFocusNonce = ref(0)

export const picksWindow = ref<'photos' | 'settings' | null>(null)

export const libraryOpen = ref(false)
export const libraryRoot = ref<string | undefined>(undefined)
export const libraryStartAdd = ref(false)

export const aiSettingsTask = ref<AiTask | null>(null)
export function openAiSettings(task: AiTask = 'clip') {
  aiSettingsTask.value = task
}

/** 某种搜索用不了时，打开能处理的地方。所有入口都走这里，以后换地方只改这一处 */
export function openSearchSetup(task: AiTask) {
  openAiSettings(task)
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

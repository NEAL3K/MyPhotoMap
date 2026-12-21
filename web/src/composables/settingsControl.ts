/**
 * 全局设置对话框的打开与定位状态，供任意页面跳转到指定分类或字段（例如无密钥提示直达「接口与额度 → Mapbox」）。
 */
import { ref } from 'vue'
import type { CategoryId } from '../components/settings/registry'

export const settingsOpen = ref(false)
export const settingsCategory = ref<CategoryId>('appearance')
export const settingsFocus = ref<string | null>(null)
export const settingsFocusNonce = ref(0)

export function openSettings(category?: CategoryId, focus?: string) {
  if (category) settingsCategory.value = category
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

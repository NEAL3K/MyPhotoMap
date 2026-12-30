/**
 * 全局设置、AI 分析窗口的打开/定位状态，以及去人物、选片夹、重复与相似、图库页的入口，供任意页面跳转到指定分类、字段或「添加图库」向导。
 */
import { ref } from 'vue'
import type { AiTask } from '../utils/aiApi'
import type { CategoryId } from '../components/settings/registry'

export const settingsOpen = ref(false)
export const settingsCategory = ref<CategoryId>('general')
export const settingsFocus = ref<string | null>(null)
export const settingsFocusNonce = ref(0)

export const aiSettingsTask = ref<AiTask | null>(null)
export function openAiSettings(task: AiTask = 'clip') {
  aiSettingsTask.value = task
}

/** 某种搜索用不了时，打开能处理的地方。所有入口都走这里，以后换地方只改这一处 */
export function openSearchSetup(task: AiTask) {
  openAiSettings(task)
}

/**
 * 人物、选片夹、重复与相似、地点、图库是页面。路由在 router.ts 里登记进来，这里不直接引用它，
 * 用到这个文件的组件和测试就不会连带加载所有页面。
 */
let navigate: (to: { path: string; query?: Record<string, string> }) => void = () => {}
export function setNavigator(fn: typeof navigate) {
  navigate = fn
}

/** 去某一页。盖在上面的设置、AI 分析窗口一起关掉，本来就在那一页时也能看见它 */
function goPage(path: string, query?: Record<string, string>) {
  settingsOpen.value = false
  aiSettingsTask.value = null
  navigate({ path, query })
}

export const openPeople = () => goPage('/people')
export const openCompare = () => goPage('/compare')
export const openPicks = (settings = false) => goPage('/picks', settings ? { settings: '1' } : undefined)
export function openLibrary(options?: { root?: string; startAdd?: boolean }) {
  const query: Record<string, string> = {}
  if (options?.root) query.root = options.root
  if (options?.startAdd) query.add = '1'
  goPage('/library', query)
}

/** 看大图时查看某个人：仍是盖在照片上的窗口，关掉回到这张照片 */
export const personWindow = ref<number | null>(null)
/** 看大图时查看这张照片所在的重复与相似分组，也盖在照片上，返回后还是这张照片 */
export const compareWindow = ref<string | null>(null)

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

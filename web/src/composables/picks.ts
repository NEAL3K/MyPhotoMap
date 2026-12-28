import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { mutate } from '../utils/albumsApi'
import { coalesce } from '../utils/photoSync'
import { toDisplayPath } from '../utils/libraryName'
import { useAppEvents } from './appEvents'
import { ui } from './uiText'

export type PickMode = 'raw' | 'jpeg' | 'both'
export type PickProblem = { id: string; name: string; reason: string }
export type PickResult = { added: number; existing: number; problems: PickProblem[] }

// ---- 格式偏好 ----
// 批量加入时选定，大图里直接加入也按它；记在本机，下次沿用
const MODE_KEY = 'pick-mode'
function savedMode(): PickMode {
  try {
    const v = localStorage.getItem(MODE_KEY)
    if (v === 'jpeg' || v === 'both') return v
  } catch { /* 本地存储不可用时忽略 */ }
  return 'raw'
}
export const pickMode = ref<PickMode>(savedMode())
function rememberMode(mode: PickMode) {
  pickMode.value = mode
  try { localStorage.setItem(MODE_KEY, mode) } catch { /* 忽略 */ }
}

// ---- 请求 ----
async function request<T>(method: string, url: string, body: unknown, ms: number, controller = new AbortController()): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new Error('未收到响应，请检查选片夹后重试'))
    }, ms)
  })
  try {
    return await Promise.race([timeout, mutate<T>(method, '/api/picks' + url, body, controller.signal)])
  } catch (e) {
    // 连接断开时浏览器给出的是英文原文
    throw e instanceof TypeError ? new Error('未收到响应，请检查选片夹后重试') : e
  } finally { clearTimeout(timer) }
}

// 服务端一次只处理一批。连着加入几张时排队，不让后一张因为前一张没完而失败
let queue: Promise<unknown> = Promise.resolve()

/** 加入选片夹。照片可以部分成功，没成功的在 problems 里写明原因 */
export function addPicks(photos: { id: string; pickVersion?: string }[], mode = pickMode.value, controller?: AbortController): Promise<PickResult> {
  const body = { mode, photos: photos.map((p) => ({ id: p.id, version: p.pickVersion })) }
  const run = queue.then(async () => {
    const result = await request<PickResult>('POST', '', body, 65000, controller)
    rememberMode(mode)
    const failed = new Set(result.problems.map((p) => p.id))
    // 不等重新核对文件，先把这次加入的标出来
    picked.value = new Set([...picked.value, ...body.photos.map((p) => p.id).filter((id) => !failed.has(id))])
    return result
  })
  queue = run.catch(() => {})
  return run
}

// ---- 已加入的照片、选片夹位置 ----
// 各页面共用。照片以服务端核对过的实际文件为准，文件被删掉或换掉后不再算已加入
export const picked = shallowRef<ReadonlySet<string>>(new Set())
/** 指定的选片夹；null 是每张原图所在文件夹下的 picked，undefined 是还没读到 */
export const pickFolder = ref<string | null>()

export async function savePickFolder(folder: string | null) {
  pickFolder.value = (await request<{ folder: string | null }>('PUT', '/folder', { folder }, 20000)).folder
}

export async function loadPickFolder() {
  pickFolder.value = (await request<{ folder: string | null }>('GET', '/folder', undefined, 10000)).folder
}

/** 选片夹「?」里的说明：去向随设置变化 */
export const pickHelp = () => [
  pickFolder.value ? ui('放入 {0}，按原文件夹的层级分开存放。', toDisplayPath(pickFolder.value))
    : pickFolder.value === null ? ui('放入每张原图所在文件夹下的 picked。') : '',
  ui('用硬链接加入，不多占空间。原图和选片夹里是同一份内容，直接改写任一处，另一处也会改变。'),
].filter(Boolean)

const refreshPicked = coalesce(async () => {
  try {
    picked.value = new Set(await request<string[]>('GET', '', undefined, 65000))
  } catch { picked.value = new Set() }
}, 80)

let users = 0
/** 能加入选片夹的看图窗口调用：页面打开期间，已加入标记跟着文件和设置的变化更新 */
export function usePicked() {
  useAppEvents((e) => {
    if (e.type === 'picks-changed' || e.type === 'reconnected') void loadPickFolder().catch(() => {})
    if (e.type === 'picks-changed' || e.type === 'reconnected' || (e.type === 'photos-changed' && !e.photos)) refreshPicked()
  })
  onMounted(() => {
    if (users++) return
    refreshPicked()
    void loadPickFolder().catch(() => {})
    window.addEventListener('focus', refreshPicked)
  })
  onUnmounted(() => {
    if (!--users) window.removeEventListener('focus', refreshPicked)
  })
}

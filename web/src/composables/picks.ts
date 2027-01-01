import { displayError } from '../locales/errors'
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { mutate } from '../utils/albumsApi'
import { coalesce } from '../utils/photoSync'
import { toDisplayPath } from '../utils/libraryName'
import { subscribeAppEvents } from './appEvents'
import { ui } from './uiText'

export type PickMode = 'raw' | 'jpeg' | 'both'
export type PickProblem = { id: string; name: string; reason: string }
export type PickResult = { added: number; existing: number; problems: PickProblem[] }

// ---- 格式偏好 ----
// 选片夹设置和批量加入共用本机偏好。大图只读取，避免排队中的加入覆盖新设置。
const MODE_KEY = 'pick-mode'
function savedMode(): PickMode {
  try {
    const v = localStorage.getItem(MODE_KEY)
    if (v === 'jpeg' || v === 'both') return v
  } catch { /* 本地存储不可用时忽略 */ }
  return 'raw'
}
export const pickMode = ref<PickMode>(savedMode())
export function rememberMode(mode: PickMode) {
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
    return await Promise.race([timeout, mutate<T>(method, '/api/picks' + url, body, undefined, controller.signal)])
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
    const failed = new Set(result.problems.map((p) => p.id))
    // 不等重新核对文件，先把这次加入的标出来
    justAdded.value = new Set([...justAdded.value, ...body.photos.map((p) => p.id).filter((id) => !failed.has(id))])
    refreshPicked()
    return result
  })
  queue = run.catch(() => {})
  return run
}

// ---- 已加入的照片、选片夹位置 ----
// 各页面共用。照片以服务端核对过的实际文件为准，文件被删掉或换掉后不再算已加入
type PickFiles = { jpg?: string; raw?: string }
export type PickItem = PickFiles & { id: string; key: string }
export function pickFormat(item: PickFiles) {
  return item.jpg ? item.raw ? 'JPG + RAW' : 'JPG' : 'RAW'
}
export const pickName = (item: PickItem) => item.jpg && item.raw ? item.jpg.replace(/\.[^.]+$/, '') : item.jpg || item.raw!
export const pickCaption = (pick: PickItem & { label: string }) => [pickName(pick), pickFormat(pick), pick.label].join(' · ')
export type PickGroup = { folder: string; items: PickItem[] }
type PickDetails = { groups: PickGroup[]; hasRecords: boolean }
export const pickDetails = shallowRef<PickDetails>()
export const pickError = ref('')
const justAdded = shallowRef(new Set<string>())
// 同一张在几个目录分别加入过的格式，供画廊标记和普通大图提示使用。
const pickedFiles = computed(() => {
  const byId = new Map<string, PickFiles>()
  for (const group of pickDetails.value?.groups ?? []) {
    for (const { id, jpg, raw } of group.items) {
      const files = byId.get(id) ?? {}
      if (jpg) files.jpg = jpg
      if (raw) files.raw = raw
      byId.set(id, files)
    }
  }
  return byId
})
export const picked = computed(() => new Set([...justAdded.value, ...pickedFiles.value.keys()]))
export function pickedLabel(id: string) {
  const files = pickedFiles.value.get(id)
  return files ? ui('已加入选片夹') + ' · ' + pickFormat(files) : ui('已加入选片夹')
}

export function revealPick({ id, key }: PickItem) {
  return request('POST', '/reveal', { id, key }, 20000)
}

type FolderInfo = { folder: string | null; example: { source: string; target: string } }
const folderInfo = shallowRef<FolderInfo>()
export const pickFolder = computed(() => folderInfo.value?.folder)
export const pickExample = computed(() => folderInfo.value?.example)
let folderRead = 0
export async function savePickFolder(folder: string | null) {
  const info = await request<FolderInfo>('PUT', '/folder', { folder }, 20000)
  folderRead++
  folderInfo.value = info
}

export async function loadPickFolder() {
  const seq = ++folderRead
  const info = await request<FolderInfo>('GET', '/folder', undefined, 10000)
  if (seq === folderRead) folderInfo.value = info
}

export const linkWarning = () => ui('用硬链接加入，不多占空间。原图和选片夹里是同一份内容，直接改写任一处，另一处也会改变。')
export const pickHelp = () => [
  pickFolder.value ? ui('放入 {0}，按原文件夹的层级分开存放。', toDisplayPath(pickFolder.value))
    : pickFolder.value === null ? ui('放入每张原图所在文件夹下的 MyPhotoMap_picked。') : '',
  ui('选片夹须和原图在同一个磁盘。'),
  linkWarning(),
].filter(Boolean)

// 标记和明细共用一次核实。连续加入时合并通知，写入前发出的请求不能冲掉之后的勾。
let revision = 0
let checking = false
const schedule = coalesce(async () => {
  checking = true
  const seq = revision
  try {
    const details = await request<PickDetails>('GET', '?details=1', undefined, 65000)
    if (revision !== seq) return
    pickDetails.value = details
    pickError.value = ''
  } catch (e) {
    if (revision !== seq) return
    pickDetails.value = undefined
    pickError.value = (e as Error).message
  } finally {
    if (revision === seq) justAdded.value = new Set()
    checking = false
  }
}, 80)

export function refreshPicked() {
  revision++
  schedule()
}

let users = 0
let unsubscribe: (() => void) | undefined
/** 画廊、选片夹和查看器共用订阅。路由交接在同一轮渲染中完成，切页不再扫描一遍。 */
export function usePicked() {
  onMounted(() => {
    users++
    if (unsubscribe) return
    unsubscribe = subscribeAppEvents(e => {
      if (e.type === 'picks-changed' || e.type === 'reconnected' || (e.type === 'photos-changed' && !e.photos)) {
        void loadPickFolder().catch(() => {})
        refreshPicked()
      }
    })
    if (!checking) schedule()
    void loadPickFolder().catch(() => {})
    window.addEventListener('focus', refreshPicked)
  })
  onUnmounted(async () => {
    users--
    await nextTick()
    if (users) return
    window.removeEventListener('focus', refreshPicked)
    unsubscribe?.()
    unsubscribe = undefined
    pickDetails.value = undefined
  })
}

/** 大图和对照只加入当前照片，重复点不会移出。 */
export function useViewerPick(photo: () => { id: string; pickVersion?: string } | null, readOnly: () => boolean, notify: (text: string, error?: boolean) => void) {
  const addingPicks = ref(new Set<string>())
  async function addToPicks() {
    const p = photo()
    if (!p || readOnly() || addingPicks.value.has(p.id)) return
    addingPicks.value.add(p.id)
    try {
      const [bad] = (await addPicks([p])).problems
      if (bad) throw new Error(`${bad.name} · ${displayError(bad.reason)}`)
      notify(ui('已加入选片夹'))
    } catch (e) {
      notify(ui('加入失败：{0}', displayError((e as Error).message)), true)
    } finally {
      addingPicks.value.delete(p.id)
    }
  }
  return { addingPicks, addToPicks }
}

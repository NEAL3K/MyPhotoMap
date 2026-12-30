import { ref } from 'vue'
import type { SearchKind } from './searchBox'

/** 搜索历史有两套：找名字和字的三种共用一套，以文搜图单独一套，以图搜图没有。只存在这个浏览器里 */
type Lists = { text: string[]; clip: string[] }
const KEY = 'search-history'
const KEEP = 20

const setOf = (kind: SearchKind): keyof Lists | null => (kind === 'image' ? null : kind === 'clip' ? 'clip' : 'text')

/** 每次都从本地存储读，几个窗口同时开着时不会互相盖掉。读不出来就当没有历史 */
function read(): Lists {
  let saved: Partial<Record<keyof Lists, unknown>> | null = null
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { /* 当作没有历史 */ }
  const words = (v: unknown) => (Array.isArray(v) ? v.filter((w): w is string => typeof w === 'string' && !!w).slice(0, KEEP) : [])
  return { text: words(saved?.text), clip: words(saved?.clip) }
}
const lists = ref(read())

function change(kind: SearchKind, next: (words: string[]) => string[]) {
  const set = setOf(kind)
  if (!set) return
  const all = read()
  all[set] = next(all[set]).slice(0, KEEP)
  try { localStorage.setItem(KEY, JSON.stringify(all)) } catch { /* 存不进去就没有历史，不影响搜索 */ }
  lists.value = read()
}

/** 这种类型的历史，最近的在前 */
export function historyOf(kind: SearchKind): string[] {
  const set = setOf(kind)
  return set ? lists.value[set] : []
}
export const reloadHistory = () => { lists.value = read() }
/** 真的搜索了才记。搜过的词移到最前面 */
export const remember = (kind: SearchKind, word: string) => { if (word) change(kind, (all) => [word, ...all.filter((w) => w !== word)]) }
export const forget = (kind: SearchKind, word: string) => change(kind, (all) => all.filter((w) => w !== word))
/** 只清这种类型用的那一套 */
export const clearHistory = (kind: SearchKind) => change(kind, () => [])

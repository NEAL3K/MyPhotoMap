import { computed, type Ref } from 'vue'
import { ui } from '../../composables/uiText'

/** 画廊里选中的几张照片一起打星：现在是几星、点哪颗会改几张 */
export function usePickedRating(ids: Ref<string[]>, items: () => { id: string; rating?: number | null }[]) {
  // 打过星的照片一般只占一部分，只记它们
  const rated = computed(() => new Map(items().flatMap((p) => p.rating ? [[p.id, p.rating] as const] : [])))
  /** 选中的照片里每个星级各有几张，第 0 个是没打星的 */
  const counts = computed(() => {
    const n = [0, 0, 0, 0, 0, 0]
    for (const id of ids.value) n[rated.value.get(id) ?? 0]++
    return n
  })
  /** 星级都一样时是那个星级，不一样时是 0 */
  const value = computed(() => {
    const kinds = counts.value.flatMap((n, rating) => n ? [rating] : [])
    return kinds.length === 1 ? kinds[0] : 0
  })
  /** 点第 n 颗要改成几星：都已经是 n 星时清除（0） */
  const target = (n: number) => value.value === n ? 0 : n
  function say(n: number) {
    const to = target(n)
    const total = counts.value.reduce((a, b) => a + b, 0)
    if (!total) return ui('{0} 星', n)
    const change = total - counts.value[to]
    if (!to) return ui('清除 {0} 张的星级', change)
    const lower = counts.value.slice(to + 1).reduce((a, b) => a + b, 0)
    return lower ? ui('{0} 张改成 {1} 星，其中 {2} 张比原来低', change, to, lower) : ui('{0} 张改成 {1} 星', change, to)
  }
  return { value, target, say }
}

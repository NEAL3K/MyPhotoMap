import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { Photo } from '../../../stores/photos'
import type { PhotoFilter } from '../../../utils/suggestionsApi'
import { filterSignature } from '../../../utils/filterSummary'
import { request, problem, type Coverage, type MissingGroup, type MissingPage, type Problem, type Results } from './api'

const batch = 24
type Source = { kind: 'text'; text: string } | { kind: 'photo'; photoId: string; from?: 'grid' | 'results' } | { kind: 'image'; file: File }
  | { kind: 'missing'; group: MissingGroup; page: number }
type Layer = { source: Source; result: Results | MissingPage | null; scope: string; shown: number }
type Context<T> = {
  database: () => string | null
  filter: () => PhotoFilter
  photos: () => Photo[]
  filteredResults: () => Photo[]
  save: () => T
  transition: (state: T, update: () => Promise<void>) => Promise<void>
  restore: (state: T) => Promise<void>
  leave: () => void
  version: () => number
  viewing: () => boolean
}

export function useFindPhotos<T>(gallery: Context<T>) {
  const layer = shallowRef<Layer | null>(null)
  const stack: { layer: Layer | null; state: T; draft: string; error: Problem | null; failedSource?: Source; preview: Coverage | null }[] = []
  const draft = ref('')
  const busy = ref(false)
  const error = ref<Problem | null>(null)
  const preview = shallowRef<Coverage | null>(null)
  const active = computed(() => !!layer.value)
  const signature = computed(() => filterSignature(gallery.filter()))
  const result = computed(() => layer.value?.scope === signature.value ? layer.value.result : null)
  const coverage = computed(() => preview.value ?? result.value)
  const missing = computed(() => layer.value?.source.kind === 'missing' ? layer.value.source.group : null)
  const page = computed(() => result.value && 'page' in result.value ? result.value : null)
  const capped = computed(() => result.value && 'capped' in result.value && result.value.capped)
  const ranked = computed(() => {
    const ids = result.value?.ids
    if (!ids?.length) return []
    const wanted = new Set(ids)
    const byId = new Map<string, Photo>()
    for (const p of gallery.photos()) if (wanted.has(p.id)) byId.set(p.id, p)
    return ids.flatMap(id => byId.get(id) ?? [])
  })
  // 画面结果先筛标签再分批。状态页没有可用的分类，直接翻看本页。
  const results = computed(() => !active.value || missing.value ? ranked.value : gallery.filteredResults())
  const visible = computed(() => missing.value ? results.value : results.value.slice(0, layer.value?.shown))
  const more = computed(() => visible.value.length < results.value.length)
  function showMore() {
    const current = layer.value
    if (current && more.value) layer.value = { ...current, shown: current.shown + batch }
  }
  // 大图仍能连续翻完已取到的排序结果，退出时为正在看的照片展开相应批次。
  function reveal(id: string) {
    const current = layer.value
    if (!current || !more.value) return
    const at = results.value.findIndex(p => p.id === id)
    if (at >= current.shown) layer.value = { ...current, shown: Math.ceil((at + 1) / batch) * batch }
  }
  let search: AbortController | undefined
  let timer: number | undefined
  let restoring = false
  let resetVersion = 0
  let dirty = false
  let failedSource: Source | undefined

  function cancel(keepOffline = false) {
    clearTimeout(timer)
    search?.abort()
    busy.value = false
    preview.value = null
    if (!keepOffline || error.value !== 'offline' || failedSource?.kind !== 'text') {
      error.value = null
      failedSource = undefined
    }
  }

  function reset() {
    resetVersion++
    cancel()
    layer.value = null
    stack.length = 0
    draft.value = ''
    dirty = false
  }

  async function run(source: Source, refresh = false) {
    const database = gallery.database()
    if (!database) return
    const old = layer.value
    const filter = gallery.filter()
    const scope = signature.value
    cancel(refresh)
    const { signal } = search = new AbortController()
    busy.value = true
    dirty = false
    try {
      if (source.kind === 'missing') {
        const read = (group: MissingGroup, page: number) => request<MissingPage>('missing', database, { filter, group, page }, signal)
        let group = source.group
        let data = await read(group, source.page)
        // 识别了更多照片或改变筛选后，原分组可能已经没有照片。切换到仍有照片的分组并同步选中标记。
        if (!signal.aborted && refresh && !data.groups[group]) {
          const next = (Object.keys(data.groups) as MissingGroup[]).find(g => data.groups[g])
          if (next) {
            group = next
            data = await read(group, 1)
          }
        }
        if (!signal.aborted) layer.value = { source: { kind: 'missing', group, page: data.page }, result: data, scope, shown: batch }
        return
      }
      // 刷新和筛选用上次的查询，不因事件、返回或改变筛选重新识别。
      const cached = refresh && old?.result && 'key' in old.result && old.result.key
      let query
      if (cached) query = { kind: 'saved', key: cached }
      else if (source.kind === 'photo') query = { kind: 'photo', photoId: source.photoId }
      else if (refresh) throw error.value ?? 'expired'
      else if (source.kind === 'image') {
        const { key } = await request<{ key: string }>('image', database, source.file, signal)
        query = { kind: 'saved', key }
      } else query = source
      const data = await request<Results>('query', database, { filter, query }, signal)
      if (!signal.aborted) {
        const shown = refresh && old?.scope === scope ? old.shown : batch
        layer.value = { source, result: data, scope, shown }
        if (!refresh && source.kind === 'image') draft.value = ''
      }
    } catch (e) {
      if (signal.aborted) return
      error.value = problem(e)
      failedSource ??= source
      if (refresh && ['expired', 'unavailable', 'model', 'library', 'image'].includes(error.value)) {
        layer.value = { source, result: null, scope, shown: batch }
      }
    } finally {
      if (!signal.aborted) busy.value = false
      if (!signal.aborted && !result.value) {
        try {
          const c = await request<Coverage>('preview', database, { filter }, signal)
          if (!signal.aborted) preview.value = c
        } catch { /* 保留实际查询的错误 */ }
      }
    }
  }

  function start(source: Source) {
    if (restoring) return
    const old = layer.value
    const push = !old || source.kind === 'photo' || (source.kind === 'missing' && !missing.value)
    if (push) {
      stack.push({ layer: old, state: gallery.save(), draft: old ? draft.value : '', error: error.value, failedSource, preview: preview.value })
    }
    gallery.leave()
    if (push || source.kind === 'missing' || missing.value) layer.value = { source, result: null, scope: signature.value, shown: batch }
    void run(source)
    void nextTick(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  }

  async function back() {
    if (restoring) return
    const frame = stack.pop()
    if (!frame) return
    const version = resetVersion
    restoring = true
    try {
      await gallery.transition(frame.state, async () => {
        // 等浏览器抓取旧画面期间可能换库或退出搜索。
        if (version !== resetVersion) return
        cancel()
        layer.value = frame.layer
        draft.value = frame.draft
        error.value = frame.error
        failedSource = frame.failedSource
        preview.value = frame.preview
        await gallery.restore(frame.state)
      })
    } finally { restoring = false }
    if (layer.value && (!error.value || layer.value.result)) changed()
  }

  /** 最早开始查找时的画廊，没有在查找则为空 */
  const origin = () => stack[0]?.state

  function changed() {
    if (!layer.value || restoring) return
    dirty = true
    clearTimeout(timer)
    if (gallery.viewing() || busy.value) return
    timer = window.setTimeout(() => {
      if (!layer.value || gallery.viewing()) return
      const { source, scope } = layer.value
      void run(source.kind === 'missing' && scope !== signature.value ? { ...source, page: 1 } : source, true)
    }, 250)
  }
  watch(signature, () => {
    if (!layer.value || restoring) return
    cancel(true)
    changed()
  })
  watch(gallery.version, changed)
  watch(gallery.viewing, open => { if (!open && dirty) changed() })
  onMounted(() => window.addEventListener('mpm-ai-changed', changed))
  onUnmounted(() => {
    reset()
    window.removeEventListener('mpm-ai-changed', changed)
  })

  return { active, layer, ranked, coverage, busy, error, draft, start, back, reset,
    missing, page, capped, results, visible, more, showMore, reveal, origin,
    inspect: (group: MissingGroup, page = 1) => start({ kind: 'missing', group, page }),
    retry: () => layer.value && run(failedSource ?? layer.value.source) }
}

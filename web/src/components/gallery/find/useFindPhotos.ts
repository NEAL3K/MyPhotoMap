import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { Photo } from '../../../stores/photos'
import type { PhotoFilter } from '../../../utils/suggestionsApi'
import { filterSignature } from '../../../utils/filterSummary'
import { request, problem, type Coverage, type Problem, type Results } from './api'

type Source = { kind: 'text'; text: string } | { kind: 'photo'; photoId: string; temporary?: boolean } | { kind: 'image'; file: File }
type Layer = { source: Source; result: Results | null; scope: string }
type Context<T> = {
  database: () => string | null
  filter: () => PhotoFilter
  photos: () => Photo[]
  save: () => T
  restore: (state: T) => Promise<void>
  leave: () => void
  version: () => number
  viewing: () => boolean
}

export function useFindPhotos<T>(gallery: Context<T>) {
  const layer = shallowRef<Layer | null>(null)
  const stack: { layer: Layer | null; state: T; draft: string }[] = []
  const draft = ref('')
  const busy = ref(false)
  const error = ref<Problem | null>(null)
  const preview = shallowRef<Coverage | null>(null)
  const progress = shallowRef<{ done: number; total: number } | null>(null)
  const confirm = shallowRef<Coverage | null>(null)
  const active = computed(() => !!layer.value)
  const signature = computed(() => filterSignature(gallery.filter()))
  const result = computed(() => layer.value?.scope === signature.value ? layer.value.result : null)
  const coverage = computed(() => preview.value ?? result.value)
  const ranked = computed(() => {
    const ids = result.value?.ids
    if (!ids?.length) return []
    const wanted = new Set(ids)
    const byId = new Map<string, Photo>()
    for (const p of gallery.photos()) if (wanted.has(p.id)) byId.set(p.id, p)
    return ids.flatMap(id => byId.get(id) ?? [])
  })
  let search: AbortController | undefined
  let filling: AbortController | undefined
  let timer: number | undefined
  let restoring = false
  let dirty = false
  let failedSource: Source | undefined

  function cancel(keepOffline = false) {
    clearTimeout(timer)
    search?.abort()
    filling?.abort()
    busy.value = false
    confirm.value = null
    preview.value = null
    progress.value = null
    if (!keepOffline || error.value !== 'offline' || failedSource?.kind !== 'text') {
      error.value = null
      failedSource = undefined
    }
  }

  function reset() {
    cancel()
    layer.value = null
    stack.length = 0
    draft.value = ''
    dirty = false
  }

  async function run(source: Source, refresh = false) {
    const database = gallery.database()
    if (!database || progress.value) return
    const old = layer.value
    const filter = gallery.filter()
    const scope = signature.value
    cancel(refresh)
    const { signal } = search = new AbortController()
    busy.value = true
    dirty = false
    try {
      // 刷新和筛选只读现成向量，不因事件、返回或改变筛选自动推理。
      const cached = refresh && old?.result?.key
      let query
      if (cached) query = { kind: 'saved', key: cached }
      else if (source.kind === 'photo') query = source.temporary && !refresh
        ? { kind: 'temporary', photoId: source.photoId, confirm: true }
        : { kind: 'photo', photoId: source.photoId, saved: refresh }
      else if (refresh) throw error.value ?? 'expired'
      else if (source.kind === 'image') {
        const { key } = await request<{ key: string }>('image', database, source.file, signal)
        query = { kind: 'saved', key }
      } else query = source
      const data = await request<Results>('query', database, { filter, query }, signal)
      if (!signal.aborted) {
        layer.value = { source, result: data, scope }
        if (!refresh && source.kind === 'image') draft.value = ''
      }
    } catch (e) {
      if (signal.aborted) return
      error.value = problem(e)
      failedSource ??= source
      if (refresh && ['expired', 'reference', 'scope', 'unavailable', 'model', 'library', 'image'].includes(error.value)) {
        layer.value = { source, result: null, scope }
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

  function temporary() {
    const source = layer.value?.source
    if (source?.kind === 'photo' && error.value === 'scope' && !busy.value) {
      void run({ ...source, temporary: true })
    }
  }

  function start(source: Source) {
    if (progress.value || restoring) return
    const old = layer.value
    if (!old || source.kind === 'photo') {
      stack.push({ layer: old, state: gallery.save(), draft: old ? draft.value : '' })
    }
    gallery.leave()
    if (!old || source.kind === 'photo') layer.value = { source, result: null, scope: signature.value }
    void run(source)
    void nextTick(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  }

  async function back() {
    if (restoring) return
    const frame = stack.pop()
    if (!frame) return
    cancel()
    restoring = true
    layer.value = frame.layer
    draft.value = frame.draft
    try { await gallery.restore(frame.state) }
    finally { restoring = false }
    if (layer.value) changed()
  }

  function changed() {
    if (!layer.value || restoring || progress.value || confirm.value) return
    dirty = true
    clearTimeout(timer)
    if (gallery.viewing() || busy.value) return
    timer = window.setTimeout(() => {
      if (layer.value && !gallery.viewing()) void run(layer.value.source, true)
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

  async function fill() {
    const c = confirm.value
    const db = gallery.database()
    if (!db || !c?.identity || !c.enabled || !layer.value) return
    const filter = gallery.filter()
    const photos = gallery.photos()
    cancel()
    const mine = filling = new AbortController()
    const total = c.fillable
    let done = 0
    progress.value = { done, total }
    let failure: Problem | null = null
    try {
      for (let i = 0; i < photos.length && done < total;) {
        const ids = photos.slice(i, i + c.pageSize).map(p => p.id)
        const response = await request<{ added: number; failed: number; processed: number }>('fill', db,
          { filter, identity: c.identity, confirm: true, remaining: total - done, ids }, mine.signal)
        if (mine.signal.aborted) break
        if (!(response.processed > 0)) throw 'failed'
        i += response.processed
        done += response.added + response.failed
        progress.value = { done, total }
      }
    } catch (e) {
      if (!mine.signal.aborted) failure = problem(e)
    } finally {
      if (mine === filling && progress.value && layer.value) {
        progress.value = null
        await run(layer.value.source, true)
        if (failure && !mine.signal.aborted) error.value = failure
      }
    }
  }
  return { active, layer, ranked, coverage, busy, error, draft, progress, confirm, start, back, reset, fill, temporary,
    stop: () => filling?.abort(), retry: () => layer.value && run(failedSource ?? layer.value.source) }
}

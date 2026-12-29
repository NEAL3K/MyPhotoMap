import { computed, onScopeDispose, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import { subscribeTrashEvents, useAppEvents } from '../../composables/appEvents'
import { ui, uiLabel } from '../../composables/uiText'
import type { NoticeAction } from '../../composables/useNotice'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { albumPhotoGuard } from '../../utils/albumsApi'
import { changeExclusion, queryScenes, updateScenes, type Correction } from './scenes'

type Notice = (text: string, error?: boolean, action?: NoticeAction) => void
type Question = { title: string; label: string; message?: string; ids: string[]; change?: Correction; photo?: Photo }

export function useScenes(scope: Ref<Photo[]>, readOnly: Ref<boolean>, notify: Notice) {
  const store = usePhotosStore()
  const open = ref(false)
  const state = shallowRef<Awaited<ReturnType<typeof queryScenes>>>()
  const selected = ref('')
  const excluded = ref(false)
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  const saveError = ref('')
  const progress = ref('')
  const asking = shallowRef<Question | null>(null)
  const blocked = computed(() => readOnly.value || busy.value || loading.value || !!error.value)
  const groups = computed(() => state.value?.categories.map(category => {
    const all = state.value!.matches.filter(m => m.category === category.id)
    const removed = all.filter(m => m.excluded)
    return { ...category, removed, kept: all.filter(m => !m.excluded) }
  }) ?? [])
  const current = computed(() => groups.value.find(g => g.id === selected.value))
  const label = computed(() => uiLabel(current.value?.label ?? ''))
  const action = computed(() => excluded.value ? ui('取消排除') : ui('不是{0}', label.value))
  const matches = computed(() => (excluded.value ? current.value?.removed : current.value?.kept) ?? [])
  const ids = computed(() => new Set(matches.value.map(m => m.photoId)))
  const photos = computed(() => selected.value ? scope.value.filter(p => ids.value.has(p.id)) : scope.value)
  const empty = computed(() => {
    const s = state.value
    if (!s || !scope.value.length) return ''
    if (!s.indexed && !s.failed) return ui('请先建立搜图索引')
    if (!s.supported || (s.indexed && !s.available)) return ui('试用仅支持用 CUDA 分析的 EmbeddingGemma 2 FP16 70 搜图结果')
    if (s.failed && !s.indexed) return ui('搜图分析失败 {0} 张', s.failed)
    if (!s.matches.length && !s.pending.length) return ui('没有匹配的照片')
    return ''
  })

  function select(id: string) {
    selected.value = selected.value === id ? '' : id
    excluded.value = false
  }
  function clear() {
    selected.value = ''
    excluded.value = false
    open.value = false
    state.value = undefined
    asking.value = null
    epoch++
  }
  function settings() {
    if (window.dispatchEvent(new CustomEvent('mpm-open-ai-settings', { cancelable: true, detail: { task: 'clip' } }))) {
      notify(ui('当前版本未提供搜图设置'))
    }
  }
  function search() {
    const event = new CustomEvent('mpm-search-description', { cancelable: true, detail: { text: label.value } })
    if (!window.dispatchEvent(event)) clear()
  }
  function askUpdate() {
    const ids = state.value!.pending
    asking.value = { title: ui('为当前范围内的 {0} 张照片分类？', ids.length), label: ui('更新分类'), ids,
      message: ui('仅使用已有的搜图结果。首次分类需连接识别服务。') }
  }
  function askChange(picked: string[]) {
    const category = current.value
    if (!category || blocked.value || !picked.length || !picked.every(id => ids.value.has(id))) return
    const change = { ids: picked, category: category.id, excluded: !excluded.value }
    const title = picked.length === 1 && !excluded.value ? ui('「{0}」匹配详情', label.value)
      : ui(excluded.value ? '取消排除 {0} 张照片的「{1}」标签？' : '从 {0} 张照片中移除「{1}」标签？', picked.length, label.value)
    const item = picked.length === 1 && matches.value.find(m => m.photoId === picked[0])
    const photo = item ? scope.value.find(p => p.id === item.photoId) : undefined
    let message = ''
    if (item && item.score !== null) {
      const mean = item.score
      const rank = matches.value.filter(m => m.score !== null && m.score > mean).length + 1
      message = ui('匹配排名 {0} / {1}，平均余弦相似度 {2}，最低匹配分 {3}。比对描述为{4}。',
        rank, matches.value.filter(m => m.score !== null).length, mean.toFixed(4), category.threshold.toFixed(3),
        category.prompts.join(' · '))
    }
    asking.value = { title, label: action.value, change, ids: picked, message, photo }
  }

  async function correct(change: Correction, undo = false) {
    const guard = albumPhotoGuard(store)
    try {
      await changeExclusion(change, guard.check)
      guard.check()
      if (undo) notify(ui('已撤销'))
      else notify(ui(change.excluded ? '已移除 {0} 张照片的标签' : '已取消排除 {0} 张照片', change.ids.length), false, {
        label: ui('撤销'),
        run: async () => {
          if (readOnly.value || guard.invalid()) return
          try {
            await correct({ ...change, excluded: !change.excluded }, true)
          } catch (e) { notify(ui('撤销失败：{0}', (e as Error).message), true) }
          void load()
        },
      })
    } finally { guard.stop() }
  }
  watch(asking, () => { saveError.value = ''; progress.value = '' })
  async function save() {
    if (!asking.value || blocked.value) return
    const { change, ids } = asking.value
    const guard = albumPhotoGuard(store)
    busy.value = true
    saveError.value = ''
    try {
      if (change) await correct(change)
      else await updateScenes(ids, guard.check, n => { progress.value = ui('分类中 {0} / {1} 张', n, ids.length) })
      asking.value = null
    } catch (e) {
      saveError.value = ui('操作失败：{0}', (e as Error).message)
    } finally {
      guard.stop()
      busy.value = false
      void load()
    }
  }

  let epoch = 0
  let queued = false
  let timer: number | undefined
  async function load() {
    if (!open.value) return
    if (busy.value || loading.value) { queued = true; return }
    queued = false
    const run = ++epoch
    loading.value = true
    error.value = ''
    try {
      const next = await queryScenes(scope.value.map(p => p.id), () => run === epoch)
      if (run !== epoch) return
      state.value = next
      if (excluded.value && !current.value?.removed.length) excluded.value = false
    } catch (e) {
      if (run === epoch) error.value = ui('读取失败：{0}', (e as Error).message)
    } finally {
      loading.value = false
      if (queued) void load()
    }
  }
  function refresh() {
    if (!open.value || timer) return
    timer = window.setTimeout(() => { timer = undefined; void load() }, 350)
  }
  watch(scope, () => { epoch++; void load() })
  watch(() => store.libraryRevision, clear)
  watch(open, value => { if (value) void load() })
  useAppEvents(e => { if (e.type !== 'albums-changed') refresh() })
  const offTrash = subscribeTrashEvents(refresh)
  window.addEventListener('mpm-ai-changed', refresh)
  window.addEventListener('focus', refresh)
  onScopeDispose(() => {
    clear()
    clearTimeout(timer)
    offTrash()
    window.removeEventListener('mpm-ai-changed', refresh)
    window.removeEventListener('focus', refresh)
  })
  return reactive({ open, state, selected, excluded, loading, busy, blocked, error, saveError, progress, asking, groups,
    current, label, action, ids, photos, empty, select, clear, load, askUpdate, askChange, save, settings, search })
}
export type Scenes = ReturnType<typeof useScenes>

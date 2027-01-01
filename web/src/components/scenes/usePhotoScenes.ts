import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { subscribeTrashEvents, useAppEvents } from '../../composables/appEvents'
import type { RecordNotice } from '../gallery/viewerHistory'
import { ui } from '../../composables/uiText'
import type { useNotice } from '../../composables/useNotice'
import { usePhotosStore } from '../../stores/photos'
import { albumPhotoGuard } from '../../utils/albumsApi'
import { changeExclusion, queryScenes, type Correction } from './scenes'

type Tag = { id: string; label: string }

/**
 * 正在看的这一张有哪些场景标签，以及去掉不对的。只查这一张，与画廊当前按不按场景筛选无关。
 * 标签只是附带的信息，读取失败时不显示，不打断看图。
 */
export function usePhotoScenes(source: {
  /** 正在看的照片。信息栏没开时为 null，不查询 */
  photoId: () => string | null
  readOnly: () => boolean
  recordNotice: RecordNotice
  notify: ReturnType<typeof useNotice>['notify']
  /** 去掉或撤销之后调用 */
  changed: () => void
}) {
  const store = usePhotosStore()
  const tags = shallowRef<Tag[]>([])
  const busy = ref(false)
  let seq = 0
  let timer: number | undefined

  async function load() {
    const mine = ++seq
    const id = source.photoId()
    if (!id) return
    try {
      const { categories, matches } = await queryScenes([id], () => mine === seq)
      if (mine !== seq) return
      const kept = new Set(matches.filter((m) => m.photoId === id && !m.excluded).map((m) => m.category))
      tags.value = categories.filter((c) => kept.has(c.id))
    } catch {
      if (mine === seq) tags.value = []
    }
  }
  // 连续翻页时不逐张请求
  function schedule() {
    clearTimeout(timer)
    timer = window.setTimeout(load, 200)
  }
  watch(source.photoId, () => {
    seq++
    tags.value = []
    schedule()
  }, { immediate: true })

  async function write(change: Correction) {
    const guard = albumPhotoGuard(store)
    try {
      await changeExclusion(change, guard.check)
      guard.check()
    } finally {
      guard.stop()
    }
    void load()
    source.changed()
  }

  async function exclude(tag: Tag) {
    const id = source.photoId()
    if (!id || busy.value || source.readOnly()) return
    const change = { ids: [id], category: tag.id, excluded: true }
    const revision = store.libraryRevision
    busy.value = true
    try {
      const saving = write(change)
      const undo = source.recordNotice(saving, async () => {
        await write({ ...change, excluded: false })
        source.notify(ui('已撤销'))
      })
      await saving
      source.notify(ui('已移除 {0} 张照片的标签', 1), false, {
        label: ui('撤销'),
        run: async () => {
          if (source.readOnly() || revision !== store.libraryRevision) return
          try {
            await undo()
          } catch (e) {
            source.notify(ui('撤销失败：{0}', (e as Error).message), true)
          }
        },
      })
    } catch (e) {
      source.notify(ui('操作失败：{0}', (e as Error).message), true)
    } finally {
      busy.value = false
    }
  }

  useAppEvents((e) => { if (e.type !== 'albums-changed') schedule() })
  const offTrash = subscribeTrashEvents(schedule)
  window.addEventListener('mpm-ai-changed', schedule)
  onScopeDispose(() => {
    seq++
    clearTimeout(timer)
    offTrash()
    window.removeEventListener('mpm-ai-changed', schedule)
  })
  return { tags, busy, exclude }
}
export type PhotoScenes = ReturnType<typeof usePhotoScenes>

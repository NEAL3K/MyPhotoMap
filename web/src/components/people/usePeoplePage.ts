import { computed, onMounted, onUnmounted, reactive } from 'vue'
import { useColorMode } from '../../composables/colorMode'
import { usePeople, usePeopleActions } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { useNotice } from '../../composables/useNotice'
import { usePhotosStore } from '../../stores/photos'
import type { FaceItem } from '../../utils/peopleApi'

const UNDO_TIPS: Record<string, () => string> = {
  assign: () => ui('撤销：确认人物'),
  split: () => ui('撤销：另分一组'),
  reject: () => ui('撤销：排除'),
  allow: () => ui('撤销：取消排除'),
  rename: () => ui('撤销：改名'),
  merge: () => ui('撤销：合并人物'),
  unmerge: () => ui('撤销：拆开人物'),
}

/** 人物页和单个人物页共用：状态、提示、撤销、打开大图、Esc 返回 */
export function usePeoplePage(options: { escape: () => void; blocked: () => boolean }) {
  const { status, rev, error } = usePeople()
  const { value: colorMode } = useColorMode()
  const mapTheme = computed<'day' | 'night'>(() => (colorMode.value === 'dark' ? 'night' : 'day'))
  const { notice, notify } = useNotice()
  const { busy, run, undo } = usePeopleActions(notify)
  const undoTip = computed(() => (UNDO_TIPS[status.value?.lastOp?.kind ?? ''] ?? (() => ui('撤销')))())

  // 直接打开这个网址时照片还没读进来
  const photos = usePhotosStore()
  onMounted(() => {
    if (!photos.items.length) void photos.load().catch((e) => notify(ui('读取失败：{0}', (e as Error).message), true))
  })
  const photoById = computed(() => new Map(photos.items.map((p) => [p.id, p])))

  // 打开时记下这一组照片：在大图里更正后，这张不会从眼前消失
  const viewer = reactive({ id: null as string | null, ref: null as string | null, ids: [] as string[] })
  const viewerPhotos = computed(() => viewer.ids.flatMap((id) => photoById.value.get(id) ?? []))
  function openIn(photoId: string, ids: string[], ref: string | null = null) {
    viewer.ids = [...new Set(ids)]
    viewer.ref = ref
    viewer.id = photoId
  }
  const openPhoto = (face: FaceItem, faces: FaceItem[]) => openIn(face.photoId, faces.map((f) => f.photoId), face.ref)

  function onNotice(text: string, failed = false, opId?: number) {
    notify(text, failed, opId === undefined ? undefined : { label: ui('撤销'), run: () => void undo(opId) })
  }

  // 大图、弹窗、设置自己处理 Esc；大图先处理并清空 viewer.id，所以在捕获阶段先记下
  let busyAtEsc = false
  const noteEsc = (e: KeyboardEvent) => {
    if (e.key === 'Escape') busyAtEsc = !!viewer.id || options.blocked() || !!document.querySelector('[role="dialog"], [role="menu"]')
  }
  const onEsc = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !busyAtEsc && !e.defaultPrevented) options.escape()
  }
  onMounted(() => {
    window.addEventListener('keydown', noteEsc, true)
    window.addEventListener('keydown', onEsc)
  })
  onUnmounted(() => {
    window.removeEventListener('keydown', noteEsc, true)
    window.removeEventListener('keydown', onEsc)
  })

  return { mapTheme, status, rev, error, notice, notify, busy, run, undo, undoTip, photoById, viewer, viewerPhotos, openIn, openPhoto, onNotice }
}

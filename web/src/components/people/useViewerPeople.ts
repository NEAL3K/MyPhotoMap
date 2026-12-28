import { computed, ref, watch, type Ref } from 'vue'
import { usePeople, usePeopleActions, usePeopleList } from '../../composables/people'
import { ui } from '../../composables/uiText'
import {
  addPhotoPerson, allowPerson, assignFaces, fetchPeople, fetchPhotoFaces, rejectFaces, settleMark,
  type PhotoFace, type PhotoFaces, type PhotoMark,
} from '../../utils/peopleApi'

type Notify = (text: string, error?: boolean, action?: { label: string; run: () => void }) => void
type Pick = { personId: number } | { name: string }

/** 大图里的人物：标出每张脸的位置，按位置分别确认、更正。只在打开「人物」时读取 */
export function useViewerPeople(photoId: Ref<string | null>, wanted: () => string | null | undefined, notify: Notify) {
  const { status } = usePeople()
  const available = computed(() => !!status.value && (status.value.enabled || status.value.hasFaces || status.value.counts.people > 0))
  const on = ref(false)
  /** 正在看的那张脸 */
  const active = ref<string | null>(null)
  const { busy, run } = usePeopleActions(notify)
  /** 正在给哪张脸选人物；face 为空是给整张照片添加 */
  const picking = ref<{ face: PhotoFace | null } | null>(null)

  // 从人物窗口点某张脸打开的，直接标出那一张
  watch(photoId, (id, old) => {
    active.value = null
    if (id && !old) {
      on.value = !!wanted()
      active.value = wanted() ?? null
    } else if (!id) {
      on.value = false
      picking.value = null
    }
  }, { immediate: true })

  const list = usePeopleList<PhotoFaces & { photoId: string }>(() => {
    const id = photoId.value
    return on.value && id ? fetchPhotoFaces(id).then((r) => ({ ...r, photoId: id })) : null
  }, (next) => {
    // 确认后编号会变（f… 换成 m…）：位置没变，按位置接着选中
    const before = data.value?.faces.find((f) => f.ref === active.value)
    if (before && data.value?.photoId === next.photoId) active.value = next.faces.find((f) => f.box.x === before.box.x && f.box.y === before.box.y)?.ref ?? null
    else if (!next.faces.some((f) => f.ref === active.value)) active.value = null
  })
  // 换张之后、新的读到之前，不显示上一张的
  const data = computed(() => (on.value && list.data.value?.photoId === photoId.value ? list.data.value : null))
  watch([photoId, on], ([id, open], _old, onCleanup) => {
    if (!id || !open) return void list.load()
    // 连续翻页时不逐张请求
    const timer = setTimeout(list.load, 80)
    onCleanup(() => clearTimeout(timer))
  }, { immediate: true })

  // ---- 选人物 ----
  const people = usePeopleList(() => (on.value ? fetchPeople() : null))
  watch(on, () => void people.load(), { immediate: true })
  const pickError = ref('')
  // 不列出：已排除的、这张照片里别的脸已经确认的
  const pickExclude = computed(() => {
    const face = picking.value?.face
    const inPhoto = (data.value?.faces ?? []).filter((f) => f.ref !== face?.ref && f.state === 'confirmed').map((f) => f.personId!)
    const loose = face ? [] : (data.value?.loose ?? []).map((m) => m.personId)
    const own = face?.state === 'confirmed' && face.personId ? [face.personId] : []
    return [...inPhoto, ...loose, ...own, ...(face?.not.map((n) => n.id) ?? [])]
  })
  const nameOf = (to: Pick) => ('name' in to ? to.name : people.data.value?.find((p) => p.id === to.personId)?.name ?? '')

  async function pick(to: Pick) {
    const target = picking.value
    const id = photoId.value
    if (!target || !id || busy.value) return
    pickError.value = ''
    const work = () => (target.face ? assignFaces([target.face.ref], to) : addPhotoPerson(id, to))
    const done = await run(work, ui('已确认「{0}」', nameOf(to)), (text) => { pickError.value = text })
    if (done) picking.value = null
  }
  function openPick(face: PhotoFace | null) {
    pickError.value = ''
    picking.value = { face }
  }

  return {
    available, on, active, data, error: list.error, busy, people: people.data, picking, pickError, pickExclude, pick, openPick,
    confirm: (f: PhotoFace) => run(() => assignFaces([f.ref], { personId: f.personId! }), ui('已确认「{0}」', f.name!)),
    reject: (f: PhotoFace) => run(() => rejectFaces([f.ref]), f.name ? ui('已记住「不是{0}」', f.name) : ui('已移到待核对')),
    split: (f: PhotoFace) => run(() => assignFaces([f.ref], { unnamed: true }), ui('已另分一组')),
    allow: (f: PhotoFace, personId: number) => run(() => allowPerson(f.ref, personId), ui('已取消排除')),
    settle: (m: PhotoMark, keep: boolean) => run(() => settleMark(m.ref, keep), keep ? ui('已保留') : ui('已去掉')),
  }
}

export type ViewerPeople = ReturnType<typeof useViewerPeople>

/** 一张脸显示什么：名字、建议的名字加问号，或所处的状态 */
export const faceLabel = (f: PhotoFace) =>
  f.state === 'confirmed' ? f.name! : f.state === 'suggested' ? ui('{0}？', f.name!) : f.state === 'grouped' ? ui('待确认') : ui('待核对')

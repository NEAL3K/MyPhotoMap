import { computed, ref, watch, type Ref } from 'vue'
import { usePeople, usePeopleActions, usePeopleList, type Notify } from '../../composables/people'
import { ui } from '../../composables/uiText'
import {
  addPhotoPerson, allowPerson, assignFaces, fetchPeople, fetchPhotoFaces, recognizePhoto, rejectFaces, settleMark,
  type PhotoFace, type PhotoFaces, type PhotoMark,
} from '../../utils/peopleApi'

type Pick = { personId: number } | { name: string }

/** 大图里的人物：标出每张脸的位置，按位置分别移动、拆分。只在打开「人物」时读取 */
export function useViewerPeople(photoId: Ref<string | null>, wanted: () => string | null | undefined, notify: Notify) {
  const { status } = usePeople()
  const available = computed(() => !!status.value && (status.value.enabled || status.value.hasFaces || status.value.counts.people + status.value.counts.hidden > 0))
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
    // 整理后编号会变（f… 换成 m…）：位置没变，按位置接着选中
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

  const canRecognize = computed(() => data.value?.canRecognize === true)
  const recognizing = ref(false)
  async function recognize() {
    const id = photoId.value
    if (!id || !canRecognize.value || recognizing.value) return
    recognizing.value = true
    try {
      await recognizePhoto(id)
      if (id === photoId.value) await list.load()
    } catch (e) {
      if (id === photoId.value) notify(ui('识别失败：{0}', (e as Error).message), true)
    } finally {
      recognizing.value = false
    }
  }

  // ---- 选人物 ----
  const people = usePeopleList(() => (on.value ? fetchPeople() : null))
  watch(on, () => void people.load(), { immediate: true })
  const pickError = ref('')
  // 不列出：自己，和这张照片里已经有的人
  const pickExclude = computed(() => [...(data.value?.faces ?? []).flatMap((f) => f.personId ?? []), ...(!picking.value?.face ? (data.value?.loose ?? []).map(m => m.personId) : [])])
  const nameOf = (to: Pick) => ('name' in to ? to.name : people.data.value?.find((p) => p.id === to.personId)?.name ?? ui('未命名'))

  async function pick(to: Pick) {
    const target = picking.value
    const id = photoId.value
    if (!target || !id || busy.value) return
    pickError.value = ''
    const work = () => (target.face ? assignFaces([target.face.ref], to) : addPhotoPerson(id, to))
    const done = await run(work, target.face ? ui('已移到「{0}」', nameOf(to)) : ui('已添加「{0}」', nameOf(to)), (text) => { pickError.value = text })
    if (done) picking.value = null
  }
  function openPick(face: PhotoFace | null) {
    pickError.value = ''
    picking.value = { face }
  }

  return {
    available, on, active, data, canRecognize, recognizing, recognize, error: list.error, busy, people: people.data, picking, pickError, pickExclude, pick, openPick,
    reject: (f: PhotoFace) => run(() => rejectFaces([f.ref]), ui('已移出')),
    split: (f: PhotoFace) => run(() => assignFaces([f.ref], { unnamed: true }), f.personId ? ui('已拆成新人物') : ui('已设为新人物')),
    allow: (f: PhotoFace, personId: number) => run(() => allowPerson(f.ref, personId), ui('已取消排除')),
    settle: (m: PhotoMark, keep: boolean) => run(() => settleMark(m.ref, keep), keep ? ui('已保留') : ui('已去掉')),
  }
}

export type ViewerPeople = ReturnType<typeof useViewerPeople>

/** 一张脸显示什么：名字；没起名的人物写未命名，没归到任何人的写零散 */
export const faceLabel = (f: PhotoFace) => f.name ?? (f.personId ? ui('未命名') : ui('零散'))

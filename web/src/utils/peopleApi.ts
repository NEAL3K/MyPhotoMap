import { ui } from '../composables/uiText'
import { displayError } from '../locales/errors'
import { mutate } from './albumsApi'

/** 人物接口。ref 是一张脸的编号：主人整理过的以 m 开头，自动归入的以 f 开头 */

export type FaceItem = { ref: string; photoId: string }
/** 自动聚好的每一组脸就是一个人物；没起名的 name 为空 */
export type PersonSummary = { id: number; name: string | null; photoCount: number; cover: string | null; hidden: boolean }
export type MergedPerson = Omit<PersonSummary, 'hidden'>
/** faces 按长相排：混进来的另一个人会连在一起 */
export type PersonDetail = PersonSummary & { merged: MergedPerson[]; photoIds: string[]; faces: FaceItem[] }
/** lost：原图变了以后对不上位置的人物名字，没起名的是空字；null 是没归到任何人的脸 */
export type LooseFace = FaceItem & { lost: string | null }

export type PhotoFace = FaceItem & {
  /** 占画面的比例，左上角为原点 */
  box: { x: number; y: number; w: number; h: number }
  personId: number | null
  name: string | null
  not: { id: number; name: string }[]
}
export type PhotoMark = { ref: string; personId: number; name: string | null; lost: boolean }
export type PhotoFaces = { analysed: boolean; canRecognize?: boolean; error?: string | null; faces: PhotoFace[]; loose: PhotoMark[] }

export type PeopleStatus = {
  aiAvailable: boolean
  provider: 'mt' | 'ai'
  mtModel: string | null
  switching: boolean
  ai: { mode: 'off' | 'on-demand' | 'eager'; status: 'running' | 'queued' | 'paused' | 'idle' | 'failed'; error: string | null } | null
  enabled: boolean
  connected: boolean
  model: string
  folders: string[]
  total: number
  analysed: number
  failed: number
  hasFaces: boolean
  counts: { people: number; hidden: number; loose: number }
  /** 操作历史里最新一条的编号，没有是 0 */
  head: number
}

export type Destination = { personId: number } | { name: string } | { unnamed: true }
/** skipped：同一张照片里已经有这个人，没有移过去的脸 */
export type OpResult = { opId: number; personId: number | null; skipped: number }

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/api/people${path}`)
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error ? displayError(body.error) : ui('请求失败（{0}）', res.status))
  }
  return res.json() as Promise<T>
}
const send = <T = OpResult>(method: string, path: string, body: unknown = {}) => mutate<T>(method, `/api/people${path}`, body)

export const cropUrl = (ref: string) => `/api/people/crop/${ref}`

export type FaceServiceInfo = { address: string; hasKey: boolean }
export const fetchService = () => get<FaceServiceInfo>('/service')
export const testService = (address: string, key: string) => send<{ model: string }>('POST', '/service/test', { address, key })
export const saveService = (address: string, key: string) => send<FaceServiceInfo & { model: string }>('PUT', '/service', { address, key })

export const useMtFaces = () => send<PeopleStatus>('POST', '/provider', { provider: 'mt', confirm: true })
export const recognizePhoto = (id: string) => send<PhotoFaces>('POST', `/photos/${encodeURIComponent(id)}/recognize`)

export const fetchStatus = () => get<PeopleStatus>('/status')
export const startPeople = (folders?: string[]) => send<PeopleStatus>('POST', '/start', { folders })
export const pausePeople = () => send<PeopleStatus>('POST', '/pause')
export const analyseAgain = () => send<PeopleStatus>('POST', '/again')
export const clearPeople = (what: 'faces' | 'names') => send<PeopleStatus>('POST', '/clear', { what })

export const fetchPeople = () => get<PersonSummary[]>('/')
export const fetchPerson = (id: number) => get<PersonDetail>(`/${id}`)
export const fetchLoose = (limit: number) => get<{ total: number; items: LooseFace[] }>(`/loose?limit=${limit}`)
export const fetchCandidates = (id: number) => get<FaceItem[]>(`/${id}/candidates`)
/** 最像的人物排在前面 */
export const fetchSimilar = (from: { personId: number } | { refs: string[] }) => send<number[]>('POST', '/similar', from)
/** 这些人物里有两位以上同时出现的照片 */
export const fetchShared = (ids: number[]) => send<string[]>('POST', '/shared', { ids })
export const fetchPhotoFaces = (photoId: string) => get<PhotoFaces>(`/photos/${encodeURIComponent(photoId)}`)

export const assignFaces = (refs: string[], to: Destination) => send('POST', '/assign', { refs, to })
/** personId 指明不是谁；不写就是「不是现在归的这个人」 */
export const rejectFaces = (refs: string[], personId?: number) => send('POST', '/reject', { refs, personId })
export const allowPerson = (ref: string, personId: number) => send('POST', '/allow', { ref, personId })
export const addPhotoPerson = (photoId: string, to: Destination) => send('POST', `/photos/${encodeURIComponent(photoId)}`, { to })
export const settleMark = (ref: string, keep: boolean) => send('POST', '/settle', { ref, keep })
export const renamePerson = (id: number, name: string) => send('PATCH', `/${id}`, { name })
export const mergePeople = (ids: number[], into: number) => send('POST', '/merge', { ids, into })
export const unmergePerson = (id: number) => send('POST', `/${id}/unmerge`)
export const hidePeople = (ids: number[], hidden: boolean) => send('POST', '/hide', { ids, hidden })

/** 当时的名字和代表脸，之后改名、合并都不变。旧记录里推不出来的数量为空 */
type HistoryPerson = { id: number; name: string | null; cover: string | null }
export type HistoryOp = {
  id: number
  kind: string
  at: string
  detail: { from: HistoryPerson[]; to: HistoryPerson | null; made: boolean; names: [string | null, string | null] | null; faces: number | null; photos: number | null } | null
}
/** ops：撤销、重做、撤销合并针对的那几条；acts：反过来，针对这一条的。都是最近的在前 */
export type HistoryItem = HistoryOp & { ops: HistoryOp[]; acts: { id: number; kind: string; at: string; undone: boolean }[]; undone: boolean; back: boolean }
export type History = {
  head: number
  limit: number
  steps: number
  undo: HistoryOp | null
  redo: { id: number; ops: HistoryOp[] } | null
  total: number
  items: HistoryItem[]
}
export type ReturnPreview = { head: number; keep: HistoryOp; ops: HistoryOp[]; people: number | null; photos: number | null }
/** reach：一直列到这一条 */
export const fetchHistory = (limit: number, reach?: number) => get<History>(`/history?limit=${limit}${reach ? `&reach=${reach}` : ''}`)
export const fetchHistoryFaces = (opId: number) => get<FaceItem[]>(`/history/${opId}/faces`)
export const fetchReturn = (opId: number) => get<ReturnPreview>(`/history/${opId}/return`)

/** head 是看到的最新一条记录：期间有变化，后端不执行。返回的 opId 是新加的这条撤销或重做，ops 是它针对的几条 */
export type TravelResult = { opId: number; ops: number[] }
export const undoOp = (opId: number, head: number) => send<TravelResult>('POST', '/undo', { opId, head })
export const redoOp = (opId: number, head: number) => send<TravelResult>('POST', '/redo', { opId, head })
export const returnToOp = (opId: number, head: number) => send<TravelResult>('POST', `/history/${opId}/return`, { head })

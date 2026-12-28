import { ui } from '../composables/uiText'
import { displayError } from '../locales/errors'
import { mutate } from './albumsApi'

/** 人物接口。ref 是一张脸的编号：确认过的以 m 开头，只是识别出来的以 f 开头 */

export type FaceItem = { ref: string; photoId: string }
export type PersonSummary = { id: number; name: string; photoCount: number; cover: string | null }
export type MergedPerson = { id: number; name: string; unsure: number }
export type PersonDetail = PersonSummary & { merged: MergedPerson[]; photoIds: string[]; faces: FaceItem[] }
/** name 为空是还没起名的组 */
export type PendingGroup = { key: string; personId: number | null; name: string | null; faces: FaceItem[] }
/** lost：原图变了以后对不上位置的人物名字；null 是没有归属的脸 */
export type ReviewItem = FaceItem & { lost: string | null }

export type PhotoFace = FaceItem & {
  /** 占画面的比例，左上角为原点 */
  box: { x: number; y: number; w: number; h: number }
  personId: number | null
  name: string | null
  state: 'confirmed' | 'suggested' | 'grouped' | 'none'
  not: { id: number; name: string }[]
}
export type PhotoMark = { ref: string; personId: number; name: string; lost: boolean }
export type PhotoFaces = { analysed: boolean; faces: PhotoFace[]; loose: PhotoMark[] }

export type PeopleStatus = {
  enabled: boolean
  connected: boolean
  model: string
  folders: string[]
  total: number
  analysed: number
  failed: number
  hasFaces: boolean
  counts: { pending: number; review: number; people: number }
  lastOp: { id: number; kind: string } | null
}

export type Destination = { personId: number } | { name: string } | { unnamed: true }
export type OpResult = { opId: number; personId: number | null }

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

export const fetchStatus = () => get<PeopleStatus>('/status')
export const startPeople = (folders?: string[]) => send<PeopleStatus>('POST', '/start', { folders })
export const pausePeople = () => send<PeopleStatus>('POST', '/pause')
export const analyseAgain = () => send<PeopleStatus>('POST', '/again')
export const clearPeople = (what: 'faces' | 'names') => send<PeopleStatus>('POST', '/clear', { what })

export const fetchPeople = () => get<PersonSummary[]>('/')
export const fetchPerson = (id: number) => get<PersonDetail>(`/${id}`)
export const fetchPending = () => get<PendingGroup[]>('/pending')
export const fetchReview = (limit: number) => get<{ total: number; items: ReviewItem[] }>(`/review?limit=${limit}`)
export const fetchCandidates = (id: number) => get<FaceItem[]>(`/${id}/candidates`)
export const fetchPhotoFaces = (photoId: string) => get<PhotoFaces>(`/photos/${encodeURIComponent(photoId)}`)

export const assignFaces = (refs: string[], to: Destination) => send('POST', '/assign', { refs, to })
/** personId 指明不是谁；不写就是「不是现在归的这个人」 */
export const rejectFaces = (refs: string[], personId?: number) => send('POST', '/reject', { refs, personId })
export const allowPerson = (ref: string, personId: number) => send('POST', '/allow', { ref, personId })
export const addPhotoPerson = (photoId: string, to: Destination) => send('POST', `/photos/${encodeURIComponent(photoId)}`, { to })
export const settleMark = (ref: string, keep: boolean) => send('POST', '/settle', { ref, keep })
export const renamePerson = (id: number, name: string) => send('PATCH', `/${id}`, { name })
export const mergePeople = (id: number, into: number) => send('POST', `/${id}/merge`, { into })
export const unmergePerson = (id: number, back: boolean) => send('POST', `/${id}/unmerge`, { back })
export const undoOp = (opId: number) => send('POST', '/undo', { opId })

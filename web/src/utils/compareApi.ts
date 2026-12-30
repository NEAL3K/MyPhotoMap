/** 对照照片的接口 */
import { ui } from '../composables/uiText'
import { displayError } from '../locales/errors'
import type { Photo } from '../stores/photos'
import { formatPhotoFileSize } from './fileSize'
import { mutate } from './albumsApi'
import { folderDisplayName, isWindowsPath, normalizeFolderPath, pathCompareKey } from './folderPath'

export type PairIds = [string, string]
export type CompareKind = 'exact' | 'similar'

export type CompareRun = {
  at: string
  checked: number
  total: number
  analysed: number
  files: Record<string, { digest: string; aliases: string[]; captureDay: string | null }>
  exact: string[][]
  similar: string[][]
  excluded: PairIds[]
  unchecked: { id: string; reason: 'changed' | 'unreadable' }[]
}
export type CompareView = {
  database: string
  mode: 'off' | 'on-demand' | 'eager'
  paused: boolean
  failed: boolean
  ignoredCount: number
  run: CompareRun | null
}
export type IgnoredPair = { a: string; b: string; digestA: string; digestB: string; exact: boolean }

async function read<T>(url: string): Promise<T> {
  const res = await fetch(url)
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(displayError(body?.error ?? '') || ui('读取失败（{0}）', res.status))
  return body as T
}

export const fetchCompare = () => read<CompareView>('/api/compare')
export const fetchIgnored = () => read<{ pairs: IgnoredPair[] }>('/api/compare/ignored').then((r) => r.pairs)
export const ignorePair = (pair: Omit<IgnoredPair, 'exact'> & { database: string }) => mutate('POST', '/api/compare/ignored', pair)
export const restorePair = (database: string, a: string, b: string) => mutate('DELETE', '/api/compare/ignored', { database, a, b })

const folderKey = (p: string) => pathCompareKey(p).replace(/\/?$/, '/')
export const fileNameOf = (photo: Photo) => photo.storageKey?.split('/').pop() || photo.title || ''
/** 照片所在的文件夹：从图库名往下写，如「相机 / 2026 / 05」 */
export function folderLabel(photo: Photo): string {
  const dir = normalizeFolderPath((photo.storageKey ?? '').replace(/\/[^/]*$/, '') || '/')
  const root = normalizeFolderPath(photo.scanRoot ?? '')
  const fits = root && (isWindowsPath(root) ? dir.toLowerCase() === root.toLowerCase() || dir.toLowerCase().startsWith(folderKey(root)) : dir === root || dir.startsWith(folderKey(root)))
  if (!fits) return dir
  return [folderDisplayName(root), ...dir.slice(root.length).split('/').filter(Boolean)].join(' / ')
}
const sizeOf = (photo: Photo) => {
  const w = photo.shotWidth || photo.width
  const h = photo.shotHeight || photo.height
  return w && h ? `${w} × ${h}` : ''
}

/** 同名 JPG + RAW 的 fileSize 只属于 JPG，文件名下和双图说明使用相同标注。 */
export function compareFacts(photo: Photo): string[] {
  const bytes = formatPhotoFileSize(photo.fileSize)
  const label = bytes && photo.fileKind === 'jpg+raw' ? 'JPG ' + bytes : bytes
  return [sizeOf(photo), label.replace(/ /g, '\u00a0')].filter(Boolean)
}
export const compareDetails = (photo: Photo) => compareFacts(photo).join(' · ')

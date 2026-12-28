/** 对照照片的接口，以及从别处发起「从这张照片查找」 */
import type { Router } from 'vue-router'
import type { TaskInfo } from '../composables/tasks'
import { ui } from '../composables/uiText'
import { displayError } from '../locales/errors'
import type { Photo } from '../stores/photos'
import { mutate } from './albumsApi'
import type { LibraryFolderTree } from './suggestionsApi'
import { folderDisplayName, isWindowsPath, normalizeFolderPath, parentFolder, pathCompareKey, samePath } from './folderPath'

export type PairIds = [string, string]
export type CompareKind = 'exact' | 'similar'

export type CompareRun = {
  at: string
  folders: string[]
  anchor: string | null
  files: Record<string, { digest: string; aliases: string[] }>
  exact: { ids: string[]; pairs: PairIds[] }[]
  pairs: PairIds[]
  unchecked: { id: string; reason: 'changed' | 'unreadable' }[]
  seen: { done: number; total: number; skipped: number } | null
  similarFailed: boolean
}
export type CompareView = {
  /** 画面相似能不能用：没有配置、模型文件夹不对、运行组件文件夹不对、可以用 */
  similar: 'off' | 'model' | 'runtime' | 'ready'
  /** 画面相似一次最多核对几张 */
  similarLimit: number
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

export const fetchCompare = (photo: string | null) => read<CompareView>(`/api/compare${photo ? `?photo=${encodeURIComponent(photo)}` : ''}`)
export const fetchIgnored = () => read<{ pairs: IgnoredPair[] }>('/api/compare/ignored').then((r) => r.pairs)
export const fetchFolders = () => read<{ libraries: LibraryFolderTree[] }>('/api/libraries/folders').then((r) => r.libraries)
export const startFind = (folders: string[], anchor: string | null) =>
  mutate<{ task: TaskInfo }>('POST', '/api/compare', { folders, ...(anchor ? { anchor } : {}) }).then((r) => r.task)
export const ignorePair = (pair: Omit<IgnoredPair, 'exact'>) => mutate('POST', '/api/compare/ignored', pair)
export const restorePair = (a: string, b: string) => mutate('DELETE', '/api/compare/ignored', { a, b })

// 刚从别处点了「查找」的那张：进到页面就开始。刷新、后退进来的不自动开始
let asked: string | null = null
export function findFrom(router: Router, id: string) {
  const { path, query } = router.currentRoute.value
  if (path === '/gallery/compare' && query.photo === id) return
  asked = id
  void router.push({ path: '/gallery/compare', query: { photo: id } })
}
export function takeAsked(id: string): boolean {
  const hit = asked === id
  asked = null
  return hit
}

const folderKey = (p: string) => pathCompareKey(p).replace(/\/?$/, '/')
/** 照片在不在这些文件夹里（含子文件夹） */
export function inFolders(photo: Photo, folders: string[]): boolean {
  if (!photo.storageKey) return false
  const file = pathCompareKey(photo.storageKey)
  return folders.some((f) => file.startsWith(folderKey(f)))
}
/** 两次选的是不是同一批文件夹，不管先后 */
export function sameFolders(a: string[], b: string[]): boolean {
  const keys = (list: string[]) => list.map(pathCompareKey).sort().join('\n')
  return keys(a) === keys(b)
}

/** 照片所在的文件夹。直接放在图库根目录的不算：那等于选了整个图库 */
export function ownFolder(photo: Photo): string | null {
  const dir = parentFolder(photo.storageKey ?? '')
  return dir && !samePath(dir, photo.scanRoot) ? dir : null
}

export const fileNameOf = (photo: Photo) => photo.storageKey?.split('/').pop() || photo.title || ''
/** 照片所在的文件夹：从图库名往下写，如「相机 / 2026 / 05」 */
export function folderLabel(photo: Photo): string {
  const dir = normalizeFolderPath((photo.storageKey ?? '').replace(/\/[^/]*$/, '') || '/')
  const root = normalizeFolderPath(photo.scanRoot ?? '')
  const fits = root && (isWindowsPath(root) ? dir.toLowerCase() === root.toLowerCase() || dir.toLowerCase().startsWith(folderKey(root)) : dir === root || dir.startsWith(folderKey(root)))
  if (!fits) return dir
  return [folderDisplayName(root), ...dir.slice(root.length).split('/').filter(Boolean)].join(' / ')
}
export const sizeOf = (photo: Photo) => {
  const w = photo.shotWidth || photo.width
  const h = photo.shotHeight || photo.height
  return w && h ? `${w} × ${h}` : ''
}

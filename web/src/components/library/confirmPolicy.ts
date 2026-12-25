import type { ConfirmId } from '../../composables/confirmSkip'
import { skipReasonOf, type CacheKind } from './libraryCachePlan'
import { keyOf, type LibraryInfo } from './types'

type Target = Pick<LibraryInfo, 'root' | 'online' | 'cacheSkip'>
export type LibraryAction = Extract<ConfirmId,
  'geocode' | 'delete-cache' | 'rebuild-cache' | 'batch-op' | 'batch-del-cache' |
  'clean-other-cache' | 'wire-branch' | 'mode'> | 'batch-kind-delete' | 'batch-kind-rebuild'

export function canSkipGeocode(mode: 'fill' | 'refresh', calls: { calls: number; remaining: number }[]) {
  return mode === 'fill' && calls.every((c) => c.calls <= c.remaining)
}

export function libraryConfirmId(action: LibraryAction, libs: Target[], kinds: CacheKind[] = []): ConfirmId | undefined {
  if (libs.some((l) => l.root !== null && !l.online)) return
  if (kinds.some((kind) => libs.some((l) => {
    const reason = skipReasonOf(kind, l)
    return reason === 'off' || reason === 'disabled'
  }))) return
  if (action === 'batch-kind-delete') return 'batch-del-cache'
  if (action === 'batch-kind-rebuild') return 'batch-op'
  return action
}

type CheckTarget = Target & Pick<LibraryInfo, 'photoCount' | 'previewMode' | 'disabledFeatures'>
export type ConfirmKind = LibraryAction | 'remove' | 'batch-remove'

// 扫描中照片数一直在变，只有移除图库时必须和确认框里列出的张数一致。
export function recheckLibraries<T extends CheckTarget>(kind: ConfirmKind, original: T[], latest: T[], kinds: CacheKind[]) {
  const byRoot = new Map(latest.map((l) => [keyOf(l), l]))
  const targets: T[] = []
  const removing = kind === 'remove' || kind === 'batch-remove'
  const cleaning = kind === 'delete-cache' || kind === 'batch-del-cache' || kind === 'batch-kind-delete'
  let changed = false
  for (const lib of original) {
    const fresh = byRoot.get(keyOf(lib))
    if (!fresh || (removing && fresh.photoCount !== lib.photoCount)) return { action: 'reject' } as const
    targets.push(fresh)
    if (fresh.online !== lib.online ||
        ((kind === 'mode' || kind === 'wire-branch' || kinds.includes('preview')) && fresh.previewMode !== lib.previewMode) ||
        (kind === 'geocode' && fresh.disabledFeatures.geocode !== lib.disabledFeatures.geocode) ||
        kinds.some((k) => skipReasonOf(k, fresh) !== skipReasonOf(k, lib))) changed = true
  }
  if (!changed) return { action: 'execute' } as const
  if (cleaning && !libraryConfirmId(kind, targets, kinds)) return { action: 'reopen', targets } as const
  return { action: 'reject' } as const
}

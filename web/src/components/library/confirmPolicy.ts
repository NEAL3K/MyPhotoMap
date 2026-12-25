import type { ConfirmId } from '../../composables/confirmSkip'
import { skipReasonOf, type CacheKind } from './libraryCachePlan'
import type { LibraryInfo } from './types'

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

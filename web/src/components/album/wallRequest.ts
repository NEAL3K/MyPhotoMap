import type { InjectionKey, ShallowRef } from 'vue'
import type { AlbumSummary, LooseSummary } from '../../utils/albumsApi'

export type WallRequest = Promise<[AlbumSummary[], LooseSummary]>
export const wallRequestKey: InjectionKey<ShallowRef<WallRequest | undefined>> = Symbol('album-wall')

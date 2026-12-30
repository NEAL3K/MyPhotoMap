import { mutate } from '../../utils/albumsApi'

export type SceneMatch = { photoId: string; category: string; score: number | null; excluded: boolean }
type SceneState = {
  categories: { id: string; label: string; threshold: number; prompts: string[] }[]
  supported: boolean
  indexed: number
  failed: number
  available: number
  pending: string[]
  matches: SceneMatch[]
}

// 只查画廊传入的范围，分批避免大图库超过请求体限制。没有照片时不发请求。
export async function queryScenes(ids: string[], valid: () => boolean) {
  const state: SceneState = { categories: [], supported: false, indexed: 0, failed: 0, available: 0, pending: [], matches: [] }
  for (let i = 0; i < ids.length; i += 10000) {
    if (!valid()) break
    const next = await mutate<SceneState>('POST', '/api/scenes/query', { ids: ids.slice(i, i + 10000) })
    state.categories = next.categories
    state.supported = next.supported
    state.available += next.available
    state.failed += next.failed
    state.indexed += next.indexed
    state.pending.push(...next.pending)
    for (const match of next.matches) state.matches.push(match)
  }
  return state
}

export async function updateScenes(ids: string[], check: () => void, progress: (n: number) => void) {
  for (let i = 0; i < ids.length; i += 256) {
    const batch = ids.slice(i, i + 256)
    await mutate('POST', '/api/scenes/update', { ids: batch, confirm: true }, check)
    progress(i + batch.length)
  }
}

export type Correction = { ids: string[]; category: string; excluded: boolean }
export function changeExclusion(change: Correction, check: () => void) {
  return mutate('PUT', '/api/scenes/exclusion', change, check)
}

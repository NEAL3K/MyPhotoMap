import { computed, shallowReactive, watch } from 'vue'
import { trashMark } from '../../utils/trashFiles'
import { useTrashStore } from '../../stores/trash'

type Entry = { id: string }
type Run = { start: number; end: number; cover: number }
export type FilmFrame<T extends Entry> = {
  index: number
  cover: T
  members?: T[]
  current?: T
}

// 每段只渲染相邻的几十格。翻页只改前后两格，列表或分组变化才重新分段。
const BATCH = 48
export function useFilmFrames<T extends Entry>(
  photos: () => T[], index: () => number, runs: () => Run[] = () => [],
) {
  const layout = computed(() => {
    const list = photos()
    const groups = runs()
    const batches: FilmFrame<T>[][] = []
    const byIndex: FilmFrame<T>[] = []
    let group = 0
    let batch: FilmFrame<T>[] = []
    for (let i = 0; i < list.length;) {
      const run = groups[group]?.start === i ? groups[group++] : undefined
      const frame = shallowReactive<FilmFrame<T>>({
        index: i, cover: list[run?.cover ?? i], members: run && list.slice(i, run.end + 1),
      })
      if (batch.length === BATCH) batch = []
      if (!batch.length) batches.push(batch)
      batch.push(frame)
      const end = run?.end ?? i
      while (i <= end) byIndex[i++] = frame
    }
    return { batches, byIndex }
  })
  watch([layout, index], ([{ byIndex }, i], [, previous]) => {
    const before = byIndex[previous]
    const next = byIndex[i]
    if (before && before !== next) before.current = undefined
    if (next) next.current = photos()[i]
  }, { immediate: true })
  return computed(() => layout.value.batches)
}

// 垃圾桶每次同步会换掉整张表。按照片编号增减标记，避免唤醒全部胶片格。
export function useFilmTrash(enabled: () => boolean) {
  const trash = useTrashStore()
  const ids = shallowReactive(new Set<string>())
  watch(() => enabled() ? trash.byId : null, (items, old) => {
    if (old) for (const id of old.keys()) if (!items?.has(id)) ids.delete(id)
    if (items) for (const id of items.keys()) if (!old?.has(id)) ids.add(id)
  }, { immediate: true })
  return ids
}

export function frameInTrash(frame: FilmFrame<Entry>, ids: ReadonlySet<string>) {
  // 当前组用正在看的成员；其余组只在整组都进桶时标记封面。
  if (!frame.current && frame.members) return trashMark(frame.members, ids) === 'all'
  return ids.has((frame.current ?? frame.cover).id)
}

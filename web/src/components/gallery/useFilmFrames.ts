import { shallowReactive, watch } from 'vue'
import { trashMark } from '../../utils/trashFiles'
import { useTrashStore } from '../../stores/trash'

type Entry = { id: string }
export type FilmRun = { start: number; end: number; cover: number }

// 列表变化时建立照片和画格的对应关系。没有连拍时序号相同，不用建表。
export function filmLayout<T extends Entry>(photos: T[], runs: FilmRun[] = []) {
  const frames: (number | FilmRun)[] = []
  const positions: number[] = []
  if (runs.length) {
    let group = 0
    for (let i = 0; i < photos.length;) {
      const run = runs[group]?.start === i ? runs[group++] : undefined
      const position = frames.push(run ?? i) - 1
      const end = run?.end ?? i
      while (i <= end) positions[i++] = position
    }
  }
  const position = (index: number) => positions[index] ?? index
  function frame(i: number, index: number, ids: ReadonlySet<string>) {
    const item = frames[i] ?? i
    const active = position(index) === i
    const run = typeof item === 'number' ? null : item
    const cover = typeof item === 'number' ? item : item.cover
    const photo = photos[active ? index : cover]
    // 当前组按正在看的成员判断，其他组按整组判断。只读取实际要画的格子。
    const trashed = run && !active
      ? trashMark(photos.slice(run.start, run.end + 1), ids) === 'all'
      : ids.has(photo.id)
    return { i, photo, active, trashed, count: run ? run.end - run.start + 1 : 0 }
  }
  return { count: frames.length || photos.length, position, frame }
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

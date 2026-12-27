import { patchPhotos } from './photoSync'

// 限制每批的 URL 长度。按调用方顺序恢复结果，缺少任何一张时不打开残缺的列表。
export async function mapPhotoList<T extends { id: string }>(
  ids: string[], load: (query: string) => Promise<T[]>,
): Promise<T[]> {
  const byId = await photosById(ids, load)
  return ids.map(id => {
    const photo = byId.get(id)
    if (!photo) throw new Error('照片列表不完整')
    return photo
  })
}

async function photosById<T extends { id: string }>(
  ids: string[], load: (query: string) => Promise<T[]>,
): Promise<Map<string, T>> {
  const byId = new Map<string, T>()
  const batches: string[] = []
  let batch = ''
  for (const id of ids) {
    const encoded = encodeURIComponent(id)
    if (batch.length + encoded.length > 3500) { batches.push(batch); batch = '' }
    batch += (batch ? ',' : '') + encoded
  }
  if (batch) batches.push(batch)
  async function worker() {
    while (batches.length) {
      for (const photo of await load(batches.shift()!)) byId.set(photo.id, photo)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, batches.length) }, worker))
  return byId
}

/** 保持打开时的顺序和对象。当前照片消失时让共享查看器按编号关闭，不能用原下标替换。 */
export function remainingPhotos<T extends { id: string }>(opened: T[], locations: { id: string }[]): T[] {
  const present = new Set(locations.map(p => p.id))
  return opened.filter(p => present.has(p.id))
}

/** 按读入顺序保留整组选片。任何一张已移出时都不打开残缺的列表。 */
export function reconcileSelection<T extends { id: string }>(
  loaded: T[], locations: { id: string }[], changes: ({ id: string } & Partial<T>)[],
): T[] {
  const present = remainingPhotos(loaded, locations)
  if (!present.length || present.length !== loaded.length) throw new Error('照片列表已变化')
  const result = present.map(p => ({ ...p }))
  patchPhotos(result, changes)
  return result
}

/** 位置列表只含有 GPS 的照片。仅对消失的编号查图库，保留失去 GPS 但仍在库里的照片。 */
export async function viewerAfterScan<T extends { id: string }>(
  opened: T[], locations: { id: string }[], load: (query: string) => Promise<T[]>,
): Promise<T[]> {
  const ids = new Set(locations.map(p => p.id))
  const missing = opened.filter(p => !ids.has(p.id))
  if (!missing.length) return opened
  const present = await photosById(missing.map(p => p.id), load)
  if (present.size === missing.length) return opened
  return remainingPhotos(opened, [...locations, ...present.values()])
}

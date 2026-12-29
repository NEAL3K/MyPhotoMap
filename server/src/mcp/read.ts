import { createHmac, randomBytes } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { folderCompareKey, parentDirOf } from '../utils/folderPath'
import { getRow, listAlbumPhotos, membershipSql, parseStoredFilter, previewFilter, scopeStats } from '../services/albums'
import { getLibraryFolderTree, type FolderNode } from '../services/folderTree'
import { filterToSql, validateFilter, type PhotoFilter } from '../services/photoFilter'
import { overviewPage, queryPhotos, type BriefPhoto } from '../services/photoQuery'
import { querySuggestions } from '../services/suggestions'
import { SAMPLE, type ToolCall } from './contract'

// 不直接透传数据库行、相册条件、说明、文件名、地址、地名或建议标题。异常长的名称也不截成可误用的筛选值。
export function display(value: string | null) {
  if (!value || value.length > 80 || /[/\\\p{Cc}]|[a-f0-9]{48}|bearer\s|@/iu.test(value)) return null
  return value
}

const key = randomBytes(32)
function reference(kind: string, value: string) {
  return createHmac('sha256', key).update(kind).update(value).digest('hex').slice(0, 32)
}

function photo(p: BriefPhoto) {
  const parent = parentDirOf(p.storageKey)
  return {
    ref: reference('photo', p.id), day: p.localDay, edited: !!p.isFinal,
    folder: parent ? reference('folder', folderCompareKey(parent)) : null,
    country: display(p.country), city: display(p.city), camera: display(p.camera), lens: display(p.lens),
  }
}

function folders() {
  const rows: { ref: string; path: string; depth: number; count: number }[] = []
  function add(path: string, count: number, depth: number, children: FolderNode[]) {
    if (path) rows.push({ ref: reference('folder', folderCompareKey(path)), path, depth, count })
    for (const child of children) add(child.path, child.count, depth + 1, child.children)
  }
  for (const lib of getLibraryFolderTree().libraries) add(lib.root ?? '', lib.count, 0, lib.children)
  return rows
}

export function resolveFilter(input?: PhotoFilter): PhotoFilter {
  if (!input?.folders) return validateFilter(input)
  const known = new Map(folders().map(f => [f.ref, f.path]))
  const paths = input.folders.map(ref => {
    const path = known.get(ref)
    if (!path) throw new ApiError(400, '文件夹编号无效')
    return path
  })
  return validateFilter({ ...input, folders: paths })
}

export function preview(filter: PhotoFilter | null, albumId?: number) {
  const { total, editedCount, dateFrom, dateTo, sample } = previewFilter({ filter, albumId, limit: SAMPLE })
  return { photoCount: total, editedCount, dateFrom, dateTo, sample: sample.map(photo) }
}

function summary(scope: ReturnType<typeof membershipSql>) {
  const { n, edited, dFrom, dTo } = scopeStats(scope)
  return { photoCount: n, editedCount: edited, dateFrom: dFrom, dateTo: dTo }
}

type ReadCall = Exclude<ToolCall, { name: 'album_create' | 'album_update' }>

export function read(call: ReadCall) {
  const { limit = 10, offset = 0 } = 'limit' in call.args || 'offset' in call.args ? call.args : {}
  const page = (total: number, items: unknown[]) => ({
    total, offset, nextOffset: offset + items.length < total ? offset + items.length : null, items,
  })
  const slice = <T>(items: T[]) => items.slice(offset, offset + limit)
  switch (call.name) {
    case 'photo_overview': {
      const { by } = call.args
      const filter = resolveFilter(call.args.filter)
      const { total, rows } = overviewPage(by, filter, limit, offset)
      return { by, ...summary(filterToSql(filter)), ...page(total, rows.map(r => ({ key: display(r.k), count: r.n }))) }
    }
    case 'experiences': {
      const drafts = querySuggestions({}).groups.flatMap(g => g.drafts)
      return page(drafts.length, slice(drafts).map(d => ({
        dateFrom: d.dateFrom, dateTo: d.dateTo, photoCount: d.photoCount, editedCount: d.editedCount,
        cities: d.cities.slice(0, SAMPLE).map(display), sample: d.previewPhotoIds.slice(0, SAMPLE).map(id => reference('photo', id)),
      })))
    }
    case 'folder_list': {
      const rows = folders()
      return page(rows.length, slice(rows).map(({ ref, depth, count }) => ({ ref, depth, count })))
    }
    case 'photo_query': {
      const filter = resolveFilter(call.args.filter)
      const { photos, total } = queryPhotos(filter, { limit, offset, order: call.args.order })
      return { ...summary(filterToSql(filter)), ...page(total, photos.map(photo)) }
    }
    case 'filter_preview':
      return { dryRun: true, ...preview(resolveFilter(call.args.filter)) }
    case 'album_propose':
      return { dryRun: true, name: display(call.args.name), ...preview(resolveFilter(call.args.filter)) }
    case 'album_list': {
      const db = getDB()
      const { total } = db.prepare('SELECT COUNT(*) AS total FROM albums').get() as { total: number }
      const rows = db.prepare('SELECT id, name, filter FROM albums ORDER BY id LIMIT ? OFFSET ?').all(limit, offset) as Pick<ReturnType<typeof getRow>, 'id' | 'name' | 'filter'>[]
      return page(total, rows.map(row => ({
        albumId: row.id, name: display(row.name), ...summary(membershipSql(row.id, parseStoredFilter(row.filter))),
      })))
    }
    case 'album_detail': {
      const { albumId } = call.args
      const row = getRow(albumId)
      const filter = parseStoredFilter(row.filter)
      const { photos, total } = listAlbumPhotos(albumId, { limit, offset })
      return {
        albumId, name: display(row.name), filterFields: Object.keys(filter ?? {}), edited: filter?.edited,
        ...summary(membershipSql(albumId, filter)), ...page(total, photos.map(p => ({ ...photo(p), source: p.source }))),
      }
    }
  }
}

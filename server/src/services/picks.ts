import path from 'node:path'
import { stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { PATHS } from '../config'
import { currentDatabaseId, getDB, getSetting, setSetting } from '../db'
import { ApiError } from '../utils/apiError'
import { isPhotoInFolder, pathCompareKey, resolveCanonicalPath } from '../utils/folderPath'
import { normalizeKey } from '../utils/keys'
import { isAncestorPath } from '../utils/scanRoot'
import { isJpegPath, isRawPath, stemKey } from './raw'
import { pickStamp, safePickPath, usablePickFolder, windowsLinks, type LinkState } from './pickWindows'
import { hasActiveTask } from './tasks'

type Row = {
  id: string; storageKey: string; rawKey: string | null; scanRoot: string | null
  mainStamp: string | null; rawStamp: string | null; fileSize: number; lastModified: string
}
export const pickColumns = 'p.*, s.mainStamp, s.rawStamp FROM photos p LEFT JOIN pick_sources s ON p.id=s.photoId'

// 页面只回传照片 id 和版本。图库、配对或扫描到的文件身份改变，旧选择不能用于新照片。
export function pickVersion(p: Row) {
  return createHash('sha256').update(JSON.stringify([currentDatabaseId(), p.id, p.scanRoot, p.storageKey, p.rawKey,
    p.fileSize, p.lastModified, p.mainStamp, p.rawStamp])).digest('hex')
}

// 选片夹的位置。没有设置时是每张原图所在文件夹下的 picked
const FOLDER_KEY = 'pickFolder'
export const pickFolder = () => getSetting(FOLDER_KEY) || null

/** 改选片夹的位置。只影响以后加入的照片，已有的文件和登记都不动 */
export async function setPickFolder(value: unknown) {
  if (value === null) {
    setSetting(FOLDER_KEY, '')
    return null
  }
  if (typeof value !== 'string' || !/^[a-z]:[\\/]/i.test(value.trim())) throw new ApiError(400, '请选择本机磁盘上的文件夹')
  const folder = resolveCanonicalPath(value)
  const roots = getDB().prepare('SELECT DISTINCT scanRoot FROM photos WHERE scanRoot IS NOT NULL').pluck().all() as string[]
  if (roots.some(root => isAncestorPath(folder, root))) throw new ApiError(400, '不能选择图库文件夹或它的上级文件夹')
  const own = [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]
  if (own.some(dir => isAncestorPath(path.resolve(dir), folder))) throw new ApiError(400, '不能选择软件存放数据的文件夹')
  if (!safePickPath(folder) || !await usablePickFolder(folder).catch(() => false))
    throw new ApiError(400, '无法使用这个文件夹，请选择本机 NTFS 磁盘上的普通文件夹')
  setSetting(FOLDER_KEY, folder)
  return folder
}

// 指定文件夹里保留从盘符往下的完整层级，不同来源的同名文件夹、同名照片不会混在一起。
// keep：去向里前几级文件夹必须已经存在，见 LinkCheck
function placeOf(source: string, folder: string | null) {
  const dir = folder ?? path.posix.dirname(source)
  return {
    target: folder ? `${folder}/${source.slice(3)}` : `${dir}/picked/${path.posix.basename(source)}`,
    keep: dir.split('/').length - 1,
  }
}

type Planned = { id: string; source: string; stamp: string; target: string; keep: number }
type Problem = { id: string; name: string; reason: string }
const nameOf = (file: string) => file.split('/').slice(-2).join('/')
const identity = (stamp: string) => stamp.split(':').slice(0, 2).join(':')

export function planPicks(body: any) {
  const mode = body?.mode
  if (!['raw','jpeg','both'].includes(mode) || !Array.isArray(body.photos) || !body.photos.length ||
      body.photos.length > 10000 || Object.keys(body).some(k => k !== 'mode' && k !== 'photos')) {
    throw new ApiError(400, '请选择 1 至 10000 张照片和文件格式')
  }
  const folder = pickFolder()
  const find = getDB().prepare(`SELECT p.id,p.storageKey,p.rawKey,p.scanRoot,p.fileSize,p.lastModified,
    s.mainStamp,s.rawStamp,EXISTS(SELECT 1 FROM trash WHERE photoId=p.id) AS trashed
    FROM photos p LEFT JOIN pick_sources s ON p.id=s.photoId WHERE p.id=?`)
  const files: Planned[] = [], problems: Problem[] = []
  const seen = new Set<string>()
  for (const item of body.photos) {
    if (!item || typeof item.id !== 'string' || !/^[a-f0-9]{40}$/.test(item.id) ||
        Object.keys(item).some(k => k !== 'id' && k !== 'version') || seen.has(item.id))
      throw new ApiError(400, '选片清单无效')
    const id = item.id
    seen.add(id)
    const p = find.get(id) as (Row & { trashed: number }) | undefined
    if (!p || pickVersion(p) !== item.version) throw new ApiError(409, '图库或照片已变化，请刷新后重新选择')
    const { storageKey: main, rawKey: pair, scanRoot: root } = p
    const fail = (reason: string) => problems.push({ id, name: nameOf(main), reason })
    if (p.trashed) { fail('照片在垃圾桶里'); continue }
    if (!root || !safePickPath(main) || !isPhotoInFolder(main, root) ||
        (pair && (!safePickPath(pair) || !isRawPath(pair) || !isJpegPath(main) || stemKey(main) !== stemKey(pair) ||
          path.posix.dirname(main) !== path.posix.dirname(pair)))) {
      fail('无法确认原片所在的文件夹')
      continue
    }
    if (path.posix.basename(path.posix.dirname(main)).toLowerCase() === 'picked' || (folder && isPhotoInFolder(main, folder))) {
      fail('照片本来就在选片夹里')
      continue
    }
    if (folder && folder[0] !== main[0]) { fail('照片和选片夹不在同一个磁盘'); continue }
    if (!isRawPath(main) && !isJpegPath(main)) { fail('仅支持 RAW 和 JPEG'); continue }
    if (!p.mainStamp || (pair && !p.rawStamp)) { fail('请重新扫描图库，核实原片'); continue }
    // 只在没有配对文件时用现有格式。此后即使打开、创建失败也绝不改选另一份。
    const chosen: Planned[] = []
    if (!pair || mode !== 'raw') chosen.push({ id, source: main, stamp: p.mainStamp, ...placeOf(main, folder) })
    if (pair && mode !== 'jpeg') chosen.push({ id, source: pair, stamp: p.rawStamp!, ...placeOf(pair, folder) })
    if (chosen.some(f => !safePickPath(f.target))) { fail('选片夹里的路径过长'); continue }
    files.push(...chosen)
  }
  return { files, problems }
}

type Registered = { source: string; target: string; identity: string; managed: number }
async function verified<T extends Registered>(rows: T[]) {
  const valid: T[] = []
  await windowsLinks(rows.map(r => ({ source: r.source, target: r.target, stamp: r.identity })), false, (i, state) => {
    if (state === 'same') valid.push(rows[i])
  })
  return valid
}

type PickLink = Registered & { id: string; scanRoot: string | null }
type PickItem = { id: string; key: string; jpg?: string; raw?: string }

// 用照片编号限定候选登记，去向只从库里读。旧位置不受当前设置影响。
function registeredLinks(id?: string) {
  const db = getDB()
  const rows = db.prepare(`SELECT p.id,p.scanRoot,l.* FROM photos p
    JOIN pick_links l ON l.source IN (p.storageKey,p.rawKey)
    ${id ? 'WHERE p.id=?' : ''} ORDER BY l.target`).all(...(id ? [id] : [])) as PickLink[]
  return rows.filter(r => r.scanRoot && safePickPath(r.source) && isPhotoInFolder(r.source, r.scanRoot) &&
    (isJpegPath(r.source) || isRawPath(r.source)) && safePickPath(r.target))
}

function linkKey({ id, source, target, identity }: PickLink) {
  return createHash('sha256').update(JSON.stringify([id, source, target, identity])).digest('hex')
}

/** 一次核对，同时供画廊标记和选片夹使用。每个实际目录内同一张照片只占一格。 */
export async function pickDetails() {
  const hasRecords = !!getDB().prepare('SELECT 1 FROM pick_links LIMIT 1').get()
  const groups = new Map<string, { folder: string; items: Map<string, PickItem> }>()
  for (const row of await verified(hasRecords ? registeredLinks() : [])) {
    const folder = path.posix.dirname(row.target)
    const key = pathCompareKey(folder)
    let group = groups.get(key)
    if (!group) groups.set(key, group = { folder, items: new Map() })
    const item = group.items.get(row.id) ?? { id: row.id, key: linkKey(row) }
    item[isRawPath(row.source) ? 'raw' : 'jpg'] = path.posix.basename(row.target)
    group.items.set(row.id, item)
  }
  return {
    hasRecords,
    groups: Array.from(groups.values(), ({ folder, items }) => ({ folder, items: [...items.values()] })),
  }
}

export async function pickStatus() {
  return [...new Set((await pickDetails()).groups.flatMap(g => g.items.map(item => item.id)))]
}

/** 打开位置前单独核对这条登记（含文件身份），等待期间若换库或登记改变也拒绝。 */
export async function verifiedPickTarget(body: { id?: unknown; key?: unknown }) {
  const { id, key } = body ?? {}
  if (typeof id !== 'string' || !/^[a-f0-9]{40}$/.test(id) || typeof key !== 'string' ||
      !/^[a-f0-9]{64}$/.test(key) || Object.keys(body).length !== 2) throw new ApiError(400, '选片清单无效')
  const find = () => registeredLinks(id).find(r => linkKey(r) === key)
  const row = find()
  if (!row || !(await verified([row])).length || !find()) throw new ApiError(409, '无法核实选片文件')
  return row.target
}

export function pickFolderInfo() {
  const folder = pickFolder()
  const source = `${folder?.[0] ?? 'D'}:/Photos/Trip/001.JPG`
  return { folder, example: { source, target: placeOf(source, folder).target } }
}

// 这些路径里哪些已经是库里的照片（含垃圾桶里的）
function indexedAmong(keys: Set<string>) {
  const found = new Set<string>()
  if (!keys.size) return found
  for (const p of getDB().prepare('SELECT storageKey,rawKey FROM photos').iterate() as Iterable<Row>)
    for (const file of [p.storageKey, p.rawKey]) {
      const key = pathCompareKey(file)
      if (keys.has(key)) found.add(key)
    }
  return found
}

// 只在配对、搬移前排除经复核的自产链接，按登记的去向逐个对，不按文件夹整个跳过：
// 选片夹里用户自己的文件照常入库。源消失、被换或不可读时，目标照常可见，
// 但不把这份已知的链接当作其他照片的搬移候选。先前已入库的记录不隐藏。
export async function pickScanFilter(paths: string[]) {
  const skip = new Set<string>(), noMove = new Set<string>()
  const managed = getDB().prepare('SELECT * FROM pick_links WHERE managed=1').all() as Registered[]
  if (!managed.length) return { skip, noMove }
  const targets = new Set(managed.map(r => pathCompareKey(r.target)))
  const wanted = new Set(managed.map(r => pathCompareKey(r.source)))
  // 原片在库里，或这次一起扫描到（移除图库后重新添加），才能不收录它的链接
  const known = indexedAmong(new Set([...wanted, ...targets]))
  const sources = new Set(known)
  // 用户可能已有 Picked / PICKED。遇到启用了大小写敏感的同名目录时不猜。
  const present = new Map<string, string | null>()
  for (const file of paths) {
    const key = pathCompareKey(file)
    if (wanted.has(key)) sources.add(key)
    if (targets.has(key)) present.set(key, present.has(key) ? null : normalizeKey(file))
  }
  const checks = managed.filter(r => {
    const key = pathCompareKey(r.target)
    const target = present.get(key)
    if (!target || known.has(key) || !sources.has(pathCompareKey(r.source))) return false
    noMove.add(target)
    return true
  })
  try {
    for (const r of await verified(checks)) skip.add(present.get(pathCompareKey(r.target))!)
  } catch { console.warn('[Scan] 未能核实选片链接，保留扫描结果') }
  return { skip, noMove }
}

// 仅供扫描识别整目录移动。只从移动候选中扣除核实过的随行链接，
// 不跳过第二遍入库，也不改变登记。用户预先建好的硬链接（managed=0）不能扣除。
type MoveCheck = { id: string; previous: string; added: [string, string] }
export async function movedPickTargets(candidates: MoveCheck[]) {
  const excluded = new Set<string>()
  if (process.platform !== 'win32' || !candidates.length) return excluded
  const find = getDB().prepare(`SELECT l.identity, s.mainStamp FROM pick_links l
    JOIN photos p ON p.storageKey=l.source JOIN pick_sources s ON s.photoId=p.id
    WHERE p.id=? AND l.source=? AND l.target=? AND l.managed=1`)
  const checks: Registered[] = []
  for (const { id, previous, added } of candidates) {
    const source = added.find(file => added.includes(placeOf(file, null).target))
    if (!source || !safePickPath(source) || !safePickPath(previous) ||
        path.posix.basename(path.posix.dirname(source)).toLowerCase() === 'picked') continue
    const target = placeOf(source, null).target
    if (!safePickPath(target)) continue
    const row = find.get(id, previous, placeOf(previous, null).target) as { identity: string; mainStamp: string } | undefined
    if (!row || identity(row.mainStamp) !== row.identity) continue
    // 扫描时的完整身份也要吻合。还有其他硬链接时，不认定只有这一对。
    const files = await Promise.all(added.map(file => stat(file, { bigint: true }).catch(() => null)))
    if (!files.every(info => info?.nlink === 2n && pickStamp(info) === row.mainStamp)) continue
    checks.push({ source, target, identity: row.identity, managed: 1 })
  }
  try {
    for (const link of await verified(checks)) excluded.add(link.target)
  } catch { console.warn('[Scan] 未能核实随行选片链接，不参与移动配对') }
  return excluded
}

/** 图库换了位置：登记里的路径跟着换，已加入的标记和扫描去重才接得上。选片夹在图库里面时也一起换 */
export function movePickPaths(moved: (file: string) => string | null) {
  const db = getDB()
  const rows = db.prepare('SELECT * FROM pick_links').all() as Registered[]
  const put = db.prepare('UPDATE OR REPLACE pick_links SET source=?,target=? WHERE source=? AND target=?')
  for (const r of rows) {
    const source = moved(r.source), target = moved(r.target)
    if (source || target) put.run(source ?? r.source, target ?? r.target, r.source, r.target)
  }
  const folder = pickFolder()
  const next = folder && moved(folder)
  if (next) setSetting(FOLDER_KEY, next)
}

const reasons: Record<Exclude<LinkState,'new'|'same'>,string> = {
  conflict: '已有同名的文件或文件夹，未覆盖', changed: '原片已变化，请重新扫描',
  unsafe: '无法核实路径、文件权限或磁盘格式', failed: '无法建立硬链接', missing: '找不到选片夹',
}

export async function putPicks(body: unknown, signal?: AbortSignal) {
  if (hasActiveTask(['scan','delete'])) throw new ApiError(409, '扫描或删除结束后才能加入')
  const { files, problems } = planPicks(body)
  const save = getDB().prepare(`INSERT INTO pick_links(source,target,identity,managed) VALUES(?,?,?,?)
    ON CONFLICT(source,target) DO UPDATE SET identity=excluded.identity,
    managed=CASE WHEN identity=excluded.identity THEN MAX(managed,excluded.managed) ELSE excluded.managed END`)
  let added = 0, existing = 0
  try {
    // 已入库（包括垃圾桶）的同名目标即使暂时不可见，也不能借选片重新创建。
    const indexed = indexedAmong(new Set(files.map(f => pathCompareKey(f.target))))
    const checks = files.map(f => ({ ...f, existingOnly: indexed.has(pathCompareKey(f.target)) }))
    await windowsLinks(checks, true, (i, state) => {
      const { id, source, target, stamp } = files[i]
      if (state === 'new' || state === 'same') {
        save.run(source, target, identity(stamp), Number(state === 'new'))
        if (state === 'new') added++
        else existing++
      } else problems.push({ id, name: nameOf(source), reason: reasons[state] })
    }, signal)
  } catch { throw new ApiError(503, '未能核实结果，请检查选片夹后重试') }
  return { added, existing, problems }
}

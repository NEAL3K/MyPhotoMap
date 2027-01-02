import { setImmediate as nextTurn } from 'node:timers/promises'
import path from 'node:path'
import { statSync } from 'node:fs'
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

// 选片夹的位置。没有设置时是每张原图所在文件夹下的 MyPhotoMap_picked
const besideName = 'MyPhotoMap_picked'
const besideNames = new Set([besideName.toLowerCase(), 'picked'])
const FOLDER_KEY = 'pickFolder'
export const pickFolder = () => getSetting(FOLDER_KEY) || null

function checkPickFolder(folder: string) {
  const roots = getDB().prepare('SELECT DISTINCT scanRoot FROM photos WHERE scanRoot IS NOT NULL').pluck().all() as string[]
  if (roots.some(root => isAncestorPath(folder, root))) throw new ApiError(400, '不能选择图库文件夹或它的上级文件夹')
  const own = [PATHS.DATA_DIR, PATHS.THUMBS_BASE_PATH, PATHS.MINI_THUMBS_BASE_PATH, PATHS.PREVIEWS_BASE_PATH, PATHS.SCREEN_PREVIEWS_BASE_PATH]
  if (own.some(dir => isAncestorPath(path.resolve(dir), folder))) throw new ApiError(400, '不能选择软件存放数据的文件夹')
}

/** 换存放位置不搬文件。重选已移动的同一目录时，核实后接回原登记。 */
export async function setPickFolder(value: unknown) {
  // 重选也会改写登记，不能抢在扫描提交已核实的去向之前。
  if (hasActiveTask('scan')) throw new ApiError(409, '图库正在更新，请稍后重试')
  if (value === null) {
    setSetting(FOLDER_KEY, '')
    return null
  }
  if (typeof value !== 'string' || !/^[a-z]:[\\/]/i.test(value.trim())) throw new ApiError(400, '请选择本机磁盘上的文件夹')
  const folder = resolveCanonicalPath(value)
  checkPickFolder(folder)
  if (!safePickPath(folder) || !await usablePickFolder(folder).catch(() => false))
    throw new ApiError(400, '无法使用这个文件夹，请选择本机 NTFS 磁盘上的普通文件夹')
  // 用户明确重选了同一个已移动的根，允许核实旧登记的相对路径，不遍历图库外。
  const plan = await planPickMoves([], undefined, folder)
  getDB().transaction(() => {
    applyPickMoves(plan, new Map())
    setSetting(FOLDER_KEY, folder)
  })()
  return folder
}

// 指定文件夹里保留从盘符往下的完整层级，不同来源的同名文件夹、同名照片不会混在一起。
// keep：去向里前几级文件夹必须已经存在，见 LinkCheck
function placeOf(source: string, folder: string | null) {
  const dir = folder ?? path.posix.dirname(source)
  return {
    target: folder ? `${folder}/${source.slice(3)}` : `${dir}/${besideName}/${path.posix.basename(source)}`,
    keep: dir.split('/').length - 1,
  }
}

type Planned = { existingOnly?: boolean; id: string; source: string; stamp: string; target: string; keep: number }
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
  const previous = getDB().prepare('SELECT * FROM pick_links WHERE source=? AND identity=? ORDER BY target')
  function destination(source: string, stamp: string) {
    const next = placeOf(source, folder)
    // 目录搬过家，指定根下面的镜像仍是原来的层级。只复用已存在的链接，不在旧路径补建。
    for (const row of previous.all(source, identity(stamp)) as Registered[]) {
      if (row.target === next.target || !safePickPath(row.target) || !sameDestination(row, folder)) continue
      const info = fileInfo(row.target)
      if (info && pickStamp(info) === stamp) return { ...next, target: row.target, existingOnly: true }
    }
    return next
  }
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
    if (besideNames.has(path.posix.basename(path.posix.dirname(main)).toLowerCase()) || (folder && isPhotoInFolder(main, folder))) {
      fail('照片本来就在选片夹里')
      continue
    }
    if (folder && folder[0] !== main[0]) { fail('照片和选片夹不在同一个磁盘'); continue }
    if (!isRawPath(main) && !isJpegPath(main)) { fail('仅支持 RAW 和 JPEG'); continue }
    if (!p.mainStamp || (pair && !p.rawStamp)) { fail('请重新扫描图库，核实原片'); continue }
    // 只在没有配对文件时用现有格式。此后即使打开、创建失败也绝不改选另一份。
    const chosen: Planned[] = []
    if (!pair || mode !== 'raw') chosen.push({ id, source: main, stamp: p.mainStamp, ...destination(main, p.mainStamp) })
    if (pair && mode !== 'jpeg') chosen.push({ id, source: pair, stamp: p.rawStamp!, ...destination(pair, p.rawStamp!) })
    if (chosen.some(f => !safePickPath(f.target))) { fail('选片夹里的路径过长'); continue }
    files.push(...chosen)
  }
  return { files, problems }
}

type Registered = {
  source: string; target: string; identity: string; managed: number
  sourceDir?: string | null; targetDir?: string | null; folder?: string | null; folderId?: string | null
}

function fileInfo(file: string) {
  try { return statSync(file, { bigint: true }) } catch { return null }
}

// 同盘改名/移动目录保留目录文件号。创建时间再防一次文件号复用。
function directoryId(dir: string) {
  const st = fileInfo(dir)
  return st?.isDirectory() && st.ino ? [st.dev, st.ino, st.birthtimeNs].join(':') : null
}

function savedFolder(row: Registered) {
  if (row.folder != null) return row.folder
  // 升级前的两种去向只按完整路径结构还原。
  const { source, target } = row
  const parent = path.posix.dirname(target)
  if (besideNames.has(path.posix.basename(parent).toLowerCase()) &&
      path.posix.dirname(parent) === path.posix.dirname(source) &&
      path.posix.basename(source) === path.posix.basename(target)) return ''
  return target.endsWith(source.slice(2)) ? target.slice(0, -source.slice(2).length) : null
}

function sameDestination(row: Registered, folder: string | null) {
  const root = savedFolder(row)
  if (root == null) return false
  if (!folder) return root === ''
  return !!root && pathCompareKey(root) === pathCompareKey(folder) && isPhotoInFolder(row.target, folder)
}
async function verified<T extends Registered>(rows: T[]) {
  const valid: T[] = []
  const seen = new Map<string, string | null>()
  function matches(file: string, expected?: string | null) {
    if (!expected) return true
    const dir = path.posix.dirname(file)
    if (!seen.has(dir)) seen.set(dir, directoryId(dir))
    return seen.get(dir) === expected
  }
  rows = rows.filter(r => matches(r.source, r.sourceDir) && matches(r.target, r.targetDir))
  await windowsLinks(rows.map(r => ({ source: r.source, target: r.target, stamp: r.identity })), false, (i, state) => {
    if (state === 'same') valid.push(rows[i])
  })
  return valid
}

type PickLink = Registered & { id: string; scanRoot: string | null }
type PickItem = { id: string; key: string; jpg?: string; raw?: string }

// 用照片编号限定候选登记，去向只从库里读。旧位置不受当前设置影响。
export function registeredLinks(id?: string) {
  const db = getDB()
  // 单张先按编号找照片。全库从登记出发，SQLite 的多索引 OR 按 rowid 去重。
  // 同一去向沿用照片入库顺序，同一张照片的两个来源按路径排列。
  const sql = id
    ? `SELECT p.id,p.scanRoot,l.* FROM photos p
       JOIN pick_links l ON l.source IN (p.storageKey,p.rawKey)
       WHERE p.id=? ORDER BY l.target,l.source`
    : `SELECT p.id,p.scanRoot,l.* FROM pick_links l
       CROSS JOIN photos p ON p.storageKey=l.source OR p.rawKey=l.source
       ORDER BY l.target,p.rowid,l.source`
  const rows = db.prepare(sql).all(...(id ? [id] : [])) as PickLink[]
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
async function indexedAmong(keys: Set<string>) {
  const found = new Set<string>()
  if (!keys.size) return found
  const read = getDB().prepare('SELECT rowid AS pos,storageKey,rawKey FROM photos WHERE rowid>? ORDER BY rowid LIMIT 512')
  let pos = -Infinity
  while (found.size < keys.size) {
    const rows = read.all(pos) as (Row & { pos: number })[]
    for (const p of rows) {
      for (const file of [p.storageKey, p.rawKey]) {
        const key = pathCompareKey(file)
        if (keys.has(key)) found.add(key)
      }
      pos = p.pos
    }
    if (rows.length < 512) break
    await nextTurn()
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
  // 指定的选片夹可能在扫描目录外，没有目标时无需逐一核对入库路径。
  if (!paths.some(file => targets.has(pathCompareKey(file)))) return { skip, noMove }
  const wanted = new Set(managed.map(r => pathCompareKey(r.source)))
  // 原片在库里，或这次一起扫描到（移除图库后重新添加），才能不收录它的链接
  const known = await indexedAmong(new Set([...wanted, ...targets]))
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

type SourceMove = { old: Registered; photoId: string; raw: boolean; source: string; current: string }
type Move = Registered & SourceMove
type PickMoves = { links: Move[]; waiting: SourceMove[]; sources: Map<string, string | null>; needPeer: Set<string> }

function missing(file: string) {
  try { statSync(file); return false } catch (e: any) { return e.code === 'ENOENT' }
}

// 只在第一遍列出的文件里找移动的目录。重选指定根时只检查登记的相对路径。
// 目录身份区分同一份内容的两个文件名，文件身份再和加入时及上次扫描的记录交叉核对。
export async function planPickMoves(files: string[], root?: string, chosen?: string): Promise<PickMoves> {
  const plan: PickMoves = { links: [], waiting: [], sources: new Map(), needPeer: new Set() }
  if (process.platform !== 'win32') return plan
  const db = getDB()
  const selected = chosen ?? pickFolder()
  const rows = db.prepare(`SELECT l.*, p.id, p.storageKey, p.rawKey, s.mainStamp, s.rawStamp, s.pendingMain, s.pendingRaw
    FROM pick_sources s CROSS JOIN photos p ON s.photoId=p.id
    JOIN pick_links l ON l.source IN (p.storageKey,p.rawKey,s.pendingMain,s.pendingRaw)
    WHERE l.managed=1`).all() as (Registered & Row & { pendingMain: string | null; pendingRaw: string | null })[]
  if (!rows.length) return plan
  const listing = new Map<string, string[]>()
  const names = new Set(rows.map(r => path.posix.basename(r.source)))
  for (const f of files) {
    const name = path.basename(f)
    if (!names.has(name)) continue
    if (!listing.has(name)) listing.set(name, [])
    listing.get(name)!.push(normalizeKey(f))
  }
  const dirs = new Map<string, string | null>()
  function dirId(dir: string) {
    if (!dirs.has(dir)) dirs.set(dir, directoryId(dir))
    return dirs.get(dir)
  }
  function locate(file: string, dir: string | null | undefined) {
    const parent = path.posix.dirname(file)
    if (!dir || dirId(parent) === dir) return file
    if (!root || !isPhotoInFolder(file, root) || !missing(parent)) return null
    const matches = listing.get(path.posix.basename(file))?.filter(f => dirId(path.posix.dirname(f)) === dir)
    return matches?.length === 1 ? matches[0] : null
  }
  const checks: Move[] = []
  const roots = new Map<string, boolean>()
  const collision = db.prepare('SELECT 1 FROM pick_links WHERE source=? AND target=?')
  for (const old of rows) {
    if (!safePickPath(old.source) || !safePickPath(old.target)) continue
    const raw = old.source === old.rawKey || old.source === old.pendingRaw
    const current = raw ? old.rawKey : old.storageKey
    // 等待中的旧路径只能沿用同一照片、同一格式、同一目录的扫描结果。
    if (!current || !safePickPath(current)) continue
    if (current !== old.source && ((root && !isPhotoInFolder(current, root)) || !old.sourceDir ||
        path.posix.basename(current) !== path.posix.basename(old.source))) continue
    const stamp = raw ? old.rawStamp : old.mainStamp
    let folder = savedFolder(old)
    if (folder == null || (chosen && (!folder || !old.folderId || old.folderId !== dirId(chosen)))) continue
    const source = locate(current, old.sourceDir)
    // 先重选再扫描时，设置中已经存有新根。只核实原登记的相对路径，绝不列库外目录。
    const reselected = source && (chosen || source !== old.source) && selected && folder && selected !== folder &&
      old.folderId && safePickPath(selected) &&
      isPhotoInFolder(old.target, folder) && dirId(selected) === old.folderId
    const target = reselected ? selected + old.target.slice(folder.length) : locate(old.target, old.targetDir)
    if (source === old.source && target === old.target && old.sourceDir && old.targetDir) continue
    const sourceGone = !!root && isPhotoInFolder(current, root) && missing(current)
    // 先认原目录，不能让跟着选片目录移动的链接冒充原图。
    if (sourceGone && old.sourceDir) {
      const next = source && fileInfo(source)
      let main = source && next && pickStamp(next) === stamp
        ? path.posix.dirname(source) + '/' + path.posix.basename(old.storageKey) : null
      const prior = plan.sources.get(old.storageKey)
      // 把原片移入别处再删掉旧目录和旁边的选片夹：只剩一个文件名。
      // 还须有另一张原片独立证明同一批移动。仅供普通配对，不接回或隐藏选片。
      if (prior === undefined && !source && !target && !folder && old.targetDir &&
          current === old.source && !old.rawKey && stamp && identity(stamp) === old.identity &&
          missing(path.posix.dirname(current)) && missing(path.posix.dirname(old.target))) {
        const candidates = listing.get(path.posix.basename(current)) ?? []
        const matches = candidates.filter(file => {
          const dir = dirId(path.posix.dirname(file))
          if (!dir || dir === old.targetDir || !safePickPath(file)) return false
          const stat = fileInfo(file)
          return stat?.nlink === 1n && pickStamp(stat) === stamp
        })
        if (matches.length === 1) {
          main = matches[0]
          plan.needPeer.add(old.storageKey)
        }
      }
      plan.sources.set(old.storageKey, prior === undefined || prior === main ? main : null)
    }
    if (!source || !safePickPath(source) || source === target || (source !== current && !sourceGone)) continue
    if (current !== old.source && !missing(path.posix.dirname(old.source))) continue
    const changed = source !== old.source || target !== old.target
    if (!stamp || identity(stamp) !== old.identity) continue
    if (changed && (!old.sourceDir || !old.targetDir)) continue
    const info = fileInfo(source)
    if (!info || pickStamp(info) !== stamp || (changed && info.nlink !== 2n)) continue
    if (raw && changed) {
      const main = fileInfo(path.posix.dirname(source) + '/' + path.posix.basename(old.storageKey))
      if (!main || pickStamp(main) !== old.mainStamp) { plan.sources.set(old.storageKey, null); continue }
    }
    const move = { old, photoId: old.id, raw, source, current }
    if (!target) {
      // 先扫描时，图库外的根已不在原处。只在原图的移动事务里暂存线索，不改选片登记。
      if (root && sourceGone && folder && old.folderId && safePickPath(folder) && !isAncestorPath(root, folder) &&
          isPhotoInFolder(old.target, folder) && missing(folder)) {
        plan.waiting.push(move)
      }
      continue
    }
    if (!safePickPath(target) || (changed && collision.get(source, target))) continue
    if (target !== old.target) {
      if (!missing(path.posix.dirname(old.target)) || dirId(path.posix.dirname(target)) !== old.targetDir) continue
      if (folder) {
        // 指定根和原片共同移动时，根以下镜像仍保留旧层级。
        const suffix = old.target.slice(folder.length)
        if (!isPhotoInFolder(old.target, folder) || !target.endsWith(suffix)) continue
        const next = target.slice(0, -suffix.length)
        if (!old.folderId || dirId(next) !== old.folderId || !missing(folder)) continue
        if (!roots.has(next)) {
          try { checkPickFolder(next); roots.set(next, true) }
          catch { roots.set(next, false) }
        }
        if (!roots.get(next)) continue
        folder = next
      }
    }
    checks.push({ ...move, target, folder, identity: old.identity, managed: 1 })
  }
  const indexed = await indexedAmong(new Set(checks.map(r => pathCompareKey(r.target))))
  try { plan.links = await verified(checks.filter(r => !indexed.has(pathCompareKey(r.target)))) }
  catch { console.warn('[Scan] 未能核实选片位置，保留原登记') }
  return plan
}

// 调用者在照片路径更新的同一事务内执行。未配对的照片不改登记，第二遍仍正常收录。
export function applyPickMoves(plan: PickMoves, moves: Map<string, { main: string; raw?: string }>) {
  const skip = new Set<string>()
  if (!plan.links.length && !plan.waiting.length) return skip
  function paired({ current, source, photoId, raw }: SourceMove) {
    const pair = moves.get(photoId)
    return source === current || (raw ? pair?.raw : pair?.main) === source
  }
  const pending = getDB().prepare(`UPDATE pick_sources SET
    pendingMain=CASE WHEN @raw=0 THEN @previous ELSE pendingMain END,
    pendingRaw=CASE WHEN @raw=1 THEN @previous ELSE pendingRaw END WHERE photoId=@id`)
  for (const move of plan.waiting) {
    if (paired(move)) pending.run({ raw: Number(move.raw), previous: move.old.source, id: move.photoId })
  }
  const update = getDB().prepare(`UPDATE pick_links SET source=?,target=?,sourceDir=?,targetDir=?,folder=?,folderId=?
    WHERE source=? AND target=? AND identity=? AND managed=1`)
  for (const move of plan.links) {
    if (!paired(move)) continue
    const { old, photoId, raw, source, current, target, folder, identity } = move
    const from = directoryId(path.posix.dirname(source)), to = directoryId(path.posix.dirname(target))
    if (!from || !to || (old.sourceDir && old.sourceDir !== from) || (old.targetDir && old.targetDir !== to)) continue
    const result = update.run(source, target, from, to, folder, folder ? directoryId(folder) : null,
      old.source, old.target, identity)
    if (!result.changes) continue
    if (old.source !== current) pending.run({ raw: Number(raw), previous: null, id: photoId })
    if (old.folder && folder && folder !== old.folder && pickFolder() === old.folder)
      setSetting(FOLDER_KEY, folder)
    skip.add(target)
  }
  return skip
}

/** 图库换了位置：登记里的路径跟着换，已加入的标记和扫描去重才接得上。选片夹在图库里面时也一起换 */
export function movePickPaths(moved: (file: string) => string | null) {
  const db = getDB()
  const rows = db.prepare('SELECT * FROM pick_links').all() as Registered[]
  const put = db.prepare('UPDATE OR REPLACE pick_links SET source=?,target=?,folder=? WHERE source=? AND target=?')
  for (const r of rows) {
    const source = moved(r.source), target = moved(r.target)
    const folder = savedFolder(r)
    if (source || target) put.run(source ?? r.source, target ?? r.target, folder ? moved(folder) ?? folder : folder, r.source, r.target)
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
  const folder = pickFolder()
  const save = getDB().prepare(`INSERT INTO pick_links(source,target,identity,managed,sourceDir,targetDir,folder,folderId)
    VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(source,target) DO UPDATE SET identity=excluded.identity,
    sourceDir=excluded.sourceDir,targetDir=excluded.targetDir,folder=excluded.folder,folderId=excluded.folderId,
    managed=CASE WHEN identity=excluded.identity
      AND (sourceDir IS NULL OR sourceDir=excluded.sourceDir) AND (targetDir IS NULL OR targetDir=excluded.targetDir)
      THEN MAX(managed,excluded.managed) ELSE excluded.managed END`)
  let added = 0, existing = 0
  try {
    // 已入库（包括垃圾桶）的同名目标即使暂时不可见，也不能借选片重新创建。
    const indexed = await indexedAmong(new Set(files.map(f => pathCompareKey(f.target))))
    const checks = files.map(f => ({ ...f, existingOnly: f.existingOnly || indexed.has(pathCompareKey(f.target)) }))
    await windowsLinks(checks, true, (i, state) => {
      const { id, source, target, stamp } = files[i]
      if (state === 'new' || state === 'same') {
        save.run(source, target, identity(stamp), Number(state === 'new'),
          directoryId(path.posix.dirname(source)), directoryId(path.posix.dirname(target)),
          folder ?? '', folder ? directoryId(folder) : null)
        if (state === 'new') added++
        else existing++
      } else problems.push({ id, name: nameOf(source), reason: reasons[state] })
    }, signal)
  } catch { throw new ApiError(503, '未能核实结果，请检查选片夹后重试') }
  return { added, existing, problems }
}

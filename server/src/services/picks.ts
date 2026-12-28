import path from 'node:path'
import { createHash } from 'node:crypto'
import { getDB } from '../db'
import { ApiError } from '../utils/apiError'
import { isPhotoInFolder, pathCompareKey } from '../utils/folderPath'
import { normalizeKey } from '../utils/keys'
import { isJpegPath, isRawPath, stemKey } from './raw'
import { safePickPath, windowsLinks, type LinkState } from './pickWindows'
import { hasActiveTask } from './tasks'

type Row = {
  id: string; storageKey: string; rawKey: string | null; scanRoot: string | null
  mainStamp: string | null; rawStamp: string | null; fileSize: number; lastModified: string
}
export const pickColumns = 'p.*, s.mainStamp, s.rawStamp FROM photos p LEFT JOIN pick_sources s ON p.id=s.photoId'

// 页面只回传照片 id 和版本。图库、配对或扫描到的文件身份改变，旧选择不能用于新照片。
export function pickVersion(p: Row) {
  return createHash('sha256').update(JSON.stringify([p.id, p.scanRoot, p.storageKey, p.rawKey,
    p.fileSize, p.lastModified, p.mainStamp, p.rawStamp])).digest('hex')
}

type Planned = { id: string; source: string; stamp: string; kind: 'RAW' | 'JPEG'; fallback: boolean }
type Problem = { id: string; name: string; reason: string }
const targetOf = (file: string) => path.posix.join(path.posix.dirname(file), 'picked', path.posix.basename(file))
const nameOf = (file: string) => file.split('/').slice(-2).join('/')
const identity = (stamp: string) => stamp.split(':').slice(0, 2).join(':')

function plan(body: any) {
  const mode = body?.mode
  if (!['raw','jpeg','both'].includes(mode) || !Array.isArray(body.photos) || !body.photos.length ||
      body.photos.length > 10000 || Object.keys(body).some(k => k !== 'mode' && k !== 'photos')) {
    throw new ApiError(400, '请选择 1 至 10000 张照片和文件格式')
  }
  const find = getDB().prepare(`SELECT p.id,p.storageKey,p.rawKey,p.scanRoot,p.fileSize,p.lastModified,
    s.mainStamp,s.rawStamp FROM photos p LEFT JOIN pick_sources s ON p.id=s.photoId
    WHERE p.id=? AND NOT EXISTS(SELECT 1 FROM trash WHERE photoId=p.id)`)
  const files: Planned[] = [], problems: Problem[] = []
  const seen = new Set<string>()
  for (const item of body.photos) {
    if (!item || typeof item.id !== 'string' || !/^[a-f0-9]{40}$/.test(item.id) ||
        Object.keys(item).some(k => k !== 'id' && k !== 'version') || seen.has(item.id))
      throw new ApiError(400, '选片清单无效')
    const id = item.id
    seen.add(id)
    const p = find.get(id) as Row | undefined
    if (!p || pickVersion(p) !== item.version) throw new ApiError(409, '图库或照片已变化，请刷新后重新选择')
    const { storageKey: main, rawKey: pair, scanRoot: root } = p
    const fail = (reason: string) => problems.push({ id, name: nameOf(main), reason })
    if (!root || !safePickPath(main) || !isPhotoInFolder(main, root) ||
        (pair && (!safePickPath(pair) || !isRawPath(pair) || !isJpegPath(main) || stemKey(main) !== stemKey(pair) ||
          path.posix.dirname(main) !== path.posix.dirname(pair)))) {
      fail('无法确认原片目录，或已在 picked 内')
      continue
    }
    if (!isRawPath(main) && !isJpegPath(main)) { fail('仅支持 RAW 和 JPEG'); continue }
    if (!p.mainStamp || (pair && !p.rawStamp)) { fail('请重新扫描图库，核实原片'); continue }
    // 只在没有配对文件时用现有格式。此后即使打开、创建失败也绝不改选另一份。
    const raw = isRawPath(main)
    if (!pair || mode !== 'raw') files.push({ id, source: main, stamp: p.mainStamp, kind: raw ? 'RAW' : 'JPEG',
      fallback: !pair && (raw ? mode === 'jpeg' : mode === 'raw') })
    if (pair && mode !== 'jpeg') files.push({ id, source: pair, stamp: p.rawStamp!, kind: 'RAW', fallback: false })
  }
  return { files, problems }
}

export function previewPicks(body: unknown) {
  const { files, problems } = plan(body)
  return { files: files.map(({ id, source, kind, fallback }) => ({ id, name: nameOf(source), kind, fallback })), problems }
}

type Registered = { id: string; source: string; identity: string; managed: number }
function registered() {
  if (!getDB().prepare('SELECT 1 FROM pick_links LIMIT 1').get()) return []
  return (getDB().prepare(`SELECT p.id,p.scanRoot,l.* FROM photos p JOIN pick_links l
    ON l.source IN (p.storageKey,p.rawKey)`).all() as (Registered & { scanRoot: string })[])
    .filter(r => r.scanRoot && safePickPath(r.source) && isPhotoInFolder(r.source, r.scanRoot))
}
async function verified(rows: Registered[]) {
  const valid: Registered[] = []
  await windowsLinks(rows.map(r => ({ source: r.source, stamp: r.identity })), false, (i, state) => {
    if (state === 'same') valid.push(rows[i])
  })
  return valid
}

export async function pickStatus() {
  return (await verified(registered())).map(r => ({ id: r.id, kind: isRawPath(r.source) ? 'RAW' : 'JPEG' }))
}

function indexedTargets() {
  const result = new Set<string>()
  for (const p of getDB().prepare(`SELECT storageKey,rawKey FROM photos
    WHERE storageKey LIKE '%/picked/%' OR rawKey LIKE '%/picked/%'`).all() as Row[]) {
    result.add(pathCompareKey(p.storageKey))
    if (p.rawKey) result.add(pathCompareKey(p.rawKey))
  }
  return result
}

// 只在配对、搬移前排除经复核的自产链接。源消失、被换或不可读时，目标照常可见，
// 但不把这份已知的链接当作其他照片的搬移候选。先前已入库的记录不隐藏。
export async function pickScanFilter(paths: string[]) {
  const managed = registered().filter(r => r.managed)
  const skip = new Set<string>(), noMove = new Set<string>()
  if (!managed.length) return { skip, noMove }
  // 用户可能已有 Picked / PICKED。遇到启用了大小写敏感的同名目录时不猜。
  const present = new Map<string, string | null>()
  for (const file of paths) {
    if (path.basename(path.dirname(file)).toLowerCase() !== 'picked') continue
    const key = pathCompareKey(file)
    present.set(key, present.has(key) ? null : normalizeKey(file))
  }
  const indexed = indexedTargets()
  const checks = managed.filter(r => {
    const key = pathCompareKey(targetOf(r.source))
    const target = present.get(key)
    if (!target || indexed.has(key)) return false
    noMove.add(target)
    return true
  })
  try {
    for (const r of await verified(checks)) skip.add(present.get(pathCompareKey(targetOf(r.source)))!)
  } catch { console.warn('[Scan] 未能核实选片链接，保留扫描结果') }
  return { skip, noMove }
}

const reasons: Record<Exclude<LinkState,'new'|'same'>,string> = {
  conflict: '已有另一份同名文件，未覆盖', changed: '原片已变化，请重新扫描',
  unsafe: '无法核实路径、文件权限或磁盘格式', failed: '无法建立硬链接',
}

export async function putPicks(body: unknown, signal?: AbortSignal) {
  if (hasActiveTask(['scan','delete'])) throw new ApiError(409, '扫描或删除结束后才能放入')
  const { files, problems } = plan(body)
  const save = getDB().prepare(`INSERT INTO pick_links(source,identity,managed) VALUES(?,?,?)
    ON CONFLICT(source) DO UPDATE SET identity=excluded.identity,
    managed=CASE WHEN identity=excluded.identity THEN MAX(managed,excluded.managed) ELSE excluded.managed END`)
  let added = 0, existing = 0
  try {
    // 已入库（包括垃圾桶）的同名目标即使暂时不可见，也不能借选片重新创建。
    const indexed = indexedTargets()
    const checks = files.map(f => ({ ...f, existingOnly: indexed.has(pathCompareKey(targetOf(f.source))) }))
    await windowsLinks(checks, true, (i, state) => {
      const { id, source, stamp } = files[i]
      if (state === 'new' || state === 'same') {
        save.run(source, identity(stamp), Number(state === 'new'))
        if (state === 'new') added++
        else existing++
      } else problems.push({ id, name: nameOf(source), reason: reasons[state] })
    }, signal)
  } catch { throw new ApiError(503, '未能核实放入结果，请检查 picked 后重试') }
  return { added, existing, problems }
}

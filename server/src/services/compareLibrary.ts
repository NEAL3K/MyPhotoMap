/** 扫描和画面分析结束后更新。窗口只读已发布快照，不发起推理或扫描。 */
import { getDB } from '../db'
import { modelKey } from './ai/client'
import { DAY_SQL } from './photoFilter'
import { findIdentical, digestOf, readState, type FileState, type Unchecked } from './fileContent'
import { pictureSource, pictureRows, updatePictures, type Graph } from './comparePictures'
import { cancelTask, enqueueTask, findActiveTask, hasActiveTask, onTaskChange, type TaskContext } from './tasks'
import { broadcastEvent, onAppEvent } from './websocket'

type Row = { id: string; path: string; version: string }
type ScanRow = Row & { recordedSize: number | null }
type Checked = Row & FileState
type Member = { digest: string; aliases: string[]; version: string; captureDay?: string | null }
/** physical 是最后一次读到的文件编号，同一个文件的几条路径靠它合成一份 */
type Skipped = Unchecked & { physical: string }
type State = { checked: Checked[]; exact: string[][]; unchecked?: Skipped[]; graph?: Graph }
export type Snapshot = {
  at: string
  files: Record<string, Member>
  exact: string[][]
  similar: string[][]
  unchecked: Unchecked[]
  model?: string
  total: number
  checked: number
  analysed: number
}

const versionSql = 'json_array(p.storageKey,p.fileSize,p.lastModified) AS version'
const rowsFrom = `FROM photos p WHERE p.storageKey IS NOT NULL AND NOT EXISTS (SELECT 1 FROM trash t WHERE t.photoId=p.id)`
const rowsSql = `SELECT p.id, p.storageKey AS path, p.fileSize AS recordedSize, ${versionSql} ${rowsFrom}`

function load<T>(key: string): T | undefined {
  const json = getDB().prepare('SELECT data FROM compare_runs WHERE mode=?').pluck().get(key) as string | undefined
  return json ? JSON.parse(json) : undefined
}

function save(key: string, data: unknown) {
  getDB().prepare('INSERT OR REPLACE INTO compare_runs(mode,data) VALUES (?,?)').run(key, JSON.stringify(data))
}

export function librarySnapshot() {
  const saved = load<Snapshot>('library-v1')
  if (!saved) return
  // 即使任务尚在排队，已移出、换内容或进垃圾桶的记录也不能用于操作。
  // 拍摄日只用于展示，读当前记录，不写入分组缓存。修改时间和待补读的旧时间均不作为拍摄日。
  const valid = getDB().prepare(`SELECT ${versionSql},
    CASE WHEN p.timeFromFile IS NOT 1 AND p.timePending IS NOT 1 THEN ${DAY_SQL()} END AS captureDay
    ${rowsFrom} AND p.id=?`)
  for (const [id, f] of Object.entries(saved.files)) {
    const row = valid.get(id) as Pick<Member, 'version' | 'captureDay'> | undefined
    if (row?.version !== f.version) delete saved.files[id]
    else f.captureDay = row.captureDay
  }
  if (saved.model !== pictureSource()?.key) {
    saved.similar = []
    saved.analysed = 0
  }
  return saved
}

const fileKey = (f: Checked) => f.physical ?? f.path

async function checkFiles(rows: ScanRow[], cache: State, ctx: TaskContext) {
  const checked: Checked[] = []
  const unchecked: Skipped[] = []
  const old = new Map(cache.checked.map(r => [r.id, r]))
  const known = new Map([...cache.checked.map(r => [r.id, fileKey(r)] as const), ...(cache.unchecked ?? []).map(r => [r.id, r.physical] as const)])
  const dirty = new Set<number>()
  // 先按库中精确字节数计数。外部改写、离线和硬链接仍须核实，不能凭旧大小永久排除。
  const counts = new Map<number, number>()
  const adjust = (size: number | null, delta: number) => {
    if (size) counts.set(size, (counts.get(size) ?? 0) + delta)
  }
  for (const row of rows) adjust(row.recordedSize, 1)
  ctx.report(0, rows.length, 'files')
  for (const { recordedSize, ...row } of rows) {
    ctx.signal.throwIfAborted()
    const prev = old.get(row.id)
    try {
      const state = await readState(row.path)
      if (state.size !== recordedSize) {
        adjust(recordedSize, -1)
        adjust(state.size, 1)
      }
      checked.push({ ...row, ...state })
      if (prev?.stamp === state.stamp && prev.version === row.version) old.delete(row.id)
      else dirty.add(state.size)
    } catch {
      adjust(recordedSize, -1)
      unchecked.push({ id: row.id, reason: 'unreadable', physical: known.get(row.id) ?? row.path })
    }
    ctx.report(checked.length + unchecked.length, rows.length, 'files')
  }
  for (const f of old.values()) dirty.add(f.size)
  const sizes = new Map(checked.map(f => [f.id, f.size]))
  const keep = cache.exact.filter(g => g.every(id => sizes.has(id) && !dirty.has(sizes.get(id)!)))
  const candidates = checked.filter(r => dirty.has(r.size) && (counts.get(r.size) ?? 0) > 1)
  const changed = await findIdentical(candidates, {
    signal: ctx.signal, stateOf: r => r,
    progress: (done, total) => ctx.report(done, total, 'duplicates'),
  })
  const keys = new Map(checked.map(f => [f.id, fileKey(f)]))
  unchecked.push(...changed.unchecked.map(f => ({ ...f, physical: keys.get(f.id)! })))
  const failed = new Set(unchecked.map(r => r.id))
  return {
    checked: checked.filter(r => !failed.has(r.id)),
    exact: [...keep, ...changed.groups.map(g => g.map(f => f.id))],
    unchecked,
  }
}

/** onFiles：文件的变化已经存下。返回画面分组有没有一起更新，算到一半换了模型时没有 */
async function rebuild(ctx: TaskContext, scan: boolean, onFiles: () => void): Promise<boolean> {
  const db = getDB()
  const cache: State = load<State>('library-index-v1') ?? { checked: [], exact: [] }
  const last = load<Snapshot>('library-v1')
  const full = scan || !last
  const state = full ? await checkFiles(db.prepare(rowsSql + ' ORDER BY p.id').all() as ScanRow[], cache, ctx) : cache
  const { checked } = state
  let { exact } = state
  const present = db.prepare(`SELECT 1 ${rowsFrom} AND p.id=?`)
  const unchecked = (state.unchecked ?? []).filter(f => present.get(f.id))
  ctx.signal.throwIfAborted()
  const physical = new Map<string, string>()
  const canonical = new Map<string, string>()
  const aliases = new Map<string, string[]>()
  const byId = new Map(checked.map(r => [r.id, r]))
  for (const f of checked) {
    const key = fileKey(f)
    const id = physical.get(key) ?? f.id
    physical.set(key, id)
    canonical.set(f.id, id)
    if (id === f.id) aliases.set(id, [])
    else aliases.get(id)!.push(f.id)
  }
  const files: Snapshot['files'] = Object.create(null)
  const stamps = new Map(cache.checked.map(r => [r.id, r.stamp]))
  // 核对后又变了的文件从已核对里去掉，连同它的其他路径，等下次扫描重新核对
  const drop = (id: string) => {
    const key = fileKey(byId.get(id)!)
    for (const path of [id, ...aliases.get(id)!]) {
      unchecked.push({ id: path, reason: 'changed', physical: key })
      canonical.delete(path)
    }
    physical.delete(key)
    exact = exact.map(g => g.filter(other => other !== id)).filter(g => g.length > 1)
  }
  const capture = async (groups: string[][]) => {
    const ids = [...new Set(groups.flat())].filter(id => !files[id] && canonical.has(id))
    if (!ids.length) return
    ctx.report(0, ids.length, 'digests')
    for (const [index, id] of ids.entries()) {
      if (files[id] || !canonical.has(id)) {
        ctx.report(index + 1, ids.length, 'digests')
        continue
      }
      const row = byId.get(id)!
      ctx.signal.throwIfAborted()
      const cached = last?.files[id]
      let digest: string
      if (cached && cached.version === row.version && stamps.get(id) === row.stamp) {
        digest = cached.digest
      } else try {
        digest = await digestOf(row.path, {
          signal: ctx.signal,
          progress: bytes => ctx.report(index + Math.min(1, bytes / Math.max(1, row.size)), ids.length, 'digests'),
        })
        if ((await readState(row.path)).stamp !== row.stamp) throw new Error()
      } catch {
        ctx.signal.throwIfAborted()
        drop(id)
        ctx.report(index + 1, ids.length, 'digests')
        continue
      }
      files[id] = { digest, aliases: aliases.get(id)!, version: row.version }
      for (const alias of files[id].aliases) files[alias] = { digest, aliases: [], version: byId.get(alias)!.version }
      ctx.report(index + 1, ids.length, 'digests')
    }
  }
  const source = pictureSource()
  const publish = (graph?: Graph, pictures?: Pick<Snapshot, 'model' | 'similar' | 'analysed'>) => {
    ctx.signal.throwIfAborted()
    if (!db.open || db !== getDB()) return
    const seen = new Set<string>()
    const skipped = unchecked.filter(f => !seen.has(f.physical) && seen.add(f.physical))
    const snapshot: Snapshot = {
      at: new Date().toISOString(), files, exact, similar: [], analysed: 0, ...pictures,
      unchecked: skipped.map(({ id, reason }) => ({ id, reason })),
      total: physical.size + skipped.length, checked: physical.size,
    }
    db.transaction(() => {
      if (scan) db.exec('DELETE FROM file_digests WHERE path NOT IN (SELECT storageKey FROM photos WHERE storageKey IS NOT NULL)')
      save('library-index-v1', { checked: checked.filter(f => canonical.has(f.id)), exact, unchecked, graph })
      save('library-v1', snapshot)
    })()
    if (full) onFiles()
    broadcastEvent({ type: 'compare-changed' })
  }
  // 即使分组因模型切换消失，也保留仍然有效的手工忽略。
  const ignoredIds = db.prepare('SELECT photoA FROM compare_ignored UNION SELECT photoB FROM compare_ignored').pluck().all() as string[]
  await capture([...exact, ignoredIds.flatMap(id => canonical.get(id) ?? [])])
  if (!source) { publish(); return true }
  // 首次建立时先提供已核实的文件组。更新期间原快照仍然可读。
  if (!last) publish()
  const copies = new Map<string, string[]>()
  for (const group of exact) for (const id of group) copies.set(id, group)
  const members = (id: string) => {
    const file = canonical.get(id)
    return file ? copies.get(file) ?? [file] : []
  }
  // 核对后又变了的文件不留在组里
  const settled = (groups: string[][]) => groups.map(g => g.filter(id => files[id])).filter(g => g.length > 1)
  try {
    const rows = pictureRows(source).filter(r => canonical.has(r.id))
    const { graph, groups, usable } = await updatePictures(source, rows, id => members(id)[0], cache.graph, ctx)
    const similar = groups.map(g => g.flatMap(members))
    await capture(similar)
    if (pictureSource()?.key !== source.key) {
      if (full) publish(cache.graph)
      return false
    }
    const analysed = new Set([...usable].flatMap(id => canonical.get(id) ?? [])).size
    publish(graph, { model: source.key, similar: settled(similar), analysed })
    return true
  } catch (e) {
    // 画面比较出错不影响文件查重：先存下文件的变化，画面分组沿用没变的那些
    if (full && last && !ctx.cancelled()) {
      const current = last.model === source.key
      const same = (id: string) => canonical.get(id) === id && last.files[id]?.version === byId.get(id)!.version && stamps.get(id) === byId.get(id)!.stamp
      const similar = current ? last.similar.map(g => g.filter(same)) : []
      await capture(similar)
      publish(cache.graph, { model: source.key, similar: settled(similar), analysed: current ? Math.min(last.analysed, physical.size) : 0 })
    }
    throw e
  }
}

/** 变化后隔多久更新。识别期间结果陆续写入，攒一会儿再更新。测试里会调短 */
export const pace = { scan: 500, ai: 4500 }
// 同一轮扫描只排一次。扫描插队时及时让出磁盘车道，完成后接着更新。
let timer: ReturnType<typeof setTimeout> | undefined
let dirty = false
let paused = 0
let active: Promise<unknown> | undefined
let lastAi = ''
function schedule(scan: boolean) {
  dirty ||= scan
  if (paused || (timer && !scan)) return
  clearTimeout(timer)
  timer = setTimeout(() => {
    timer = undefined
    if (paused || hasActiveTask('scan')) return
    if (hasActiveTask('compare')) { schedule(false); return }
    const source = pictureSource()
    const signature = source ? JSON.stringify([source.key, getDB().prepare(
      "SELECT count(*) n, max(rowid) last, sum(rowid) revision FROM ai_results WHERE task='clip' AND model=? AND payload IS NOT NULL"
    ).get(modelKey(source.model))]) : ''
    if (!dirty && signature === lastAi) return
    if (!dirty && !source) {
      lastAi = signature
      broadcastEvent({ type: 'compare-changed' })
      return
    }
    enqueueTask({ kind: 'compare', target: null, run: async ctx => {
      // 存下以前失败或停止的，留到下次更新再核对文件，不自己重试
      let files = dirty
      dirty = false
      try {
        const job = rebuild(ctx, files, () => { files = false })
        active = job
        if (await job) lastAi = signature
        return { cancelled: false }
      } catch (e) {
        if (!ctx.cancelled()) throw e
        return { cancelled: true }
      } finally {
        dirty ||= files
        active = undefined
      }
    } })
  }, scan ? pace.scan : pace.ai)
  timer.unref()
}

export function watchComparison() {
  onAppEvent(e => {
    if (e.type === 'ai-changed') schedule(false)
    if ((e.type === 'photos-changed' && !e.photos) || e.type === 'libraries-changed' || e.type === 'trash-changed') {
      if (e.type === 'trash-changed' || (e.type === 'photos-changed' && e.invalidated)) {
        const task = findActiveTask('compare')
        if (task) cancelTask(task.id)
      }
      schedule(true)
    }
  })
  onTaskChange(t => {
    if (t.kind !== 'scan') return
    if (t.status === 'queued') {
      const current = findActiveTask('compare')
      if (current) cancelTask(current.id)
    } else if (t.finishedAt) schedule(true)
  })
  schedule(true)
}

export async function pauseComparison() {
  paused++
  clearTimeout(timer)
  timer = undefined
  const current = findActiveTask('compare')
  if (current) cancelTask(current.id)
  await active?.catch(() => {})
  return () => { if (!--paused) schedule(true) }
}

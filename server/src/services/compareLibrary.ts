/** 扫描和画面分析结束后更新。窗口只读已发布快照，不发起推理或扫描。 */
import { getDB } from '../db'
import { modelKey } from './ai/client'
import { loadJob } from './ai/store'
import { DAY_SQL } from './photoFilter'
import { findIdentical, digestOf, readState, type FileState, type Unchecked } from './fileContent'
import { pictureSource, pictureRows, updatePictures, type Graph } from './comparePictures'
import { cancelTask, enqueueTask, findActiveTask, hasActiveTask, onTaskChange, type TaskContext } from './tasks'
import { broadcastEvent, onAppEvent } from './websocket'

type Row = { id: string; path: string; version: string }
type Checked = Row & FileState
type Member = { digest: string; aliases: string[]; version: string; captureDay?: string | null }
type State = { checked: Checked[]; exact: string[][]; graph?: Graph }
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
const rowsSql = `SELECT p.id, p.storageKey AS path, ${versionSql} ${rowsFrom}`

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

async function checkFiles(rows: Row[], cache: State, ctx: TaskContext) {
  const checked: Checked[] = []
  const unchecked: Unchecked[] = []
  const old = new Map(cache.checked.map(r => [r.id, r]))
  const dirty = new Set<number>()
  ctx.report(0, rows.length)
  for (const row of rows) {
    ctx.signal.throwIfAborted()
    const prev = old.get(row.id)
    try {
      const state = await readState(row.path)
      checked.push({ ...row, ...state })
      if (prev?.stamp === state.stamp && prev.version === row.version) old.delete(row.id)
      else dirty.add(state.size)
    } catch {
      unchecked.push({ id: row.id, reason: 'unreadable' })
    }
    ctx.report(checked.length + unchecked.length, rows.length * 2)
  }
  for (const f of old.values()) dirty.add(f.size)
  const sizes = new Map(checked.map(f => [f.id, f.size]))
  const keep = cache.exact.filter(g => g.every(id => sizes.has(id) && !dirty.has(sizes.get(id)!)))
  const changed = await findIdentical(checked.filter(r => dirty.has(r.size)), { signal: ctx.signal })
  unchecked.push(...changed.unchecked)
  const failed = new Set(unchecked.map(r => r.id))
  return {
    checked: checked.filter(r => !failed.has(r.id)),
    exact: [...keep, ...changed.groups.map(g => g.map(f => f.id))],
    unchecked,
  }
}

async function rebuild(ctx: TaskContext, scan: boolean) {
  const db = getDB()
  const cache: State = load<State>('library-index-v1') ?? { checked: [], exact: [] }
  const last = load<Snapshot>('library-v1')
  const state = scan || !last
    ? await checkFiles(db.prepare(rowsSql + ' ORDER BY p.id').all() as Row[], cache, ctx)
    : { checked: cache.checked, exact: cache.exact, unchecked: last.unchecked }
  const { checked, exact, unchecked } = state
  ctx.signal.throwIfAborted()
  const physical = new Map<string, string>()
  const canonical = new Map<string, string>()
  const aliases = new Map<string, string[]>()
  const byId = new Map(checked.map(r => [r.id, r]))
  for (const f of checked) {
    const key = f.physical ?? f.path
    const id = physical.get(key) ?? f.id
    physical.set(key, id)
    canonical.set(f.id, id)
    if (id === f.id) aliases.set(id, [])
    else aliases.get(id)!.push(f.id)
  }
  const files: Snapshot['files'] = Object.create(null)
  const stamps = new Map(cache.checked.map(r => [r.id, r.stamp]))
  const capture = async (groups: string[][]) => {
    for (const id of new Set(groups.flat())) {
      if (files[id]) continue
      const row = byId.get(id)!
      ctx.signal.throwIfAborted()
      const cached = last?.files[id]
      let digest: string
      if (cached && cached.version === row.version && stamps.get(id) === row.stamp) {
        digest = cached.digest
      } else try {
        digest = await digestOf(row.path, { signal: ctx.signal })
        if ((await readState(row.path)).stamp !== row.stamp) throw new Error()
      } catch {
        ctx.signal.throwIfAborted()
        unchecked.push({ id, reason: 'changed' })
        continue
      }
      files[id] = { digest, aliases: aliases.get(id)!, version: row.version }
      for (const alias of files[id].aliases) files[alias] = { digest, aliases: [], version: byId.get(alias)!.version }
    }
  }
  const source = pictureSource()
  const snapshot: Snapshot = {
    at: new Date().toISOString(), files, exact, similar: [], unchecked, model: source?.key,
    total: physical.size + unchecked.length, checked: physical.size, analysed: 0,
  }
  const publish = (graph?: Graph) => {
    ctx.signal.throwIfAborted()
    if (!db.open || db !== getDB()) return
    snapshot.checked = Math.max(0, snapshot.total - new Set(unchecked.map(f => f.id)).size)
    db.transaction(() => {
      if (scan) db.exec('DELETE FROM file_digests WHERE path NOT IN (SELECT storageKey FROM photos WHERE storageKey IS NOT NULL)')
      save('library-index-v1', { checked, exact, graph })
      save('library-v1', snapshot)
    })()
    broadcastEvent({ type: 'compare-changed' })
  }
  // 即使分组因模型切换消失，也保留仍然有效的手工忽略。
  const ignoredIds = db.prepare('SELECT photoA FROM compare_ignored UNION SELECT photoB FROM compare_ignored').pluck().all() as string[]
  await capture([...exact, ignoredIds.flatMap(id => canonical.get(id) ?? [])])
  if (!source) { publish(); return }
  // 首次建立时先提供已核实的文件组。更新期间原快照仍然可读。
  if (!last) publish()
  const copies = new Map<string, string[]>()
  for (const group of exact) for (const id of group) copies.set(id, group)
  const represented = new Map<string, string>()
  const analysed = new Set<string>()
  const rows = pictureRows(source).filter(r => {
    const id = canonical.get(r.id)
    if (!id) return false
    analysed.add(id)
    const key = copies.get(id)?.[0] ?? id
    if (represented.has(key)) return false
    represented.set(key, r.id)
    return true
  })
  const { graph, groups } = await updatePictures(source, rows, cache.graph, ctx)
  const similar = groups.map(g => g.flatMap(id => {
    const file = canonical.get(id)!
    return copies.get(file) ?? file
  }))
  await capture(similar)
  if (pictureSource()?.key !== source.key) return
  snapshot.similar = similar
  snapshot.analysed = analysed.size
  publish(graph)
}

// 同一轮扫描只排一次。扫描插队时及时让出磁盘车道，完成后接着更新。
let timer: ReturnType<typeof setTimeout> | undefined
let dirty = false
let paused = 0
let active: Promise<void> | undefined
let lastAi = ''
let lastMode = ''
function schedule(scan: boolean) {
  dirty ||= scan
  if (paused || (timer && !scan)) return
  clearTimeout(timer)
  timer = setTimeout(() => {
    timer = undefined
    if (paused || hasActiveTask('scan')) return
    if (hasActiveTask('compare')) { schedule(false); return }
    const job = loadJob('clip')
    const source = pictureSource()
    const signature = source ? JSON.stringify([source.key, getDB().prepare(
      "SELECT count(*) n, max(rowid) last, sum(rowid) revision FROM ai_results WHERE task='clip' AND model=? AND payload IS NOT NULL"
    ).get(modelKey(source.model))]) : ''
    if (!dirty && signature === lastAi) {
      const current = JSON.stringify([job.mode, job.paused, job.error])
      if (current !== lastMode) broadcastEvent({ type: 'compare-changed' })
      lastMode = current
      return
    }
    const files = dirty
    dirty = false
    if (!files && job.mode === 'off' && !source) {
      lastAi = signature
      broadcastEvent({ type: 'compare-changed' })
      return
    }
    enqueueTask({ kind: 'compare', target: null, run: async ctx => {
      try {
        active = rebuild(ctx, files)
        await active
        lastAi = signature
        lastMode = JSON.stringify([job.mode, job.paused, job.error])
        return { cancelled: false }
      } catch (e) {
        if (!ctx.cancelled()) throw e
        return { cancelled: true }
      } finally {
        active = undefined
      }
    } })
  }, scan ? 500 : 4500)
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

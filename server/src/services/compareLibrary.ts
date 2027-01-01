/** 扫描和画面分析结束后更新。窗口只读已发布快照，不发起推理或扫描。 */
import { getDisabledFeatures } from './librarySettings'
import { libraryRoots, rootOf } from './ai/store'
import { getDB } from '../db'
import { modelKey } from './ai/client'
import { DAY_SQL } from './photoFilter'
import { findIdentical, digestOf, readState, type FileState, type Unchecked } from './fileContent'
import { pictureSource, pictureRows, updatePictures, type Graph } from './comparePictures'
import { backgroundRecognition, cancelTask, enqueueTask, findActiveTask, hasActiveTask, listTasks, onTaskChange, type TaskContext } from './tasks'
import { broadcastEvent, onAppEvent } from './websocket'

type Row = { root: string | null; id: string; path: string; version: string }
type Checked = Row & FileState
type Member = { digest: string; aliases: string[]; version: string; captureDay?: string | null }
/** physical 是最后一次读到的文件编号，同一个文件的几条路径靠它合成一份 */
type Skipped = Unchecked & { physical: string }
type State = { vectors?: Record<string, string>; checked: Checked[]; exact: string[][]; unchecked?: Skipped[]; graph?: Graph }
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
const rowsSql = `SELECT p.scanRoot AS root, p.id, p.storageKey AS path, ${versionSql} ${rowsFrom}`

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
  const published = load<string>('published-clip')
  const filesPending = !!load('pending-files') || !!getDB().prepare(
    "SELECT 1 FROM compare_runs WHERE mode LIKE 'pending-root:%' LIMIT 1"
  ).get()
  const pending = filesPending || (published === undefined ? !!pictureSource() || !!saved.model : published !== aiSignature())
  return { ...saved, pending }
}

const fileKey = (f: Checked) => f.physical ?? f.path

async function checkFiles(rows: Row[], cache: State, ctx: TaskContext, scope?: Scope) {
  const checked: Checked[] = []
  const unchecked: Skipped[] = []
  const old = new Map(cache.checked.map(r => [r.id, r]))
  const skippedById = new Map(cache.unchecked?.map(f => [f.id, f]))
  const known = new Map([...cache.checked.map(r => [r.id, fileKey(r)] as const), ...(cache.unchecked ?? []).map(r => [r.id, r.physical] as const)])
  const dirty = new Set<number>()
  const total = scope ? rows.filter(r => r.root === scope.root).length : rows.length
  let processed = 0
  ctx.report(0, total)
  for (const row of rows) {
    ctx.signal.throwIfAborted()
    const prev = old.get(row.id)
    if (scope && scope.root !== row.root) {
      if (prev?.version === row.version) {
        checked.push({ ...prev, root: row.root })
        old.delete(row.id)
      } else {
        const skipped = skippedById.get(row.id)
        if (skipped) unchecked.push(skipped)
      }
      continue
    }
    try {
      const state = await readState(row.path)
      checked.push({ ...row, ...state })
      if (scope?.full !== 'exact' && prev?.stamp === state.stamp && prev.version === row.version) old.delete(row.id)
      else dirty.add(state.size)
    } catch {
      unchecked.push({ id: row.id, reason: 'unreadable', physical: known.get(row.id) ?? row.path })
    }
    ctx.report(++processed, total * 2)
  }
  for (const f of old.values()) dirty.add(f.size)
  const sizes = new Map(checked.map(f => [f.id, f.size]))
  const keep = cache.exact.filter(g => g.every(id => sizes.has(id) && !dirty.has(sizes.get(id)!)))
  const changed = await findIdentical(checked.filter(r => dirty.has(r.size)), { signal: ctx.signal })
  const keys = new Map(checked.map(f => [f.id, fileKey(f)]))
  unchecked.push(...changed.unchecked.map(f => ({ ...f, physical: keys.get(f.id)! })))
  const failed = new Set(unchecked.map(r => r.id))
  return {
    checked: checked.filter(r => !failed.has(r.id)),
    exact: [...keep, ...changed.groups.map(g => g.map(f => f.id))],
    unchecked,
  }
}

/** 与完整快照在同一事务记录本轮版本，部分发布或中断时保留待办。 */
type Scope = { root: string | null; full?: 'exact' | 'similar' }
async function rebuild(ctx: TaskContext, scan: boolean, signature: string, scope?: Scope): Promise<boolean> {
  const db = getDB()
  const cache: State = load<State>('library-index-v1') ?? { checked: [], exact: [] }
  const last = load<Snapshot>('library-v1')
  const full = scan || !last
  const state = full ? await checkFiles(db.prepare(rowsSql + ' ORDER BY p.id').all() as Row[], cache, ctx, scope) : cache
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
    for (const id of new Set(groups.flat())) {
      if (files[id] || !canonical.has(id)) continue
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
        drop(id)
        continue
      }
      files[id] = { digest, aliases: aliases.get(id)!, version: row.version }
      for (const alias of files[id].aliases) files[alias] = { digest, aliases: [], version: byId.get(alias)!.version }
    }
  }
  const source = pictureSource()
  const vectors: Record<string, string> = Object.create(null)
  const publish = (graph?: Graph, pictures?: Pick<Snapshot, 'model' | 'similar' | 'analysed'>, complete = false) => {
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
      save('library-index-v1', { checked: checked.filter(f => canonical.has(f.id)), exact, unchecked, graph, vectors: complete ? vectors : cache.vectors })
      save('library-v1', snapshot)
      if (complete) {
        save('published-clip', signature)
        if (scan && scope) db.prepare('DELETE FROM compare_runs WHERE mode=?').run(pendingKey(scope.root))
        if (scan && !scope) db.prepare("DELETE FROM compare_runs WHERE mode LIKE 'pending-root:%'").run()
        if (scan && !dirty) db.prepare("DELETE FROM compare_runs WHERE mode='pending-files'").run()
      }
    })()
    broadcastEvent({ type: 'compare-changed' })
  }
  // 即使分组因模型切换消失，也保留仍然有效的手工忽略。
  const ignoredIds = db.prepare('SELECT photoA FROM compare_ignored UNION SELECT photoB FROM compare_ignored').pluck().all() as string[]
  await capture([...exact, ignoredIds.flatMap(id => canonical.get(id) ?? [])])
  if (!source) { publish(undefined, undefined, true); return true }
  // 首次建立时先提供已核实的文件组。更新期间原快照仍然可读。
  if (!last && !scope) publish()
  const copies = new Map<string, string[]>()
  for (const group of exact) for (const id of group) copies.set(id, group)
  const members = (id: string) => {
    const file = canonical.get(id)
    return file ? copies.get(file) ?? [file] : []
  }
  // 核对后又变了的文件不留在组里
  const settled = (groups: string[][]) => groups.map(g => g.filter(id => files[id])).filter(g => g.length > 1)
  try {
    // 其他图库只加入已发布的版本，避免带入尚在识别或已关闭自动更新的照片。
    const rows = pictureRows(source).filter(r => {
      if (!canonical.has(r.id)) return false
      const version = r.row + ':' + r.version
      if (scope && byId.get(r.id)?.root !== scope.root &&
          (cache.graph?.model !== source.key || (cache.vectors?.[r.id] ?? cache.graph.nodes[r.id]?.version) !== version)) return false
      vectors[r.id] = version
      return true
    })
    if (scope?.full === 'similar' && cache.graph) {
      for (const row of rows) if (byId.get(row.id)?.root === scope.root) delete cache.graph.nodes[row.id]
    }
    const { graph, groups, usable } = await updatePictures(source, rows, id => members(id)[0], cache.graph, ctx)
    for (const id of Object.keys(vectors)) if (!usable.has(id)) delete vectors[id]
    const similar = groups.map(g => g.flatMap(members))
    await capture(similar)
    if (pictureSource()?.key !== source.key) {
      if (full && !scope) publish(cache.graph)
      return false
    }
    const analysed = new Set([...usable].flatMap(id => canonical.get(id) ?? [])).size
    publish(graph, { model: source.key, similar: settled(similar), analysed }, true)
    return true
  } catch (e) {
    // 画面比较出错不影响文件查重：先存下文件的变化，画面分组沿用没变的那些
    if (full && !scope && last && !ctx.cancelled()) {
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
// 启动基线仅过滤重复通知，已发布版本始终以数据库为准。
let observedAi = ''
function aiSignature(source = pictureSource()) {
  return source ? JSON.stringify([source.key, getDB().prepare(
    "SELECT count(*) n, max(rowid) last, sum(rowid) revision FROM ai_results WHERE task='clip' AND model=? AND payload IS NOT NULL"
  ).get(modelKey(source.model))]) : ''
}
function schedule(scan: boolean) {
  if (scan) { dirty = true; save('pending-files', true) }
  if (paused || (timer && !scan)) return
  clearTimeout(timer)
  timer = setTimeout(dispatch, scan ? pace.scan : pace.ai)
  timer.unref()
}
function dispatch() {
  timer = undefined
  if (paused || hasActiveTask('scan')) return
  if (hasActiveTask('compare')) { schedule(false); return }
  const source = pictureSource()
  // 仅搜图变化时只更新已有索引，不能因缺少快照而回退到全库核对。
  if (!dirty && (backgroundRecognition() ||
    !getDB().prepare("SELECT 1 FROM compare_runs WHERE mode='library-v1'").get())) return
  const signature = aiSignature(source)
  if (!dirty && signature === observedAi) return
  const roots = libraryRoots().map(rootOf)
  if (roots.some(root => getDisabledFeatures(root).compare)) {
    const scan = dirty
    dirty = false
    for (const lib of comparisonStatus()) {
      if (lib.auto && (scan || lib.available > lib.similar)) updateComparison(lib.root, undefined, !scan)
    }
    observedAi = signature
    return
  }
  if (!dirty && !source) {
    observedAi = signature
    broadcastEvent({ type: 'compare-changed' })
    return
  }
  // 重开后未完成的文件核对只由扫描或图库变化接续。普通识别通知不能启动读盘。
  if (!dirty && load('pending-files')) return
  enqueueTask({ kind: 'compare', target: null, run: async ctx => {
    const files = dirty
    dirty = false
    try {
      const job = rebuild(ctx, files, signature)
      active = job
      if (await job) observedAi = signature
      return { cancelled: false }
    } catch (e) {
      if (!ctx.cancelled()) throw e
      return { cancelled: true }
    } finally {
      dirty ||= files && !!load('pending-files')
      active = undefined
    }
  } })
}

// 用已发布的文件版本和实际参与比较的向量计数，不读原图。
export function comparisonStatus() {
  const cache = load<State>('library-index-v1')
  const files = new Map(cache?.checked.map(r => [r.id, r.version]))
  const source = pictureSource()
  const versions = new Map(pictureRows(source).map(r => [r.id, r.row + ':' + r.version]))
  const roots = new Map(libraryRoots().map(key => {
    const root = rootOf(key)
    return [root, { root, auto: !getDisabledFeatures(root).compare, total: 0, exact: 0, similar: 0, available: 0, model: !!source }]
  }))
  for (const row of getDB().prepare(rowsSql).iterate() as Iterable<Row>) {
    const lib = roots.get(row.root)!
    lib.total++
    const checked = files.get(row.id) === row.version
    if (checked) lib.exact++
    const version = versions.get(row.id)
    if (!version || !checked) continue
    lib.available++
    if (cache?.graph && cache.graph.model === source?.key &&
        (cache.vectors?.[row.id] ?? cache.graph.nodes[row.id]?.version) === version) lib.similar++
  }
  return [...roots.values()]
}

const pendingKey = (root: string | null) => 'pending-root:' + JSON.stringify(root)

export function updateComparison(root: string | null, full?: Scope['full'], vectorsOnly = false) {
  if (!vectorsOnly && full !== 'similar') save(pendingKey(root), true)
  return enqueueTask({ kind: 'compare', target: root, run: async ctx => {
    if (paused) return { cancelled: true }
    const signature = aiSignature()
    const job = rebuild(ctx, !vectorsOnly && full !== 'similar', signature, { root, full })
    active = job
    try {
      if (await job) observedAi = signature
      return { cancelled: false }
    } catch (error) {
      if (!ctx.cancelled()) throw error
      return { cancelled: true }
    } finally { active = undefined }
  } }).task
}

export function watchComparison() {
  dirty = false
  observedAi = aiSignature()
  const offEvents = onAppEvent(e => {
    if (e.type === 'ai-changed' && e.completedRoot !== undefined) {
      if (paused || hasActiveTask('scan')) return
      const source = pictureSource()
      if (!source || aiSignature(source) === observedAi) return
      if (getDisabledFeatures(e.completedRoot).compare) {
        broadcastEvent({ type: 'compare-changed' })
        return
      }
      const lib = comparisonStatus().find(l => l.root === e.completedRoot)
      if (lib && lib.available > lib.similar) updateComparison(lib.root, undefined, true)
      return
    }
    // 常规连接、进度和暂停通知不发布一半的向量。保留主动清理、单张变更的通知。
    if (e.type === 'ai-changed' && e.clipFinished !== false && !backgroundRecognition()) {
      // 搜图收尾时同步登记分组，避免先启动文字识别再中断。
      if (e.clipFinished) {
        clearTimeout(timer)
        dispatch()
      } else schedule(false)
    }
    if ((e.type === 'photos-changed' && !e.photos && !e.captureTimesOnly) || e.type === 'trash-changed') {
      if (hasActiveTask('scan')) return
      if (e.type === 'trash-changed' || (e.type === 'photos-changed' && e.invalidated)) {
        const task = findActiveTask('compare')
        if (task) cancelTask(task.id)
      }
      schedule(true)
    }
  })
  const offTasks = onTaskChange(t => {
    if (t.kind !== 'scan') return
    if (t.status === 'queued') {
      const current = findActiveTask('compare', t.target)
      if (current) cancelTask(current.id)
    } else if (t.status === 'done') {
      if (!getDisabledFeatures(t.target).compare) updateComparison(t.target)
      else if (t.result?.added || t.result?.updated || t.result?.removed || t.result?.moved) save(pendingKey(t.target), true)
    }
  })
  return () => {
    offEvents()
    offTasks()
    clearTimeout(timer)
    timer = undefined
  }
}

export async function pauseComparison() {
  paused++
  clearTimeout(timer)
  timer = undefined
  for (const task of listTasks()) {
    if (task.kind === 'compare' && !task.finishedAt) cancelTask(task.id)
  }
  await active?.catch(() => {})
  return () => { if (!--paused) schedule(true) }
}

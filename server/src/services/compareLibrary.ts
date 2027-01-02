import { setImmediate as nextTurn } from 'node:timers/promises'
/** 扫描和画面分析结束后更新。窗口只读已发布快照，不发起推理或扫描。 */
import { isAncestorPath } from '../utils/scanRoot'
import { getDisabledFeatures, pendingKey } from './librarySettings'
import { libraryRoots, rootOf } from './ai/store'
import { getDB } from '../db'
import { readRevision } from './readRevision'
import { modelKey } from './ai/client'
import { DAY_SQL } from './photoFilter'
import { findIdentical, digestOf, readState, type FileState, type Unchecked } from './fileContent'
import { pictureSource, picturePages, updatePictures, type Graph } from './comparePictures'
import { backgroundRecognition, cancelTask, enqueueTask, hasActiveTask, listTasks, onTaskChange, type TaskContext } from './tasks'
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

export function librarySnapshot(ignored: { photoA: string; photoB: string }[] = []) {
  const saved = load<Snapshot>('library-v1')
  if (!saved) return
  // 即使任务尚在排队，已移出、换内容或进垃圾桶的记录也不能用于操作。
  // 拍摄日只用于展示，读当前记录，不写入分组缓存。修改时间和待补读的旧时间均不作为拍摄日。
  const ids = new Set([...saved.exact.flat(), ...saved.similar.flat()])
  for (const { photoA, photoB } of ignored) {
    ids.add(photoA)
    ids.add(photoB)
  }
  // 被忽略的旧路径可能是硬链接，需先映射回主路径再统计。
  if (ignored.length) for (const [id, file] of Object.entries(saved.files)) {
    if (file.aliases.some(alias => ids.has(alias))) ids.add(id)
  }
  for (const id of ids) for (const alias of saved.files[id]?.aliases ?? []) ids.add(alias)
  // 旧快照可能还包含未入组的照片。按编号批量核对，只保留版本一致的成员。
  const rows = getDB().prepare(`SELECT p.id, ${versionSql},
    CASE WHEN p.timeFromFile IS NOT 1 AND p.timePending IS NOT 1 THEN ${DAY_SQL()} END AS captureDay
    ${rowsFrom} AND p.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify([...ids])) as (Member & { id: string })[]
  const files: Snapshot['files'] = Object.create(null)
  for (const row of rows) {
    const f = saved.files[row.id]
    if (f?.version === row.version) files[row.id] = { ...f, captureDay: row.captureDay }
  }
  saved.files = files
  if (saved.model !== pictureSource()?.key) {
    saved.similar = []
    saved.analysed = 0
  }
  const { total, checked, analysed, present } = coverage()
  saved.unchecked = saved.unchecked.filter(f => present.has(f.id))
  return { ...saved, total, checked, analysed }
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
  const fresh = new Set<string>()
  ctx.report(0, total, 'files')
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
      fresh.add(row.id)
      checked.push({ ...row, ...state })
      if (scope?.full !== 'exact' && prev?.stamp === state.stamp && prev.version === row.version) old.delete(row.id)
      else dirty.add(state.size)
    } catch {
      unchecked.push({ id: row.id, reason: 'unreadable', physical: known.get(row.id) ?? row.path })
    }
    ctx.report(++processed, total, 'files')
  }
  for (const f of old.values()) dirty.add(f.size)
  const sizes = new Map(checked.map(f => [f.id, f.size]))
  const keep = cache.exact.filter(g => g.every(id => sizes.has(id) && !dirty.has(sizes.get(id)!)))
  const candidates = checked.filter(r => dirty.has(r.size))
  const changed = await findIdentical(candidates, {
    signal: ctx.signal, stateOf: r => fresh.has(r.id) ? r : undefined,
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

/** 与完整快照在同一事务记录本轮版本，部分发布或中断时保留待办。 */
type Scope = { root: string | null; full?: 'exact' | 'similar' }
// 与原来的 ORDER BY p.id 保持一致。每次取完一页再让出，不跨请求持有读游标。
async function comparisonRows(ctx: TaskContext) {
  const rows: Row[] = []
  for (const page of filePages()) {
    ctx.signal.throwIfAborted()
    rows.push(...page)
    await nextTurn()
  }
  return rows
}

function* filePages() {
  const read = getDB().prepare(rowsSql + ' AND p.id > ? ORDER BY p.id LIMIT 512')
  let cursor: string | number = -Infinity
  for (;;) {
    const page = read.all(cursor) as Row[]
    yield page
    if (page.length < 512) return
    cursor = page[page.length - 1].id
  }
}

async function rebuild(ctx: TaskContext, scan: boolean, scope?: Scope): Promise<boolean> {
  const db = getDB()
  await nextTurn()
  ctx.signal.throwIfAborted()
  const cache: State = load<State>('library-index-v1') ?? { checked: [], exact: [] }
  await nextTurn()
  ctx.signal.throwIfAborted()
  const last = load<Snapshot>('library-v1')
  const full = scan || !last
  const state = full ? await checkFiles(await comparisonRows(ctx), cache, ctx, scope) : cache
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
    const next = { checked: checked.filter(f => canonical.has(f.id)), exact, unchecked, graph, vectors: complete ? vectors : cache.vectors }
    db.transaction(() => {
      if (scan) db.exec('DELETE FROM file_digests WHERE path NOT IN (SELECT storageKey FROM photos WHERE storageKey IS NOT NULL)')
      save('library-index-v1', next)
      save('library-v1', snapshot)
      if (complete) {
        if (scan && scope) db.prepare('DELETE FROM compare_runs WHERE mode=?').run(pendingKey(scope.root))
        if (scan && !scope) db.prepare("DELETE FROM compare_runs WHERE mode LIKE 'pending-root:%'").run()
        if (scan && !scope && !dirty) db.prepare("DELETE FROM compare_runs WHERE mode='pending-files'").run()
      }
    })()
    index = { db, external: db.pragma('data_version', { simple: true }) as number, data: project(next) }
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
    const frozen = new Set(scope ? [] : libraryRoots().map(rootOf).filter(root => getDisabledFeatures(root).compare))
    const rows = []
    for (const page of picturePages(source)) {
      ctx.signal.throwIfAborted()
      rows.push(...page.filter(r => {
        if (!canonical.has(r.id)) return false
        const version = r.row + ':' + r.version
        if ((scope ? r.root !== scope.root : frozen.has(r.root)) &&
            (cache.graph?.model !== source.key || (cache.vectors?.[r.id] ?? cache.graph.nodes[r.id]?.version) !== version)) return false
        vectors[r.id] = version
        return true
      }))
      await nextTurn()
    }
    if (scope?.full === 'similar' && cache.graph) {
      for (const row of rows) if (row.root === scope.root) delete cache.graph.nodes[row.id]
    }
    const { graph, groups, usable } = await updatePictures(source, rows, id => members(id)[0], cache.graph, ctx)
    for (const id of Object.keys(vectors)) if (!usable.has(id)) delete vectors[id]
    const similar = groups.map(g => g.flatMap(members))
    await capture(similar)
    if (pictureSource()?.key !== source.key) {
      if (full) publish(cache.graph)
      return false
    }
    const analysed = new Set([...usable].flatMap(id => canonical.get(id) ?? [])).size
    publish(graph, { model: source.key, similar: settled(similar), analysed }, true)
    return true
  } catch (e) {
    // 画面比较出错不影响文件查重：先存下文件的变化，画面分组沿用没变的那些
    if (full && !ctx.cancelled()) {
      if (!last) { publish(); throw e }
      const current = last.model === source.key
      const same = (id: string) => canonical.get(id) === id && last.files[id]?.version === byId.get(id)!.version && stamps.get(id) === byId.get(id)!.stamp
      const similar = current ? last.similar.map(g => g.filter(same)) : []
      await capture(similar)
      publish(cache.graph, { model: source.key, similar: settled(similar), analysed: current ? Math.min(last.analysed, physical.size) : 0 })
    }
    throw e
  }
}

// 只保留计数需要的索引字段。快照换版时重新投影，翻页不解析近邻图或扫描识别表。
function project(cache?: State) {
  const files = new Map(cache?.checked.map(r => [r.id, {
    version: r.version, key: fileKey(r), vector: cache.vectors?.[r.id] ?? cache.graph?.nodes[r.id]?.version,
  }]))
  const skipped = new Map(cache?.unchecked?.map(r => [r.id, r.physical]))
  return { files, skipped, model: cache?.graph?.model }
}
let index: { db: ReturnType<typeof getDB>; external: number; data: ReturnType<typeof project> } | undefined
function projection() {
  const db = getDB()
  if (!db.prepare("SELECT 1 FROM compare_runs WHERE mode='library-index-v1'").get()) index = undefined
  const external = db.pragma('data_version', { simple: true }) as number
  if (index?.db !== db || index.external !== external) index = { db, external, data: project(load<State>('library-index-v1')) }
  return index.data
}

function countCurrent() {
  const { files, skipped, model } = projection()
  const source = pictureSource()
  const present = new Set<string>()
  const all = new Set<string>(), exact = new Set<string>(), similar = new Set<string>()
  const rows = getDB().prepare(`SELECT p.id, ${versionSql} ${rowsFrom}`).raw().all() as [string, string][]
  for (const [id, version] of rows) {
    present.add(id)
    const f = files.get(id)
    if (f?.version === version) {
      all.add(f.key)
      exact.add(f.key)
      if (source && model === source.key && f.vector) similar.add(f.key)
    } else all.add(skipped.get(id) ?? id)
  }
  return { total: all.size, checked: exact.size, analysed: similar.size, present }
}
let counts: { db: ReturnType<typeof getDB>; changes: unknown; value: ReturnType<typeof countCurrent> } | undefined
function coverage() {
  const db = getDB()
  const changes = JSON.stringify([readRevision('compare'), pictureSource()?.key])
  if (counts?.db !== db || counts.changes !== changes) counts = { db, changes, value: countCurrent() }
  return counts.value
}

let status: { db: ReturnType<typeof getDB>; changes: unknown; value: ReturnType<typeof comparisonStatusValue> } | undefined
export function comparisonStatus() {
  const db = getDB()
  const changes = db.prepare('SELECT total_changes()').pluck().get()
  if (status?.db !== db || status.changes !== changes) status = { db, changes, value: comparisonStatusValue() }
  return status.value
}

function comparisonStatusValue() {
  const work = readStatus()
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

async function loadStatus(db: ReturnType<typeof getDB>, changes: unknown) {
  const work = readStatus()
  let step = work.next()
  while (!step.done) {
    await nextTurn()
    if (!db.open || db !== getDB()) throw new Error('图库已切换')
    step = work.next()
  }
  if (changes === db.prepare('SELECT total_changes()').pluck().get()) status = { db, changes, value: step.value }
  return step.value
}

let reading: { db: ReturnType<typeof getDB>; changes: unknown; promise: ReturnType<typeof loadStatus> } | undefined

export async function libraryComparisonStatus() {
  const db = getDB()
  const changes = db.prepare('SELECT total_changes()').pluck().get()
  if (status?.db === db && status.changes === changes) return status.value
  if (reading?.db === db && reading.changes === changes) return reading.promise
  const promise = loadStatus(db, changes)
  reading = { db, changes, promise }
  try { return await promise }
  finally { if (reading?.promise === promise) reading = undefined }
}

function* readStatus() {
  const { files, model } = projection()
  const source = pictureSource()
  const versions = new Map<string, string>()
  for (const page of picturePages(source)) {
    for (const r of page) versions.set(r.id, r.row + ':' + r.version)
    yield
  }
  const roots = new Map(libraryRoots().map(key => {
    const root = rootOf(key)
    return [root, { root, auto: !getDisabledFeatures(root).compare, total: 0, exact: 0, similar: 0, available: 0, model: !!source, changed: false, removed: false }]
  }))
  for (const page of filePages()) {
    for (const row of page) {
      const lib = roots.get(row.root)
      if (!lib) continue
      lib.total++
      const file = files.get(row.id)
      if (file?.version !== row.version) continue
      lib.exact++
      const version = versions.get(row.id)
      if (version) lib.available++
      if (version && model === source?.key && file.vector === version) lib.similar++
      else if (version || file.vector) lib.changed = true
      if (file.vector && !version) lib.removed = true
    }
    yield
  }
  return [...roots.values()]
}

/** 文件变化合并短时间内的连续通知，识别以图库完成为界。 */
export const pace = { scan: 500, ai: 4500 }
let timer: ReturnType<typeof setTimeout> | undefined
let dirty = false
let explicitChange = false
let paused = 0
let active: Promise<unknown> | undefined
let observedAi = ''
function aiSignature(source = pictureSource()) {
  return source ? JSON.stringify([source.key, getDB().prepare(
    "SELECT count(*) n, max(rowid) last, sum(rowid) revision FROM ai_results INDEXED BY ai_clip_valid WHERE task='clip' AND model=? AND payload IS NOT NULL"
  ).get(modelKey(source.model))]) : ''
}

type Work = { scan: boolean; scope?: Scope }
const jobs = new Map<string, Work>()
const interrupted = new Map<string | null | undefined, Work>()
const scanned = new Set<string | null>()
function submit(work: Work) {
  const { scan, scope } = work
  if (scan && scope) save(pendingKey(scope.root), true)
  const { task, duplicate } = enqueueTask({ kind: 'compare', target: scope?.root ?? null, run: async ctx => {
    if (paused) return { cancelled: true }
    const signature = aiSignature()
    try {
      const job = rebuild(ctx, scan, scope)
      active = job
      await job
      return { cancelled: false }
    } catch (error) {
      if (!ctx.cancelled()) throw error
      return { cancelled: true }
    } finally {
      // 同一版失败或主动停止后，不由识别收尾再次触发。
      observedAi = signature
      active = undefined
    }
  } })
  if (!duplicate) jobs.set(task.id, work)
  return task
}
export function updateComparison(root: string | null, full?: Scope['full'], vectorsOnly = false) {
  return submit({ scan: !vectorsOnly && full !== 'similar', scope: { root, full } })
}

function interrupt() {
  for (const t of listTasks()) {
    const work = jobs.get(t.id)
    if (!work || t.finishedAt || t.cancelling) continue
    interrupted.set(work.scope?.root, work)
    cancelTask(t.id)
  }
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
  const files = dirty
  dirty = false
  const resume = [...interrupted.values()]
  const global = resume.some(work => work.scan && !work.scope)
  interrupted.clear()
  for (const work of resume) {
    if (work.scope && (files || scanned.has(work.scope.root))) work.scan = true
    submit(work)
  }
  if (files || scanned.size || resume.length) {
    const roots = libraryRoots().map(rootOf)
    if (files && !resume.length && !roots.some(root => getDisabledFeatures(root).compare)) submit({ scan: true })
    else if (!global) {
      if (files) for (const root of roots) scanned.add(root)
      for (const root of scanned) {
        if (!getDisabledFeatures(root).compare) updateComparison(root)
        else save(pendingKey(root), true)
      }
      if (files) getDB().exec("DELETE FROM compare_runs WHERE mode='pending-files'")
    }
    scanned.clear()
    if (explicitChange) schedule(false)
    return
  }
  if (backgroundRecognition()) { schedule(false); return }
  const explicit = explicitChange
  explicitChange = false
  if (!getDB().prepare("SELECT 1 FROM compare_runs WHERE mode='library-v1'").get()) return
  const signature = aiSignature()
  if (signature === observedAi && !explicit) return
  if (explicit && signature === observedAi && !comparisonStatus().some(lib => lib.removed)) return
  observedAi = signature
  // 清除也会减少可用向量。关闭自动更新的库只保留仍有效的已发布版本。
  submit({ scan: false })
}

export function watchComparison() {
  dirty = false
  explicitChange = false
  observedAi = aiSignature()
  const offEvents = onAppEvent(e => {
    if (e.type === 'ai-changed' && e.completedRoot !== undefined) {
      if (paused || hasActiveTask('scan') || !pictureSource() || aiSignature() === observedAi) return
      const lib = comparisonStatus().find(l => l.root === e.completedRoot)
      if (lib?.auto && lib.changed) updateComparison(lib.root, undefined, true)
      else {
        if (!lib?.removed) observedAi = aiSignature()
        broadcastEvent({ type: 'compare-changed' })
      }
      return
    }
    if (e.type === 'ai-changed' && e.clipFinished !== false) {
      if (e.clipFinished === undefined && (backgroundRecognition() || hasActiveTask('scan'))) explicitChange = true
      if (e.clipFinished && !backgroundRecognition()) {
        clearTimeout(timer)
        dispatch()
      } else schedule(false)
    }
    if ((e.type === 'photos-changed' && !e.photos && !e.captureTimesOnly) || e.type === 'trash-changed') {
      if (e.type === 'trash-changed' || e.invalidated) interrupt()
      schedule(true)
    }
  })
  const offTasks = onTaskChange(t => {
    if (t.kind === 'compare' && t.finishedAt) {
      if (!t.startedAt && t.status === 'cancelled') observedAi = aiSignature()
      jobs.delete(t.id)
    }
    if (t.kind !== 'scan') return
    if (t.status === 'queued') interrupt()
    if (!t.finishedAt) return
    if (t.startedAt) {
      const roots = libraryRoots().map(rootOf).filter(r => isAncestorPath(r, t.target))
      for (const root of roots.length ? roots : [t.target]) {
        save(pendingKey(root), true)
        scanned.add(root)
      }
    }
    if (!hasActiveTask('scan')) {
      clearTimeout(timer)
      dispatch()
    }
  })
  return () => {
    offEvents()
    offTasks()
    clearTimeout(timer)
    timer = undefined
    scanned.clear()
    interrupted.clear()
    jobs.clear()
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

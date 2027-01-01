/**
 * 比较文件内容：按大小筛选，摘要可排除不同内容，相同必须逐字节核对。只读文件。
 * 摘要按路径记在 file_digests，文件没动过就不重读。
 */
import crypto from 'node:crypto'
import fs, { promises as fsp } from 'node:fs'
import { getDB } from '../db'

/** changed：读的过程中文件被改了；unreadable：读不到 */
export type ContentFailure = 'changed' | 'unreadable'

export class ContentError extends Error {
  constructor(public reason: ContentFailure) {
    super(reason)
  }
}

export type FileState = {
  size: number
  /** 文件在硬盘上的编号：硬链接、同一文件夹的多个入口编号相同。读不出编号时为 null */
  physical: string | null
  /** 大小、修改时间、状态变化时间和编号，任何一项变了就重读 */
  stamp: string
}

const CHUNK = 1024 * 1024
const stampOf = (s: fs.BigIntStats) => [s.size, s.mtimeNs, s.ctimeNs, s.dev, s.ino].join(':')

export async function readState(file: string): Promise<FileState> {
  try {
    const s = await fsp.stat(file, { bigint: true })
    if (!s.isFile()) throw new ContentError('unreadable')
    return {
      size: Number(s.size),
      physical: s.ino ? `${s.dev}:${s.ino}` : null,
      stamp: stampOf(s),
    }
  } catch {
    throw new ContentError('unreadable')
  }
}

type ReadProgress = (bytes: number) => void

async function hashFile(file: string, signal?: AbortSignal, progress?: ReadProgress): Promise<string> {
  const hash = crypto.createHash('sha256')
  try {
    let bytes = 0
    for await (const chunk of fs.createReadStream(file, { highWaterMark: CHUNK, signal })) {
      hash.update(chunk as Buffer)
      bytes += chunk.length
      progress?.(bytes)
    }
  } catch {
    signal?.throwIfAborted()
    throw new ContentError('unreadable')
  }
  return hash.digest('hex')
}

/** 文件现在的摘要。fresh：不用记下的，重新读一遍 */
export async function digestOf(file: string, { fresh = false, signal, progress }: { fresh?: boolean; signal?: AbortSignal; progress?: ReadProgress } = {}): Promise<string> {
  return (await fingerprint(file, fresh, signal, progress)).digest
}

function cachedDigest(db: ReturnType<typeof getDB>, file: string, stamp: string) {
  return db.prepare('SELECT digest FROM file_digests WHERE path = ? AND stamp = ?').pluck().get(file, stamp) as string | undefined
}

function saveDigest(db: ReturnType<typeof getDB>, file: string, stamp: string, digest: string) {
  if (!db.open || db !== getDB()) throw new ContentError('changed')
  db.prepare('INSERT OR REPLACE INTO file_digests (path, stamp, digest) VALUES (?, ?, ?)').run(file, stamp, digest)
}

/** 同一次读取取得文件编号和内容摘要，用于把同一份文件的各条路径合在一起。 */
export async function fingerprint(file: string, fresh = false, signal?: AbortSignal, progress?: ReadProgress) {
  const { stamp, physical } = await readState(file)
  const db = getDB()
  if (!fresh) {
    const known = cachedDigest(db, file, stamp)
    if (known) return { digest: known, physical }
  }
  const digest = await hashFile(file, signal, progress)
  if ((await readState(file)).stamp !== stamp) throw new ContentError('changed')
  signal?.throwIfAborted()
  saveDigest(db, file, stamp, digest)
  return { digest, physical }
}

/** 逐字节比较，一次各读一小段 */
export async function sameBytes(a: string, b: string, signal?: AbortSignal): Promise<boolean> {
  return compareChunks(a, b, signal)
}

async function compareChunks(a: string, b: string, signal?: AbortSignal, cold?: { hash: crypto.Hash; pair: Physical[] }, progress?: ReadProgress): Promise<boolean> {
  const handles: fsp.FileHandle[] = []
  try {
    for (const file of [a, b]) {
      const handle = await fsp.open(file, 'r')
      handles.push(handle)
      if (cold && stampOf(await handle.stat({ bigint: true })) !== cold.pair[handles.length - 1].state.stamp) {
        throw new ContentError('changed')
      }
    }
    const buffers = handles.map(() => Buffer.allocUnsafe(CHUNK))
    for (let at = 0; ; ) {
      signal?.throwIfAborted()
      const [x, y] = await Promise.all(handles.map((h, i) => readFull(h, buffers[i], at)))
      if (x !== y || !buffers[0].subarray(0, x).equals(buffers[1].subarray(0, y))) return false
      cold?.hash.update(buffers[0].subarray(0, x))
      progress?.(at + x)
      if (x < CHUNK) return true
      at += x
    }
  } catch {
    signal?.throwIfAborted()
    throw new ContentError('unreadable')
  } finally {
    await Promise.all(handles.map((h) => h.close().catch(() => {})))
  }
}

// 网络盘一次可能读不满，凑满一段再比
async function readFull(handle: fsp.FileHandle, buffer: Buffer, at: number): Promise<number> {
  let n = 0
  while (n < buffer.length) {
    const { bytesRead } = await handle.read(buffer, n, buffer.length - n, at + n)
    if (!bytesRead) break
    n += bytesRead
  }
  return n
}

export type NamedFile = { id: string; path: string }
/** 一份内容相同的实际文件；aliases 是通向同一个文件的其他照片记录 */
export type SameFile = { id: string; aliases: string[] }
export type Unchecked = { id: string; reason: ContentFailure }

type Physical = NamedFile & { aliases: string[]; state: FileState }

/** 找出内容完全相同的文件。每组至少两份实际文件；只有多条路径、实际是同一个文件的不算 */
export async function findIdentical<T extends NamedFile>(
  files: T[],
  { signal, onRead, stateOf, progress, digest = digestOf, same = sameBytes }: {
    signal?: AbortSignal
    progress?: (completed: number, total: number) => void
    /** 仅限本轮刚核对过的文件状态 */
    stateOf?: (file: T) => FileState | undefined
    /** 又看完一个文件 */
    onRead?: () => void
    digest?: typeof digestOf
    same?: typeof sameBytes
  } = {},
): Promise<{ groups: SameFile[][]; unchecked: Unchecked[] }> {
  const unchecked: Unchecked[] = []
  const fail = (f: Physical, reason: ContentFailure) => {
    for (const id of [f.id, ...f.aliases]) unchecked.push({ id, reason })
  }

  const bySize = new Map<number, Map<string, Physical>>()
  for (const f of files) {
    signal?.throwIfAborted()
    onRead?.()
    let state: FileState
    try {
      state = stateOf?.(f) ?? await readState(f.path)
    } catch {
      unchecked.push({ id: f.id, reason: 'unreadable' })
      continue
    }
    if (!state.size) continue
    let sized = bySize.get(state.size)
    if (!sized) bySize.set(state.size, (sized = new Map()))
    const key = state.physical ?? f.path
    const known = sized.get(key)
    if (known) known.aliases.push(f.id)
    else sized.set(key, { ...f, aliases: [], state })
  }

  const groups: SameFile[][] = []
  // 每份候选核对摘要和内容各一次。已排除、命中缓存或提前退出时，该项直接完成。
  // 两份同时读取时两项一起推进。进度单位是候选核对项，不是磁盘流量。
  let total = 0
  for (const sized of bySize.values()) if (sized.size > 1) total += sized.size * 2
  let done = 0
  const report = (part = 0) => progress?.(done + part, total)
  if (total) report()
  for (const sized of bySize.values()) {
    if (sized.size < 2) continue
    const end = done + sized.size * 2
    if (sized.size === 2 && digest === digestOf && same === sameBytes) {
      const pair = [...sized.values()]
      const db = getDB()
      if (pair.every(f => !cachedDigest(db, f.path, f.state.stamp))) {
        // 两份都没有摘要时，只对已确认相同的块算一次。核对结束且两边文件戳仍有效才共用摘要。
        const hash = crypto.createHash('sha256')
        const classes = await splitByBytes(pair, (a, b, s) => compareChunks(a, b, s, { hash, pair },
          bytes => report(4 * Math.min(1, bytes / pair[0].state.size))), fail, signal)
        signal?.throwIfAborted()
        if (classes[0]?.length === 2) {
          const value = hash.digest('hex')
          for (const f of pair) saveDigest(db, f.path, f.state.stamp, value)
          groups.push(pair.map(({ id, aliases }) => ({ id, aliases })))
        }
        done = end
        report()
        continue
      }
    }
    const byDigest = new Map<string, Physical[]>()
    for (const f of sized.values()) {
      signal?.throwIfAborted()
      try {
        const d = await digest(f.path, { signal, progress: bytes => report(Math.min(1, bytes / f.state.size)) })
        byDigest.set(d, [...(byDigest.get(d) ?? []), f])
      } catch (e) {
        if (!(e instanceof ContentError)) throw e
        fail(f, e.reason)
      }
      done++
      report()
    }
    for (const candidates of byDigest.values()) {
      let furthest = 0
      const advance = (part: number) => report(furthest = Math.max(furthest, part))
      if (candidates.length > 1) for (const g of await splitByBytes(candidates, same, fail, signal, advance)) {
        if (g.length > 1) groups.push(g.map(({ id, aliases }) => ({ id, aliases })))
      }
      done += candidates.length
      report()
    }
    done = end
    report()
  }
  return { groups, unchecked }
}

// 摘要相同的再逐字节核对，摘要碰巧相同、内容不同的会分到不同组
async function splitByBytes(
  candidates: Physical[], same: typeof sameBytes, fail: (f: Physical, reason: ContentFailure) => void, signal?: AbortSignal,
  advance?: (part: number) => void,
): Promise<Physical[][]> {
  const problem = async (f: Physical): Promise<ContentFailure | null> => {
    try {
      return (await readState(f.path)).stamp === f.state.stamp ? null : 'changed'
    } catch {
      return 'unreadable'
    }
  }
  const classes: Physical[][] = []
  next: for (const [index, f] of candidates.entries()) {
    advance?.(index)
    for (const c of classes) {
      while (c.length) {
        let equal = false
        let error = false
        try {
          equal = advance && same === sameBytes
            ? await compareChunks(c[0].path, f.path, signal, undefined, bytes => advance(index + Math.min(1, bytes / f.state.size)))
            : await same(c[0].path, f.path, signal)
        } catch (e) {
          if (!(e instanceof ContentError)) throw e
          error = true
        }
        const own = await problem(f)
        if (own) {
          fail(f, own)
          continue next
        }
        const other = await problem(c[0])
        if (other) {
          fail(c.shift()!, other)
          continue
        }
        if (error) {
          fail(f, 'unreadable')
          continue next
        }
        if (equal) {
          c.push(f)
          continue next
        }
        break
      }
    }
    classes.push([f])
  }
  return classes
}

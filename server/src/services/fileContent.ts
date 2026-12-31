/**
 * 比较文件内容：先看大小，再看 SHA-256，最后逐字节核对。只读文件。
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

export async function readState(file: string): Promise<FileState> {
  try {
    const s = await fsp.stat(file, { bigint: true })
    if (!s.isFile()) throw new ContentError('unreadable')
    return {
      size: Number(s.size),
      physical: s.ino ? `${s.dev}:${s.ino}` : null,
      stamp: [s.size, s.mtimeNs, s.ctimeNs, s.dev, s.ino].join(':'),
    }
  } catch {
    throw new ContentError('unreadable')
  }
}

async function hashFile(file: string, signal?: AbortSignal): Promise<string> {
  const hash = crypto.createHash('sha256')
  try {
    for await (const chunk of fs.createReadStream(file, { highWaterMark: CHUNK, signal })) hash.update(chunk as Buffer)
  } catch {
    signal?.throwIfAborted()
    throw new ContentError('unreadable')
  }
  return hash.digest('hex')
}

/** 文件现在的摘要。fresh：不用记下的，重新读一遍 */
export async function digestOf(file: string, { fresh = false, signal }: { fresh?: boolean; signal?: AbortSignal } = {}): Promise<string> {
  return (await fingerprint(file, fresh, signal)).digest
}

/** 同一次读取取得文件编号和内容摘要，用于把同一份文件的各条路径合在一起。 */
export async function fingerprint(file: string, fresh = false, signal?: AbortSignal) {
  const { stamp, physical } = await readState(file)
  const db = getDB()
  if (!fresh) {
    const known = db.prepare('SELECT digest FROM file_digests WHERE path = ? AND stamp = ?').pluck().get(file, stamp) as string | undefined
    if (known) return { digest: known, physical }
  }
  const digest = await hashFile(file, signal)
  if ((await readState(file)).stamp !== stamp) throw new ContentError('changed')
  signal?.throwIfAborted()
  if (!db.open || db !== getDB()) throw new ContentError('changed')
  db.prepare('INSERT OR REPLACE INTO file_digests (path, stamp, digest) VALUES (?, ?, ?)').run(file, stamp, digest)
  return { digest, physical }
}

/** 逐字节比较，一次各读一小段 */
export async function sameBytes(a: string, b: string, signal?: AbortSignal): Promise<boolean> {
  const handles: fsp.FileHandle[] = []
  try {
    for (const file of [a, b]) handles.push(await fsp.open(file, 'r'))
    const buffers = handles.map(() => Buffer.allocUnsafe(CHUNK))
    for (let at = 0; ; ) {
      signal?.throwIfAborted()
      const [x, y] = await Promise.all(handles.map((h, i) => readFull(h, buffers[i], at)))
      if (x !== y || !buffers[0].subarray(0, x).equals(buffers[1].subarray(0, y))) return false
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
export async function findIdentical(
  files: NamedFile[],
  { signal, onRead, digest = digestOf, same = sameBytes }: {
    signal?: AbortSignal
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
      state = await readState(f.path)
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
  for (const sized of bySize.values()) {
    if (sized.size < 2) continue
    const byDigest = new Map<string, Physical[]>()
    for (const f of sized.values()) {
      signal?.throwIfAborted()
      try {
        const d = await digest(f.path, { signal })
        byDigest.set(d, [...(byDigest.get(d) ?? []), f])
      } catch (e) {
        if (!(e instanceof ContentError)) throw e
        fail(f, e.reason)
      }
    }
    for (const candidates of byDigest.values()) {
      if (candidates.length < 2) continue
      for (const g of await splitByBytes(candidates, same, fail, signal)) {
        if (g.length > 1) groups.push(g.map(({ id, aliases }) => ({ id, aliases })))
      }
    }
  }
  return { groups, unchecked }
}

// 摘要相同的再逐字节核对，摘要碰巧相同、内容不同的会分到不同组
async function splitByBytes(
  candidates: Physical[], same: typeof sameBytes, fail: (f: Physical, reason: ContentFailure) => void, signal?: AbortSignal,
): Promise<Physical[][]> {
  const problem = async (f: Physical): Promise<ContentFailure | null> => {
    try {
      return (await readState(f.path)).stamp === f.state.stamp ? null : 'changed'
    } catch {
      return 'unreadable'
    }
  }
  const classes: Physical[][] = []
  next: for (const f of candidates) {
    for (const c of classes) {
      while (c.length) {
        let equal = false
        let error = false
        try {
          equal = await same(c[0].path, f.path, signal)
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

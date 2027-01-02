import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'

// 缓存文件名为 <id>.webp / <id>.jpg；Windows 上文件系统大小写不敏感，这里用小写做文件存在性去重
export const foldFile = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s)

const STAT_CONCURRENCY = 24

/** 只列出目录第一层的普通文件及其大小（不进子目录，不碰目录本身；目录不存在返回空） */
export async function listDir(root: string, sizes = true, keys?: (string | null)[]): Promise<Map<string, { name: string; size: number }>> {
  const out = new Map<string, { name: string; size: number }>()
  // 只接受缓存目录第一层的文件名。小范围直接异步核对，避免为几张照片列出几万项。
  const wanted = keys && new Set(keys.filter((k): k is string => !!k && k !== '.' && k !== '..' && path.basename(k) === k).map(foldFile))
  let names: string[]
  if (wanted && wanted.size <= 512) {
    names = [...wanted]
    sizes = true
  } else {
    try {
      const entries = await fsp.readdir(root, { withFileTypes: true })
      names = entries.filter(e => !e.isDirectory() && (!wanted || wanted.has(foldFile(e.name)))).map(e => e.name)
    } catch {
      return out
    }
  }

  if (!sizes) {
    for (const name of names) out.set(foldFile(name), { name, size: 0 })
    return out
  }
  let next = 0
  const worker = async () => {
    while (next < names.length) {
      const name = names[next++]
      try {
        const st = await fsp.stat(path.join(root, name))
        if (st.isFile()) out.set(foldFile(name), { name, size: st.size })
      } catch {
        // 统计途中被删了：不算
      }
    }
  }
  await Promise.all(Array.from({ length: STAT_CONCURRENCY }, worker))
  return out
}

const exists = (p: string) => fsp.access(p).then(() => true, () => false)

/** 缓存文件不在、要看原图还在不在才能分类的一张照片 */
export type SourceCheck = { file: string; root: string | null; blocked: () => void }

/**
 * 原图不在的调用 blocked()。缺缓存的照片可能有几万张，按原图所在目录列一次再比对，不逐张 stat；
 * 整个图库文件夹都不在（硬盘没接、网络盘离线）时下面的目录不再去读
 */
export async function checkSources(checks: SourceCheck[]): Promise<void> {
  const byDir = new Map<string, SourceCheck[]>()
  for (const c of checks) {
    const dir = path.dirname(c.file)
    const list = byDir.get(dir)
    if (list) list.push(c)
    else byDir.set(dir, [c])
  }
  const roots = new Map<string, Promise<boolean>>()
  const rootThere = (root: string) => {
    let p = roots.get(root)
    if (!p) roots.set(root, (p = exists(root)))
    return p
  }
  for (const [dir, list] of byDir) {
    let names = new Set<string>()
    const root = list[0].root
    if (root === null || (await rootThere(root))) {
      try {
        names = new Set((await fsp.readdir(dir)).map(foldFile))
      } catch {
        // 目录读不到：里面的原图都算找不到
      }
    }
    for (const c of list) if (!names.has(foldFile(path.basename(c.file)))) c.blocked()
  }
}

export async function batches<T>(rows: T[], work: (part: T[]) => void | Promise<void>, size = 128) {
  for (let i = 0; i < rows.length; i += size) {
    if (i) await nextTurn()
    await work(rows.slice(i, i + size))
  }
}

export async function unlinkCache(file: string | null, bytes?: number): Promise<number | null> {
  if (!file) return null
  try {
    const size = bytes ?? (await fsp.stat(file)).size
    await fsp.unlink(file)
    return size
  } catch { return null }
}

export async function deleteCached<T>(rows: T[], remove: (row: T) => Promise<number | null>, clear?: (part: T[]) => void) {
  let deletedFiles = 0
  let freedBytes = 0
  await batches(rows, async part => {
    clear?.(part)
    for (const size of await Promise.all(part.map(remove))) {
      if (size !== null) { deletedFiles++; freedBytes += size }
    }
  })
  return { deletedFiles, freedBytes }
}

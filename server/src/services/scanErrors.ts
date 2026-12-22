import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { getDB, getSetting, setSetting } from '../db'
import { normalizeFolderPath, resolveWithinBase, samePath } from '../utils/folderPath'
import { isAncestorPath } from '../utils/scanRoot'
import { resolveExistingLibraryRoot } from './libraryRoot'
import { keyOf } from './librarySettings'

/**
 * 扫描出错的文件明细：按图库记在 settings 里，保留到这个图库下次扫描。
 * 路径按图库根的相对路径保存，图库「重新指定位置」后只需换键。
 */

const KEY = 'libraryScanErrors'
// 每个图库最多保存这么多条明细；超出的只计数
export const SCAN_ERRORS_MAX = 500

export type ScanErrorReason =
  | 'unsupported' | 'corrupt' | 'permission' | 'busy' | 'gone' | 'disk' | 'too-large' | 'unknown'

const REASON_TEXT: Record<ScanErrorReason, string> = {
  unsupported: '不是图片，或格式不支持',
  corrupt: '文件损坏或不完整',
  permission: '没有读取权限',
  busy: '文件正被其他程序占用',
  gone: '文件已不存在',
  disk: '磁盘读取失败',
  'too-large': '图片尺寸过大',
  unknown: '处理失败',
}

/** 把底层报错归类；认不出来的归为 unknown（原始报错另外写进日志） */
export function classifyScanError(error: unknown): ScanErrorReason {
  const code = (error as NodeJS.ErrnoException)?.code
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'gone'
  if (code === 'EACCES' || code === 'EPERM') return 'permission'
  if (code === 'EBUSY') return 'busy'
  if (code === 'EIO' || code === 'ENXIO' || code === 'ETIMEDOUT' || code === 'ENOTCONN' || code === 'UNKNOWN') return 'disk'
  const message = String((error as Error)?.message ?? error)
  if (/unsupported image format|not a HEIC|input buffer is not/i.test(message)) return 'unsupported'
  if (/exceeds pixel limit|too large for the|exceeds \d+x\d+/i.test(message)) return 'too-large'
  if (/corrupt|premature end|unexpected end|truncated|bad seek|libpng|pngload|VipsJpeg|jpegload|webpload|gifload|libheif|HEIF/i.test(message)) return 'corrupt'
  return 'unknown'
}

type StoredItem = { path: string; reason: ScanErrorReason }
type Stored = { total: number; items: StoredItem[] }

function readAll(): Record<string, Stored> {
  try {
    const parsed = JSON.parse(getSetting(KEY) || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {} // 损坏时按没有记录处理
  }
}

const writeAll = (map: Record<string, Stored>) => setSetting(KEY, JSON.stringify(map))

/** 扫描的文件夹归哪个图库：库里已有包含它（或就是它）的图库根时归那个，否则它自己就是图库根 */
function ownerRootOf(scanRoot: string): string {
  const rows = getDB().prepare('SELECT DISTINCT scanRoot AS root FROM photos WHERE scanRoot IS NOT NULL').all() as { root: string }[]
  const outer = rows.map((r) => r.root).filter((r) => isAncestorPath(r, scanRoot)).sort((a, b) => a.length - b.length)
  return outer[0] ?? scanRoot
}

export type ScanErrorInput = {
  scanRoot: string
  errors: { file: string; reason: ScanErrorReason }[]
  /** 这次实际处理过的文件（绝对路径，正斜杠） */
  processed: Set<string>
  unreadableDirs: Set<string>
  /** 没扫完（被停止，或图库中途断开）：没处理到的文件保留原来的记录 */
  partial: boolean
}

/** 按这次扫描的结果更新明细：重新看过的换成新结果，没看到的（没扫到、读不到、不在扫描范围）保留 */
export function recordScanErrors({ scanRoot, errors, processed, unreadableDirs, partial }: ScanErrorInput): void {
  const owner = normalizeFolderPath(ownerRootOf(scanRoot))
  const base = normalizeFolderPath(scanRoot)
  const prefix = owner.endsWith('/') ? owner : `${owner}/`
  const relative = (abs: string) => abs.slice(prefix.length)
  const map = readAll()
  const ownerKey = keyOf(owner)
  const old = map[ownerKey] ?? { total: 0, items: [] }
  const unreadable = [...unreadableDirs]
  const fresh = errors.map((e) => ({ path: relative(e.file), reason: e.reason }))
  const freshPaths = new Set(fresh.map((e) => e.path))
  const kept = old.items.filter((item) => {
    const abs = prefix + item.path
    if (freshPaths.has(item.path) || processed.has(abs)) return false
    if (!isAncestorPath(base, abs)) return true
    return partial || unreadable.some((dir) => isAncestorPath(dir, abs))
  })
  const merged = [...fresh, ...kept]
  // 超出上限没存明细的那部分：没扫完时无从知道哪些已经好了，按原来的总数保底，不能显示成变少
  const wholeLibrary = samePath(base, owner)
  const hidden = old.total - old.items.length
  const total = hidden > 0 && (partial || !wholeLibrary) ? Math.max(old.total, merged.length) : merged.length
  if (total > 0) map[ownerKey] = { total, items: merged.slice(0, SCAN_ERRORS_MAX) }
  else delete map[ownerKey]

  // 扫描外层文件夹扫完后，里面原有的图库并进来了，它们的记录作废
  if (!partial) {
    const baseKey = keyOf(base)
    for (const key of Object.keys(map)) {
      if (key === ownerKey || key === '__null__' || !isAncestorPath(baseKey, key)) continue
      if (!unreadable.some((dir) => isAncestorPath(dir, key))) delete map[key]
    }
  }
  writeAll(map)
}

export function getScanErrorCount(root: string | null): number {
  return readAll()[keyOf(root)]?.total ?? 0
}

export type ScanErrorList = { total: number; items: { rel: string; path: string; reason: string }[] }

export function listScanErrors(rootIn: string): ScanErrorList {
  const root = resolveExistingLibraryRoot(rootIn)
  const stored = readAll()[keyOf(root)]
  const prefix = root.endsWith('/') ? root : `${root}/`
  return {
    total: stored?.total ?? 0,
    items: (stored?.items ?? []).map((i) => ({ rel: i.path, path: prefix + i.path, reason: REASON_TEXT[i.reason] ?? REASON_TEXT.unknown })),
  }
}

export function deleteScanErrors(root: string | null): void {
  const map = readAll()
  if (!(keyOf(root) in map)) return
  delete map[keyOf(root)]
  writeAll(map)
}

export function moveScanErrors(oldRoot: string, newRoot: string): void {
  const from = keyOf(oldRoot)
  const to = keyOf(newRoot)
  const map = readAll()
  if (from === to || !(from in map)) return
  map[to] = map[from]
  delete map[from]
  writeAll(map)
}

/**
 * 在系统文件管理器里选中出错的文件。只认明细里记着的相对路径，且必须落在图库文件夹之内。
 */
export function revealScanError(rootIn: string, rel: string): 'ok' | 'not-found' | 'inaccessible' {
  const root = resolveExistingLibraryRoot(rootIn)
  if (!readAll()[keyOf(root)]?.items.some((i) => i.path === rel)) return 'not-found'
  let file: string
  try {
    file = resolveWithinBase(root, rel)
    fs.statSync(file)
  } catch {
    return 'inaccessible'
  }
  // explorer.exe 退出码不可靠，不等待；不经过 shell。/select 的参数要自己加引号（Windows 路径里不会有引号）
  const child =
    process.platform === 'win32'
      ? spawn('explorer.exe', [`/select,"${path.win32.normalize(file)}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true })
      : process.platform === 'darwin'
        ? spawn('open', ['-R', file], { detached: true, stdio: 'ignore' })
        : spawn('xdg-open', [path.dirname(file)], { detached: true, stdio: 'ignore' })
  child.on('error', (e) => console.error('[ScanErrors] 打开文件位置失败:', e))
  child.unref()
  return 'ok'
}

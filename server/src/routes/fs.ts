import { Router } from 'express'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

// 文件夹浏览接口：浏览器拿不到本地绝对路径，由后端列出目录，供扫描对话框的「浏览…」使用
export const fsRouter = Router()

/** 目录项：name 用于显示，path 是完整绝对路径 */
export interface FsDirItem {
  name: string
  path: string
}

/**
 * GET /api/fs/dirs 的返回结构
 * - path 为 null 表示「磁盘列表」根视图（仅 Windows）
 * - parent 为 null 表示没有上一级（盘符根目录、`/`）；前端据 path 判断是否回到磁盘列表
 * - shortcuts 仅在根视图返回，且只包含磁盘上实际存在的目录
 */
export interface FsDirsResponse {
  path: string | null
  parent: string | null
  entries: FsDirItem[]
  shortcuts?: FsDirItem[]
}

const IS_WINDOWS = process.platform === 'win32'

// 单个盘符探测的超时：断开的网络盘、没有介质的读卡器可能让 stat 卡很久
const DRIVE_PROBE_TIMEOUT_MS = 1500

// 需要隐藏的目录名（另外以 . 或 $ 开头的也一律隐藏）
const HIDDEN_NAMES = new Set(['system volume information'])

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
const byName = (a: FsDirItem, b: FsDirItem) => collator.compare(a.name, b.name)

const isHiddenName = (name: string) =>
  name.startsWith('.') || name.startsWith('$') || HIDDEN_NAMES.has(name.toLowerCase())

/** 判断路径是否是已存在的目录；任何错误（含超时）都当作「不是」 */
async function isDirectory(p: string, timeoutMs?: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  try {
    const statPromise = fsp.stat(p).then(s => s.isDirectory())
    if (!timeoutMs) return await statPromise
    const timeout = new Promise<boolean>(resolve => {
      timer = setTimeout(() => resolve(false), timeoutMs)
    })
    return await Promise.race([statPromise, timeout])
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 目录能否被列出（打开并读取一项） */
async function canList(p: string): Promise<boolean> {
  try {
    const dir = await fsp.opendir(p)
    try {
      await dir.read()
    } finally {
      await dir.close()
    }
    return true
  } catch {
    return false
  }
}

/** Windows：并行探测 A:\ 到 Z:\，返回存在的盘符 */
async function listDrives(): Promise<FsDirItem[]> {
  const letters = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i))
  const probed = await Promise.all(
    letters.map(async letter => {
      const root = `${letter}:\\`
      return (await isDirectory(root, DRIVE_PROBE_TIMEOUT_MS)) ? { name: `${letter}:`, path: root } : null
    })
  )
  return probed.filter((d): d is FsDirItem => d !== null)
}

/** 主目录 / 图片 / 桌面，只保留实际存在的 */
async function listShortcuts(): Promise<FsDirItem[]> {
  const home = os.homedir()
  const candidates: FsDirItem[] = [
    { name: '主目录', path: home },
    { name: '图片', path: path.join(home, 'Pictures') },
    { name: '桌面', path: path.join(home, 'Desktop') }
  ]
  const exists = await Promise.all(candidates.map(c => isDirectory(c.path, DRIVE_PROBE_TIMEOUT_MS)))
  return candidates.filter((_, i) => exists[i])
}

/** 列出目录下的子文件夹；单个子项读取失败只跳过该项，不影响整体 */
async function listSubdirs(dir: string): Promise<FsDirItem[]> {
  const dirents = await fsp.readdir(dir, { withFileTypes: true })
  const items = await Promise.all(
    dirents.map(async (d): Promise<FsDirItem | null> => {
      if (isHiddenName(d.name)) return null
      const full = path.join(dir, d.name)
      if (d.isDirectory()) return { name: d.name, path: full }
      // 符号链接 / Windows 联接点：解析后指向目录、且确实能列出内容才算。
      // Windows 用户目录里的「My Documents」「Application Data」等兼容性联接点拒绝列目录，点进去只会报错，直接隐藏
      if (d.isSymbolicLink() && (await isDirectory(full)) && (await canList(full))) return { name: d.name, path: full }
      return null
    })
  )
  return items.filter((i): i is FsDirItem => i !== null).sort(byName)
}

/** 上一级；已经是根（盘符根目录或 `/`）时为 null */
function parentOf(p: string): string | null {
  const parent = path.dirname(p)
  return parent === p ? null : parent
}

/** 从 p 往上找最近一级还存在的文件夹；一路到根都不存在（如盘符已断开）返回空串 */
async function nearestExistingDir(p: string): Promise<string> {
  let cur = path.normalize(p)
  for (;;) {
    if (await isDirectory(cur, DRIVE_PROBE_TIMEOUT_MS)) return cur
    const parent = parentOf(cur)
    if (parent === null) return ''
    cur = parent
  }
}

fsRouter.get('/dirs', async (req, res) => {
  let raw = typeof req.query.path === 'string' ? req.query.path.trim() : ''
  // nearest=1：路径不存在时改为列出往上最近一级还存在的文件夹（重新指定图库位置从旧路径附近开始选）
  if (raw && req.query.nearest === '1' && path.isAbsolute(raw)) raw = await nearestExistingDir(raw)

  try {
    // 根视图
    if (!raw) {
      const shortcuts = await listShortcuts()
      if (IS_WINDOWS) {
        const body: FsDirsResponse = { path: null, parent: null, entries: await listDrives(), shortcuts }
        return res.json(body)
      }
      // 非 Windows：根视图就是 `/` 的子目录
      const entries = await listSubdirs('/').catch(() => [])
      const body: FsDirsResponse = { path: '/', parent: null, entries, shortcuts }
      return res.json(body)
    }

    if (!path.isAbsolute(raw)) {
      return res.status(400).json({
        error: '路径格式错误',
        message: '请提供完整的绝对路径（例如：C:\\Users\\YourName\\Pictures 或 /Users/yourname/Pictures）'
      })
    }

    const normalized = path.normalize(raw)

    try {
      const stat = await fsp.stat(normalized)
      if (!stat.isDirectory()) {
        return res.status(400).json({
          error: '路径无效',
          message: '指定的路径不是一个文件夹，请提供有效的文件夹路径'
        })
      }
    } catch (statError: any) {
      if (statError.code === 'ENOENT') {
        return res.status(404).json({
          error: '路径不存在',
          message: `找不到指定的文件夹：${normalized}`
        })
      }
      if (statError.code === 'EACCES' || statError.code === 'EPERM') {
        return res.status(403).json({
          error: '权限不足',
          message: `无法访问文件夹：${normalized}，请检查文件夹权限`
        })
      }
      throw statError
    }

    let entries: FsDirItem[]
    try {
      entries = await listSubdirs(normalized)
    } catch (readError: any) {
      if (readError.code === 'ENOENT') {
        return res.status(404).json({
          error: '路径不存在',
          message: `找不到指定的文件夹：${normalized}`
        })
      }
      // 目标目录本身读不了（权限不足、设备未就绪等）
      return res.status(403).json({
        error: '无法读取',
        message: `无法读取文件夹：${normalized}，请检查文件夹权限`
      })
    }

    const body: FsDirsResponse = { path: normalized, parent: parentOf(normalized), entries }
    res.json(body)
  } catch (error: any) {
    console.error('列出文件夹失败:', error)
    res.status(500).json({
      error: '读取失败',
      message: `读取文件夹列表失败：${error?.message || '未知错误'}`
    })
  }
})

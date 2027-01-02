import { confirmGeneration, skippedConfirms, updateConfirms } from '../services/confirmSkip'
import { Router } from 'express'
import path from 'node:path'
import { promises as fsp } from 'node:fs'
import { PATHS } from '../config'
import { getApiUsageWithReset } from '../services/apiUsage'
import { checkApiKey } from '../services/geo'
import { getApiKeyStatus, getMapboxToken, setApiKey, deleteApiKeys, type KeyProvider } from '../services/apiKeys'
import { getEditedFolders, setEditedFolders, type EditSummary } from '../services/editDetection'
import { markMatchingPending, settleMatching } from '../services/scanMatching'
import { getDB } from '../db'
import { getResidence, setResidence } from '../services/residence'
import {
  isPictureMemoryLimit,
  pictureMemoryChoices,
  pictureMemoryLimit,
  setPictureMemoryLimit,
  getCpuThreadInfo,
  getHeicDecodeChoice,
  getPreviewCacheLimitBytes,
  getScanThreads,
  heicMemoryGb,
  setHeicDecodeChoice,
  setPreviewCacheLimitBytes,
  setScanThreads,
  DEFAULT_PREVIEW_CACHE_LIMIT_MB,
  MIN_PREVIEW_CACHE_LIMIT_MB,
} from '../services/librarySettings'
import { evictOnDemandPreviews, getOnDemandPreviewDisplayBytes } from '../services/screenPreview'
import { broadcastEvent } from '../services/websocket'
import { route } from '../utils/apiError'

export const configRouter = Router()

configRouter.get('/skipped-confirms', route((_req, res) => res.set('X-Confirm-Generation', confirmGeneration()).json(skippedConfirms())))
configRouter.put('/skipped-confirms', route((req, res) => {
  const id = req.body?.id
  if (id !== null && (typeof id !== 'string' || !/^[a-z][a-z.-]{0,63}$/.test(id))) {
    return res.status(400).json({ error: '无效的确认弹窗' })
  }
  const ids = updateConfirms(id, req.body.generation)
  res.set('X-Confirm-Generation', confirmGeneration()).json(ids)
  broadcastEvent({ type: 'confirms-changed' })
}))

// Get current photos base path
configRouter.get('/photos-path', (_req, res) => {
  res.json({ path: PATHS.PHOTOS_BASE_PATH })
})

// Update photos base path at runtime
configRouter.post('/photos-path', async (req, res) => {
  try {
    const p = (req.body?.path ?? '').toString().trim()
    if (!p) return res.status(400).json({ error: 'path is required' })
    const resolved = path.isAbsolute(p) ? path.resolve(p) : path.resolve(process.cwd(), p)
    const st = await fsp.stat(resolved).catch(() => null)
    if (!st || !st.isDirectory()) return res.status(400).json({ error: 'path does not exist or is not a directory' })
    PATHS.PHOTOS_BASE_PATH = resolved
    res.json({ ok: true, path: PATHS.PHOTOS_BASE_PATH })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 外部 API 当前周期用量（不含 key 原文）
configRouter.get('/usage', (_req, res) => {
  try {
    res.json({ items: getApiUsageWithReset() })
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 成片文件夹：放在这些文件夹（扫描根目录以下的任一级目录名；无扫描根记录时看整条路径）里的照片会被识别为修过的作品
configRouter.get('/edited-folders', (_req, res) => {
  res.json({ folders: getEditedFolders() })
})

// 多个窗口保存时，上一轮的匹配和张数必须先完成，下一轮才可改变依据。
let folderWrites = Promise.resolve()

configRouter.put('/edited-folders', async (req, res) => {
  try {
    const raw = req.body?.folders
    if (!Array.isArray(raw)) return res.status(400).json({ error: 'folders must be an array' })
    const folders = [...new Set(raw.map((f) => String(f ?? '').trim()).filter(Boolean))]
    if (folders.length > 20) return res.status(400).json({ error: 'too many folders (max 20)' })
    if (folders.some((f) => /[\\/]/.test(f))) return res.status(400).json({ error: 'folder names must not contain path separators' })
    const db = getDB()
    const save = folderWrites.then(async () => {
      const token = db.transaction(() => {
        setEditedFolders(folders)
        return markMatchingPending()
      })()
      let summary: EditSummary | undefined
      try {
        await settleMatching(token, result => { summary = result })
      } catch (error) {
        console.error('[Config] 成片文件夹已保存，匹配失败，保留待办:', error)
        summary = undefined
      }
      broadcastEvent({ type: 'photos-changed' })
      return summary ? { folders, summary } : { folders, pending: true }
    })
    folderWrites = save.then(() => {}, () => {})
    res.json(await save)
  } catch (e: any) {
    res.status(500).json({ error: e?.message || String(e) })
  }
})

// 常驻地：{ mode, cities, inferred, candidates }。只用于判断照片是否在外地（预设），不在别处显示
configRouter.get('/residence', route((_req, res) => res.json(getResidence())))

// 手动设置 { cities: string[] }；cities 为 null 或空数组 = 恢复自动推断
configRouter.put('/residence', route((req, res) => {
  res.json(setResidence(req.body?.cities))
  broadcastEvent({ type: 'suggestions-changed' }) // 按常驻地判断外地的建议跟着变
}))

// 扫描线程数（默认物理核心数）与 HEIC 同时解码数，持久化在 settings 表
function scanThreadSettings() {
  const cpu = getCpuThreadInfo()
  return {
    threadCount: getScanThreads(),
    defaultThreads: cpu.defaultThreads,
    physicalCores: cpu.physicalCores,
    logicalCores: cpu.logicalCores,
    maxThreads: cpu.maxThreads,
    // 用户的选择；实际用几张不超过扫描线程数
    heicDecodeChoice: getHeicDecodeChoice(),
    // 同时解码 1、2、3……张时大约占的内存
    heicMemoryGb: Array.from({ length: cpu.maxThreads }, (_, i) => heicMemoryGb(i + 1)),
  }
}

configRouter.get('/scan-threads', route((_req, res) => {
  res.json(scanThreadSettings())
}))

configRouter.put('/scan-threads', route((req, res) => {
  const { maxThreads } = getCpuThreadInfo()
  const { threadCount, heicDecodeChoice } = req.body ?? {}
  const invalid = (v: unknown) => !Number.isInteger(Number(v)) || Number(v) < 1 || Number(v) > maxThreads
  if (threadCount === undefined && heicDecodeChoice === undefined) return res.status(400).json({ error: '没有要保存的设置' })
  if (threadCount !== undefined && invalid(threadCount)) return res.status(400).json({ error: `扫描线程须为 1–${maxThreads} 之间的整数` })
  if (heicDecodeChoice !== undefined && invalid(heicDecodeChoice)) return res.status(400).json({ error: `HEIC 同时解码须为 1–${maxThreads} 之间的整数` })
  if (threadCount !== undefined) setScanThreads(Number(threadCount))
  if (heicDecodeChoice !== undefined) setHeicDecodeChoice(Number(heicDecodeChoice))
  res.json(scanThreadSettings())
}))

function pictureMemoryConfig() {
  return { limitMiB: pictureMemoryLimit(), choices: pictureMemoryChoices }
}

configRouter.get('/picture-memory', route((_req, res) => res.json(pictureMemoryConfig())))
configRouter.put('/picture-memory', route((req, res) => {
  const limit = req.body?.limitMiB
  if (!isPictureMemoryLimit(limit)) return res.status(400).json({ error: '无效的向量缓存上限' })
  setPictureMemoryLimit(limit)
  res.json(pictureMemoryConfig())
}))

// 「查看时生成」高像素预览的全局缓存上限（默认 1 GB）
configRouter.get('/preview-cache-limit', route(async (_req, res) => {
  const limitBytes = getPreviewCacheLimitBytes()
  res.json({
    limitBytes,
    limitMb: Math.round(limitBytes / 1024 / 1024),
    usedBytes: await getOnDemandPreviewDisplayBytes(),
    defaultMb: DEFAULT_PREVIEW_CACHE_LIMIT_MB,
    minMb: MIN_PREVIEW_CACHE_LIMIT_MB,
  })
}))

configRouter.put('/preview-cache-limit', route(async (req, res) => {
  const rawMb = req.body?.limitMb
  const rawBytes = req.body?.limitBytes
  let bytes: number
  if (rawMb !== undefined) {
    const mb = Number(rawMb)
    if (!Number.isFinite(mb) || mb < MIN_PREVIEW_CACHE_LIMIT_MB) {
      return res.status(400).json({ error: `缓存上限至少为 ${MIN_PREVIEW_CACHE_LIMIT_MB} MB` })
    }
    bytes = Math.round(mb * 1024 * 1024)
  } else if (rawBytes !== undefined) {
    const b = Number(rawBytes)
    if (!Number.isFinite(b) || b < MIN_PREVIEW_CACHE_LIMIT_MB * 1024 * 1024) {
      return res.status(400).json({ error: `缓存上限至少为 ${MIN_PREVIEW_CACHE_LIMIT_MB} MB` })
    }
    bytes = Math.round(b)
  } else {
    return res.status(400).json({ error: '缺少 limitMb 或 limitBytes' })
  }
  const savedBytes = setPreviewCacheLimitBytes(bytes)
  const evict = await evictOnDemandPreviews()
  res.json({
    limitBytes: savedBytes,
    limitMb: Math.round(savedBytes / 1024 / 1024),
    usedBytes: await getOnDemandPreviewDisplayBytes(),
    evicted: evict.evicted,
    freedBytes: evict.freedBytes,
  })
  broadcastEvent({ type: 'libraries-changed' })
  if (evict.evicted > 0) broadcastEvent({ type: 'photos-changed' }) // 清掉的预览地址要重读
}))

// ---- API 密钥（界面保存的优先于 .env；密钥状态接口不返回原文，日志绝不记录密钥原文）----
const KEY_PROVIDERS: KeyProvider[] = ['google', 'amap', 'mapbox']

// 供本机前端地图运行时读取 Mapbox 密钥（已由 /api 的 loopbackGuard 限制仅本机访问）
configRouter.get('/mapbox-token', (_req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ token: getMapboxToken() })
  } catch {
    res.status(500).json({ error: '读取 Mapbox 密钥失败' })
  }
})

class BadInput extends Error {}

function cleanKey(v: unknown, label: string): string {
  if (typeof v !== 'string') throw new BadInput(`${label}必须是文本`)
  const s = v.trim()
  if (s.length < 8 || s.length > 256) throw new BadInput(`${label}长度需在 8–256 个字符之间`)
  if (/[\s\u0000-\u001f\u007f]/.test(s)) throw new BadInput(`${label}不能包含空格或控制字符`)
  return s
}

configRouter.get('/api-keys', (_req, res) => {
  try {
    res.json({ providers: getApiKeyStatus() })
  } catch {
    res.status(500).json({ error: '读取密钥状态失败' })
  }
})

configRouter.put('/api-keys/:provider', async (req, res) => {
  try {
    const provider = req.params.provider as KeyProvider
    if (!KEY_PROVIDERS.includes(provider)) return res.status(404).json({ error: '未知的服务商' })
    const body = req.body ?? {}
    const key = cleanKey(body.key, '密钥')
    let account = 'default'
    let secret: string | null = null
    if (provider === 'google') {
      account = typeof body.account === 'string' ? body.account.trim() : ''
      if (!/^[A-Za-z0-9_\-一-龥]{1,32}$/.test(account)) return res.status(400).json({ error: '账号标签需为 1–32 个字符，仅限字母、数字、下划线、连字符或中文' })
      setApiKey('google', account, key)
    } else if (provider === 'amap') {
      secret = body.secret == null || body.secret === '' ? null : cleanKey(body.secret, '签名密钥')
      setApiKey('amap', 'default', key, secret)
    } else {
      setApiKey('mapbox', 'default', key)
    }
    // 当场用刚保存的这一个密钥试 1 次；用不了也照样保存，原因随结果返回
    res.json({ ok: true, check: await checkApiKey(provider, account, key, secret) })
  } catch (e: any) {
    if (e instanceof BadInput) return res.status(400).json({ error: e.message })
    res.status(500).json({ error: '保存失败' })
  }
})

// 先注册带账号的路由，再注册整个 provider 的
configRouter.delete('/api-keys/:provider/:account', (req, res) => {
  try {
    if (req.params.provider !== 'google') return res.status(404).json({ error: '该服务商不支持按账号删除' })
    res.json({ ok: true, removed: deleteApiKeys('google', req.params.account) })
  } catch {
    res.status(500).json({ error: '删除失败' })
  }
})

configRouter.delete('/api-keys/:provider', (req, res) => {
  try {
    const provider = req.params.provider as KeyProvider
    if (!KEY_PROVIDERS.includes(provider)) return res.status(404).json({ error: '未知的服务商' })
    res.json({ ok: true, removed: deleteApiKeys(provider) })
  } catch {
    res.status(500).json({ error: '删除失败' })
  }
})

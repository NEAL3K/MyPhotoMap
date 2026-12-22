import crypto from 'node:crypto'
import { getUsageDB } from '../db'
import { API_LIMITS } from '../config'
import { getGoogleKeys, getAmapCreds, getMapboxToken } from './apiKeys'

/**
 * 外部 API 调用计数与限额。每次真实请求前都要 reserveApiCall（含重试、失败的请求）。
 * 限额按 account 计（该账号下所有 key 在本周期该 sku 的次数之和）。库里只存 key 指纹，不存原文。
 */

export type Provider = 'google' | 'amap' | 'mapbox'

export class QuotaExceededError extends Error {}

type SkuDef = { limit: number; period: 'month' | 'day'; tz: string }

const SKUS: Record<string, SkuDef> = {
  'google:nearby_pro': { limit: API_LIMITS.GOOGLE_NEARBY_PRO, period: 'month', tz: 'America/Los_Angeles' },
  'amap:regeo': { limit: API_LIMITS.AMAP_REGEO, period: 'day', tz: 'Asia/Shanghai' },
  'amap:place_around': { limit: API_LIMITS.AMAP_AROUND, period: 'day', tz: 'Asia/Shanghai' },
  'mapbox:geocode': { limit: API_LIMITS.MAPBOX_GEOCODE, period: 'month', tz: 'UTC' },
}

type KeyEntry = { account: string; key: string }

// 已配置的 key（按配置顺序）
function configuredKeys(provider: Provider): KeyEntry[] {
  if (provider === 'google') return getGoogleKeys()
  if (provider === 'amap') {
    const { key } = getAmapCreds()
    return key ? [{ account: 'default', key }] : []
  }
  const token = getMapboxToken()
  return token ? [{ account: 'default', key: token }] : []
}

export const fingerprint = (key: string) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 8) + '…' + key.slice(-4)

// 周期 key：月 YYYY-MM，日 YYYY-MM-DD，按 sku 的时区计算
function periodKey(def: SkuDef): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: def.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const get = (t: string) => parts.find((p) => p.type === t)!.value
  return def.period === 'month' ? `${get('year')}-${get('month')}` : `${get('year')}-${get('month')}-${get('day')}`
}

const skuDef = (provider: Provider, sku: string): SkuDef => {
  const d = SKUS[`${provider}:${sku}`]
  if (!d) throw new Error(`未知 API sku：${provider}:${sku}`)
  return d
}

function countCall(provider: Provider, sku: string, account: string, fp: string, period: string) {
  getUsageDB()
    .prepare(
      `INSERT INTO api_usage (provider, account, keyFingerprint, sku, period, count, updatedAt) VALUES (?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(provider, account, keyFingerprint, sku, period) DO UPDATE SET count = count + 1, updatedAt = excluded.updatedAt`,
    )
    .run(provider, account, fp, sku, period, new Date().toISOString())
}

const accountUsed = (provider: Provider, sku: string, account: string, period: string): number =>
  (getUsageDB().prepare('SELECT COALESCE(SUM(count), 0) AS n FROM api_usage WHERE provider=? AND account=? AND sku=? AND period=?').get(provider, account, sku, period) as { n: number }).n

// 原子地选一个还有余量的账号并计数 +1，返回要用的 key。exclude：本轮已被服务商拒绝的 key 指纹
export function reserveApiCall(provider: Provider, sku: string, exclude?: ReadonlySet<string>): { key: string; account: string; fingerprint: string } {
  const def = skuDef(provider, sku)
  const configured = configuredKeys(provider)
  if (!configured.length) throw new Error(`缺少 ${provider} 的 key`)
  const keys = exclude ? configured.filter((k) => !exclude.has(fingerprint(k.key))) : configured
  const period = periodKey(def)
  const db = getUsageDB()
  return db.transaction(() => {
    const used = db.prepare('SELECT COALESCE(SUM(count), 0) AS n FROM api_usage WHERE provider=? AND account=? AND keyFingerprint=? AND sku=? AND period=?')
    for (const account of new Set(keys.map((k) => k.account))) {
      if (accountUsed(provider, sku, account, period) >= def.limit) continue
      // 同账号多个 key：取本周期用量最少的
      let best: KeyEntry | null = null
      let bestN = Infinity
      for (const k of keys.filter((x) => x.account === account)) {
        const n = (used.get(provider, account, fingerprint(k.key), sku, period) as { n: number }).n
        if (n < bestN) {
          best = k
          bestN = n
        }
      }
      const fp = fingerprint(best!.key)
      countCall(provider, sku, account, fp, period)
      return { key: best!.key, account, fingerprint: fp }
    }
    throw new QuotaExceededError(`${provider} ${sku} 本周期额度已用完`)
  })()
}

/** 给指定的那一个 key 计数（保存密钥时的检查用）；它所在账号额度用完时抛 QuotaExceededError */
export function reserveForKey(provider: Provider, sku: string, account: string, key: string): void {
  const def = skuDef(provider, sku)
  const period = periodKey(def)
  getUsageDB().transaction(() => {
    if (accountUsed(provider, sku, account, period) >= def.limit) throw new QuotaExceededError(`${provider} ${sku} 本周期额度已用完`)
    countCall(provider, sku, account, fingerprint(key), period)
  })()
}

/** 同一服务商下配置了几个账号（提示里要不要写账号名） */
export const accountCount = (provider: Provider): number => new Set(configuredKeys(provider).map((k) => k.account)).size

/** 这个账号下所有 key 的指纹 */
export const accountFingerprints = (provider: Provider, account: string): string[] =>
  configuredKeys(provider)
    .filter((k) => k.account === account)
    .map((k) => fingerprint(k.key))

export type ApiUsageRow = { provider: Provider; account: string; keyFingerprint: string; sku: string; period: string; count: number; limit: number }

// 当前周期的用量（含用量为 0 的已配置 key）
export function getApiUsage(): ApiUsageRow[] {
  const db = getUsageDB()
  const get = db.prepare('SELECT count FROM api_usage WHERE provider=? AND account=? AND keyFingerprint=? AND sku=? AND period=?')
  const rows: ApiUsageRow[] = []
  for (const provider of ['google', 'amap', 'mapbox'] as Provider[]) {
    const keys = configuredKeys(provider)
    for (const [id, def] of Object.entries(SKUS)) {
      const [p, sku] = id.split(':')
      if (p !== provider) continue
      const period = periodKey(def)
      for (const k of keys) {
        const fp = fingerprint(k.key)
        const r = get.get(provider, k.account, fp, sku, period) as { count: number } | undefined
        rows.push({ provider, account: k.account, keyFingerprint: fp, sku, period, count: r?.count ?? 0, limit: def.limit })
      }
    }
  }
  return rows
}

// 时区在某时刻相对 UTC 的偏移（毫秒）
function tzOffsetMs(at: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at))
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value)
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(at / 1000) * 1000
}

// 下一个周期开始的时刻（日：次日 00:00；月：下月 1 日 00:00，均按 sku 时区），返回 ISO 字符串
function nextResetAt(def: SkuDef): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: def.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value)
  const wall = def.period === 'month' ? Date.UTC(g('year'), g('month'), 1) : Date.UTC(g('year'), g('month') - 1, g('day') + 1)
  let t = wall - tzOffsetMs(wall, def.tz)
  t = wall - tzOffsetMs(t, def.tz)
  return new Date(t).toISOString()
}

export type ApiUsageItem = ApiUsageRow & { periodType: 'month' | 'day'; resetsAt: string }

// 供设置页使用：在用量行上附加周期类型与重置时间
export function getApiUsageWithReset(): ApiUsageItem[] {
  return getApiUsage().map((r) => {
    const def = skuDef(r.provider, r.sku)
    return { ...r, periodType: def.period, resetsAt: nextResetAt(def) }
  })
}

// 打印用量表：每个账号一行汇总，再缩进列出各 key
export function formatApiUsage(rows = getApiUsage()): string {
  const lines: string[][] = [['provider', 'account', 'key', 'sku', '周期', '已用', '限额', '剩余']]
  const groups = new Map<string, ApiUsageRow[]>()
  for (const r of rows) {
    const k = `${r.provider}|${r.account}|${r.sku}`
    groups.set(k, [...(groups.get(k) ?? []), r])
  }
  for (const list of groups.values()) {
    const used = list.reduce((s, r) => s + r.count, 0)
    const f = list[0]
    lines.push([f.provider, f.account, '(合计)', f.sku, f.period, String(used), String(f.limit), String(Math.max(0, f.limit - used))])
    for (const r of list) lines.push(['', '', r.keyFingerprint, '', '', String(r.count), '', ''])
  }
  const w = lines[0].map((_, i) => Math.max(...lines.map((l) => [...l[i]].length)))
  return lines.map((l) => l.map((c, i) => c + ' '.repeat(w[i] - [...c].length)).join('  ').trimEnd()).join('\n')
}

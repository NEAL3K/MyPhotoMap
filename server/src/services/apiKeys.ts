import { getUsageDB } from '../db'
import { GOOGLE, AMAP, MAPBOX } from '../config'

/**
 * API 密钥存取。界面保存的密钥放在 api-usage 库的 api_keys 表里；
 * 某个 provider 在库里有记录时只用库里的，没有时回退到 .env（config.ts）。
 * 每次调用都读库，界面改动无需重启即可生效。绝不输出密钥原文到日志。
 */

export type KeyProvider = 'google' | 'amap' | 'mapbox'
type Row = { provider: string; account: string; key: string; secret: string | null }

const rows = (provider: KeyProvider): Row[] =>
  getUsageDB().prepare('SELECT provider, account, key, secret FROM api_keys WHERE provider=? ORDER BY updated_at, account').all(provider) as Row[]

export function getGoogleKeys(): { account: string; key: string }[] {
  const r = rows('google')
  return r.length ? r.map((x) => ({ account: x.account, key: x.key })) : GOOGLE.KEYS
}

export function getAmapCreds(): { key: string; secret: string } {
  const r = rows('amap')[0]
  return r ? { key: r.key, secret: r.secret ?? '' } : { key: AMAP.KEY || '', secret: AMAP.SECRET || '' }
}

export function getMapboxToken(): string {
  return rows('mapbox')[0]?.key ?? (MAPBOX.TOKEN || '')
}

export function setApiKey(provider: KeyProvider, account: string, key: string, secret?: string | null) {
  const db = getUsageDB()
  if (provider !== 'google') db.prepare('DELETE FROM api_keys WHERE provider=? AND account<>?').run(provider, account)
  db.prepare(
    `INSERT INTO api_keys (provider, account, key, secret, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(provider, account) DO UPDATE SET key=excluded.key, secret=excluded.secret, updated_at=excluded.updated_at`,
  ).run(provider, account, key, secret || null, new Date().toISOString())
}

export function deleteApiKeys(provider: KeyProvider, account?: string): number {
  const db = getUsageDB()
  const r = account ? db.prepare('DELETE FROM api_keys WHERE provider=? AND account=?').run(provider, account) : db.prepare('DELETE FROM api_keys WHERE provider=?').run(provider)
  return r.changes
}

const tail = (key: string) => (key.length < 8 ? '••••' : key.slice(-4))

export type ApiKeyStatus = { provider: KeyProvider; source: 'ui' | 'env' | 'none'; accounts: { account: string; tail: string }[]; hasSecret?: boolean }

// 供界面展示：只含末 4 位，不含密钥原文
export function getApiKeyStatus(): ApiKeyStatus[] {
  const out: ApiKeyStatus[] = []
  for (const provider of ['google', 'amap', 'mapbox'] as KeyProvider[]) {
    const ui = rows(provider)
    let list: { account: string; key: string }[]
    let source: 'ui' | 'env' | 'none'
    let hasSecret = false
    if (ui.length) {
      list = ui
      source = 'ui'
      hasSecret = !!ui[0].secret
    } else {
      list = provider === 'google' ? GOOGLE.KEYS : provider === 'amap' ? (AMAP.KEY ? [{ account: 'default', key: AMAP.KEY }] : []) : MAPBOX.TOKEN ? [{ account: 'default', key: MAPBOX.TOKEN }] : []
      source = list.length ? 'env' : 'none'
      hasSecret = !!AMAP.SECRET
    }
    const st: ApiKeyStatus = { provider, source, accounts: list.map((k) => ({ account: k.account, tail: tail(k.key) })) }
    if (provider === 'amap') st.hasSecret = hasSecret
    out.push(st)
  }
  return out
}

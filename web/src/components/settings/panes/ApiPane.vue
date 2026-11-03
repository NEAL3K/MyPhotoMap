<template>
  <section class="usage">
    <div class="usage-head">
      <span class="row-label sec-title">额度<HelpTip :text="['额度由本地计数，按账号统计，每个计费项有自己的周期和时区。', '本地计数是软限制，不等于服务商控制台的实际用量。']" /></span>
      <button type="button" class="act-btn" :disabled="loading" @click="load">刷新</button>
    </div>

    <p v-if="error" class="desc is-error">
      加载失败，<a href="#" class="retry" @click.prevent="load">点击刷新重试</a>
    </p>
    <p v-else-if="loading && !groups.length" class="desc">加载中…</p>
    <p v-else-if="!groups.length" class="desc">还没有配置任何 API 密钥</p>

    <template v-else>
      <div v-for="g in groups" :key="g.provider" class="usage-group">
        <div class="usage-provider">{{ g.title }}</div>
        <div v-for="r in g.rows" :key="r.id" class="usage-row">
          <div class="usage-line">
            <span class="usage-name">{{ r.label }}</span>
            <span class="usage-num">{{ r.count }} / {{ r.limit }}</span>
          </div>
          <div class="bar" role="progressbar" :aria-valuenow="r.count" :aria-valuemax="r.limit" :aria-label="r.label">
            <div class="bar-fill" :class="r.level" :style="{ width: r.pct + '%' }"></div>
          </div>
          <p class="note">{{ r.note }}</p>
        </div>
      </div>
    </template>
  </section>
  <section class="keys">
    <div class="usage-head">
      <span class="row-label sec-title">API 密钥<HelpTip text="密钥只保存在本机，保存后不会再显示完整内容。界面保存的密钥优先于 .env；清除后回退到 .env。" /></span>
    </div>
    <p v-if="keysError" class="desc is-error">
      密钥状态加载失败，<a href="#" class="retry" @click.prevent="loadKeys">点击重试</a>
    </p>
    <div v-for="p in keyProviders" :key="p.provider" class="usage-group">
      <div class="usage-provider">{{ p.title }}</div>
      <p class="desc">{{ statusText(p) }}</p>

      <div v-if="p.provider === 'google'">
        <div v-for="a in p.accounts" :key="a.account" class="key-line">
          <span class="usage-name">{{ a.account }} · ••••{{ a.tail }}</span>
          <button v-if="p.source === 'ui'" type="button" class="act-btn danger" @click="askDelete(`google/${a.account}`, () => del(`google/${encodeURIComponent(a.account)}`, 'google'))">
            {{ confirming === `google/${a.account}` ? '确认删除' : '删除' }}
          </button>
        </div>
      </div>

      <form class="key-form" autocomplete="off" @submit.prevent="save(p.provider)">
        <input v-if="p.provider === 'google'" v-model="forms[p.provider].account" class="text-input" type="text" placeholder="账号标签（如 main）" maxlength="32" autocomplete="off" spellcheck="false" />
        <input v-model="forms[p.provider].key" class="text-input" type="password" :placeholder="p.provider === 'mapbox' ? 'Token' : '密钥'" autocomplete="off" spellcheck="false" />
        <input v-if="p.provider === 'amap'" v-model="forms[p.provider].secret" class="text-input" type="password" placeholder="签名密钥（可选）" autocomplete="off" spellcheck="false" />
        <button type="submit" class="act-btn" :disabled="busy === p.provider">{{ p.provider !== 'google' && p.source === 'ui' ? '更换' : '保存' }}</button>
      </form>
      <p v-if="msgs[p.provider]" class="desc" :class="{ 'is-error': msgs[p.provider].err }">{{ msgs[p.provider].text }}</p>

      <div v-if="p.source === 'ui'" class="key-clear">
        <button type="button" class="act-btn danger" @click="askDelete(p.provider, () => del(p.provider, p.provider))">
          {{ confirming === p.provider ? '确认清除' : '清除界面设置' }}
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import HelpTip from '../HelpTip.vue'

interface UsageItem {
  provider: 'google' | 'amap' | 'mapbox'
  account: string
  sku: string
  period: string
  count: number
  limit: number
  periodType?: 'month' | 'day'
  resetsAt?: string
}

const PROVIDERS: Record<string, string> = {
  google: 'Google Places（海外景点）',
  amap: '高德地图（国内地名/景点）',
  mapbox: 'Mapbox（海外区域名）',
}
const SKUS: Record<string, string> = {
  nearby_pro: '附近景点搜索',
  regeo: '逆地理编码',
  place_around: '周边搜索',
  geocode: '地理编码',
}

const items = ref<UsageItem[]>([])
const loading = ref(false)
const error = ref(false)

async function load() {
  loading.value = true
  try {
    const res = await fetch('/api/config/usage')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    items.value = (await res.json()).items as UsageItem[]
    error.value = false
  } catch {
    error.value = true
  } finally {
    loading.value = false
  }
}

function resetText(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 重置`
}

// 同一 provider+account+sku 的多个 key 合并：限额按账号计，用量求和
const groups = computed(() => {
  const merged = new Map<string, UsageItem & { n: number }>()
  for (const it of items.value) {
    const id = `${it.provider}|${it.account}|${it.sku}`
    const cur = merged.get(id)
    if (cur) cur.count += it.count
    else merged.set(id, { ...it, n: 0 })
  }
  const multiAccount = (p: string) => new Set([...merged.values()].filter((m) => m.provider === p).map((m) => m.account)).size > 1
  const out: { provider: string; title: string; rows: any[] }[] = []
  for (const provider of Object.keys(PROVIDERS)) {
    const rows = [...merged.entries()]
      .filter(([, m]) => m.provider === provider)
      .map(([id, m]) => {
        const ratio = m.limit > 0 ? m.count / m.limit : 0
        const sku = SKUS[m.sku] ?? m.sku
        const period = m.periodType === 'day' ? '今日' : m.periodType === 'month' ? '本月' : m.period
        const reset = resetText(m.resetsAt)
        return {
          id,
          label: multiAccount(provider) ? `${sku} · ${m.account}` : sku,
          count: m.count,
          limit: m.limit,
          pct: Math.min(100, Math.round(ratio * 100)),
          level: ratio >= 1 ? 'is-full' : ratio >= 0.8 ? 'is-warn' : '',
          note: reset ? `${period} · ${reset}` : period,
        }
      })
    if (rows.length) out.push({ provider, title: PROVIDERS[provider], rows })
  }
  return out
})

type KeyProv = 'google' | 'amap' | 'mapbox'
interface KeyStatus {
  provider: KeyProv
  source: 'ui' | 'env' | 'none'
  accounts: { account: string; tail: string }[]
  hasSecret?: boolean
}

const keyStatus = ref<KeyStatus[]>([])
const keysError = ref(false)
const busy = ref('')
const confirming = ref('')
const forms = reactive<Record<KeyProv, { account: string; key: string; secret: string }>>({
  google: { account: '', key: '', secret: '' },
  amap: { account: '', key: '', secret: '' },
  mapbox: { account: '', key: '', secret: '' },
})
const msgs = reactive<Record<string, { text: string; err: boolean }>>({})

const keyProviders = computed(() => keyStatus.value.map((k) => ({ ...k, title: PROVIDERS[k.provider] })))

function statusText(p: KeyStatus): string {
  if (p.source === 'none') return '未配置'
  const src = p.source === 'env' ? '来自 .env' : '来自界面'
  const what = p.provider === 'google' ? `${p.accounts.length} 个账号` : `••••${p.accounts[0]?.tail ?? ''}`
  const sec = p.provider === 'amap' && p.hasSecret ? ' · 含签名密钥' : ''
  return `已配置 · ${what}${sec} · ${src}`
}

async function loadKeys() {
  try {
    const res = await fetch('/api/config/api-keys')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    keyStatus.value = (await res.json()).providers as KeyStatus[]
    keysError.value = false
  } catch {
    keysError.value = true
  }
}

// 密钥变动后同时刷新密钥列表与额度
const refreshAll = () => Promise.all([loadKeys(), load()])

async function errText(res: Response): Promise<string> {
  try {
    return (await res.json()).error || `请求失败（${res.status}）`
  } catch {
    return `请求失败（${res.status}）`
  }
}

async function save(p: KeyProv) {
  const f = forms[p]
  const body: Record<string, string> = { key: f.key }
  if (p === 'google') body.account = f.account
  if (p === 'amap' && f.secret) body.secret = f.secret
  busy.value = p
  try {
    const res = await fetch(`/api/config/api-keys/${p}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) {
      msgs[p] = { text: await errText(res), err: true }
      return
    }
    f.key = ''
    f.secret = ''
    f.account = ''
    msgs[p] = { text: '已保存', err: false }
    await refreshAll()
  } catch {
    msgs[p] = { text: '网络错误，保存失败', err: true }
  } finally {
    busy.value = ''
  }
}

// 行内二次确认：第一次点击进入确认，3 秒内再点才执行
let confirmTimer: ReturnType<typeof setTimeout> | undefined
function askDelete(id: string, run: () => Promise<void>) {
  if (confirming.value !== id) {
    confirming.value = id
    clearTimeout(confirmTimer)
    confirmTimer = setTimeout(() => (confirming.value = ''), 3000)
    return
  }
  confirming.value = ''
  clearTimeout(confirmTimer)
  void run()
}

async function del(path: string, p: KeyProv) {
  try {
    const res = await fetch(`/api/config/api-keys/${path}`, { method: 'DELETE' })
    msgs[p] = res.ok ? { text: '已删除', err: false } : { text: await errText(res), err: true }
    if (res.ok) await refreshAll()
  } catch {
    msgs[p] = { text: '网络错误，删除失败', err: true }
  }
}

onMounted(() => {
  load()
  loadKeys()
})
</script>

<style>
.settings-dialog .usage-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 0 6px;
}

.settings-dialog .retry {
  color: inherit;
  text-decoration: underline;
}

.settings-dialog .usage-provider {
  margin: 12px 0 4px;
  font-size: 13px;
  color: var(--ui-text-muted);
}

.settings-dialog .usage-row {
  padding: 8px 0;
  border-bottom: 1px solid var(--ui-border);
}

.settings-dialog .usage-row:last-child {
  border-bottom: 0;
}

.settings-dialog .usage-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.settings-dialog .usage-name {
  font-size: 14px;
  color: var(--ui-text-highlighted);
}

.settings-dialog .usage-num {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.settings-dialog .bar {
  height: 4px;
  border-radius: 2px;
  background: var(--ui-bg-accented);
  overflow: hidden;
}

.settings-dialog .bar-fill {
  height: 100%;
  border-radius: 2px;
  background: var(--ui-text-muted);
  transition: width 0.3s ease;
}

.settings-dialog .bar-fill.is-warn {
  background: #f5a524;
}

.settings-dialog .bar-fill.is-full {
  background: var(--ui-error, #e5484d);
}

.settings-dialog .keys {
  margin-top: 20px;
  border-top: 1px solid var(--ui-border);
}

.settings-dialog .key-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 0;
}

.settings-dialog .key-form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.settings-dialog .key-form .text-input {
  flex: 1 1 140px;
  min-width: 0;
}

.settings-dialog .key-clear {
  margin-top: 8px;
}

html[data-motion='low'] .settings-dialog .bar-fill {
  transition: none;
}
</style>

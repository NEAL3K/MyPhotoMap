<template>
  <section class="usage">
    <div class="usage-head">
      <span class="row-label sec-title">{{ ui('额度') }}<HelpTip :text="[ui('额度由本地计数，按账号统计，每个计费项有自己的周期和时区。'), ui('本地计数是软限制，不等于服务商控制台的实际用量。')]" /></span>
      <button type="button" class="act-btn" :disabled="loading" @click="load">{{ ui('刷新') }}</button>
    </div>

    <p v-if="error" class="desc is-error">
      {{ ui('加载失败，') }}<a href="#" class="retry" @click.prevent="load">{{ ui('点击刷新重试') }}</a>
    </p>
    <p v-else-if="loading && !groups.length" class="desc">{{ ui('加载中…') }}</p>
    <p v-else-if="!groups.length" class="desc">{{ ui('还没有配置任何 API 密钥') }}</p>

    <template v-else>
      <div v-for="g in groups" :key="g.provider" class="usage-group">
        <div class="usage-provider"><span class="provider-name">{{ g.name }}</span><HelpTip :text="g.hint" /></div>
        <div v-for="r in g.rows" :key="r.id" class="usage-row">
          <div class="usage-line">
            <span class="usage-name">{{ r.label }}</span>
            <span class="usage-num" :class="r.level">{{ fmt(r.count) }} / {{ fmt(r.limit) }}</span>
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
      <span class="row-label sec-title">{{ ui('API 密钥') }}<HelpTip :text="ui('密钥只保存在本机，保存后不会再显示完整内容。界面保存的密钥优先于 .env；清除后回退到 .env。')" /></span>
    </div>
    <p v-if="keysError" class="desc is-error">
      {{ ui('密钥状态加载失败，') }}<a href="#" class="retry" @click.prevent="loadKeys">{{ ui('点击重试') }}</a>
    </p>
    <div v-for="p in keyProviders" :key="p.provider" class="usage-group" :data-provider="p.provider">
      <div class="usage-provider key-head">
        <span class="key-dot" :class="{ on: p.source !== 'none' }" aria-hidden="true"></span>
        <span class="provider-name">{{ p.name }}</span><HelpTip :text="p.hint" />
        <span class="key-tags">
          <span v-for="t in keyTags(p)" :key="t" class="key-tag">{{ t }}</span>
        </span>
      </div>

      <div v-if="p.provider === 'google'">
        <div v-for="a in p.accounts" :key="a.account" class="key-line">
          <span class="usage-name">{{ a.account }} · ••••{{ a.tail }}</span>
          <button v-if="p.source === 'ui'" type="button" class="act-btn" :class="confirming === `google/${a.account}` ? 'danger' : 'quiet'" @click="askDelete(`google/${a.account}`, () => del(`google/${encodeURIComponent(a.account)}`, 'google'))">
            {{ confirming === `google/${a.account}` ? ui('确认删除') : ui('删除') }}
          </button>
        </div>
      </div>

      <form class="key-form" autocomplete="off" @submit.prevent="save(p.provider)">
        <input v-if="p.provider === 'google'" v-model="forms[p.provider].account" class="text-input" type="text" :placeholder="ui('账号标签（如 main）')" maxlength="32" autocomplete="off" spellcheck="false" />
        <input :ref="(el) => setKeyInputRef(p.provider, el)" v-model="forms[p.provider].key" class="text-input" type="password" :placeholder="p.provider === 'mapbox' ? 'Token' : ui('密钥')" autocomplete="off" spellcheck="false" />
        <input v-if="p.provider === 'amap'" v-model="forms[p.provider].secret" class="text-input" type="password" :placeholder="ui('签名密钥（选填）')" autocomplete="off" spellcheck="false" />
        <button type="submit" class="act-btn key-save" :disabled="busy[p.provider]">{{ busy[p.provider] ? ui('检查中…') : p.provider !== 'google' && p.source === 'ui' ? ui('更换') : ui('保存') }}</button>
      </form>
      <p v-if="msgs[p.provider]" class="desc" :class="{ 'is-error': msgs[p.provider].err }" role="status">{{ msgs[p.provider].text }}</p>

      <div v-if="p.source === 'ui'" class="key-clear">
        <button type="button" class="act-btn" :class="confirming === p.provider ? 'danger' : 'quiet'" @click="askDelete(p.provider, () => del(p.provider, p.provider))">
          {{ confirming === p.provider ? ui('确认清除') : ui('清除界面设置') }}
        </button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
import { computed, nextTick, onMounted, reactive, ref, watch, type ComponentPublicInstance } from 'vue'
import HelpTip from '../HelpTip.vue'
import { refreshMapboxToken } from '../../../composables/mapboxToken'
import { clearSettingsFocus, settingsFocus, settingsFocusNonce } from '../../../composables/settingsControl'
import { useMotion } from '../../../composables/motion'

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

const PROVIDERS: Record<string, { name: string; hint: string }> = {
  google: { name: 'Google Places', get hint() { return ui('海外景点') } },
  amap: { get name() { return ui('高德地图') }, get hint() { return ui('国内地名与景点') } },
  mapbox: { name: 'Mapbox', get hint() { return ui('海外区域名') } },
}

const fmt = (n: number) => n.toLocaleString('en-US')
const SKUS: Record<string, string> = {
  get nearby_pro() { return ui('附近景点搜索') },
  get text_search_pro() { return ui('按名字搜索') },
  get regeo() { return ui('逆地理编码') },
  get search() { return ui('地点搜索') },
  get geocode() { return ui('地理编码') },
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
  return ui('{0}月{1}日 {2}:{3} 重置', d.getMonth() + 1, d.getDate(), String(d.getHours()).padStart(2, '0'), String(d.getMinutes()).padStart(2, '0'))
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
  const out: { provider: string; name: string; hint: string; rows: any[] }[] = []
  for (const provider of Object.keys(PROVIDERS)) {
    const rows = [...merged.entries()]
      .filter(([, m]) => m.provider === provider)
      .map(([id, m]) => {
        const ratio = m.limit > 0 ? m.count / m.limit : 0
        const sku = SKUS[m.sku] ?? m.sku
        const period = m.periodType === 'day' ? ui('今日') : m.periodType === 'month' ? ui('本月') : m.period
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
    if (rows.length) out.push({ provider, ...PROVIDERS[provider], rows })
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
const keyInputs = new Map<KeyProv, HTMLInputElement>()
const { isLow: motionLow } = useMotion()

function setKeyInputRef(provider: KeyProv, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLInputElement) keyInputs.set(provider, el)
  else keyInputs.delete(provider)
}

async function focusPending() {
  const target = settingsFocus.value
  if (!target) return
  await nextTick()
  const input = keyInputs.get(target as KeyProv)
  if (!input) return
  const card = input.closest('.usage-group') as HTMLElement | null
  ;(card ?? input).scrollIntoView({ block: 'center', behavior: motionLow.value ? 'auto' : 'smooth' })
  input.focus({ preventScroll: true })
  clearSettingsFocus()
}

watch([settingsFocus, settingsFocusNonce], () => { void focusPending() })
const busy = reactive<Partial<Record<KeyProv, boolean>>>({})
const confirming = ref('')
const forms = reactive<Record<KeyProv, { account: string; key: string; secret: string }>>({
  google: { account: '', key: '', secret: '' },
  amap: { account: '', key: '', secret: '' },
  mapbox: { account: '', key: '', secret: '' },
})
const msgs = reactive<Record<string, { text: string; err: boolean }>>({})

const keyProviders = computed(() => keyStatus.value.map((k) => ({ ...k, ...PROVIDERS[k.provider] })))

// 密钥状态标签：未配置 / 账号数或尾号 / 签名密钥 / 来源
function keyTags(p: KeyStatus): string[] {
  if (p.source === 'none') return [ui('未配置')]
  const tags = [p.provider === 'google' ? ui('{0} 个账号', p.accounts.length) : `••••${p.accounts[0]?.tail ?? ''}`]
  if (p.provider === 'amap' && p.hasSecret) tags.push(ui('含签名密钥'))
  tags.push(p.source === 'env' ? ui('来自 .env') : ui('来自界面'))
  return tags
}

async function loadKeys() {
  try {
    const res = await fetch('/api/config/api-keys')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    keyStatus.value = (await res.json()).providers as KeyStatus[]
    keysError.value = false
    void focusPending()
  } catch {
    keysError.value = true
    clearSettingsFocus()
  }
}

// 密钥变动后同时刷新密钥列表与额度
const refreshAll = () => Promise.all([loadKeys(), load()])

async function errText(res: Response): Promise<string> {
  try {
    return (await res.json()).error || ui('请求失败（{0}）', res.status)
  } catch {
    return ui('请求失败（{0}）', res.status)
  }
}

// 保存后服务端会用这个密钥试 1 次，期间按钮显示「检查中…」，不能重复提交
async function save(p: KeyProv) {
  if (busy[p]) return
  const f = forms[p]
  const body: Record<string, string> = { key: f.key }
  if (p === 'google') body.account = f.account
  if (p === 'amap' && f.secret) body.secret = f.secret
  busy[p] = true
  delete msgs[p]
  try {
    const res = await fetch(`/api/config/api-keys/${p}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) {
      msgs[p] = { text: await errText(res), err: true }
      return
    }
    f.key = ''
    f.secret = ''
    f.account = ''
    const { check } = (await res.json()) as { check?: { status: 'ok' | 'rejected' | 'unknown'; message: string } }
    msgs[p] = { text: check?.message ?? ui('已保存'), err: check?.status === 'rejected' }
    await refreshAll()
    if (p === 'mapbox') void refreshMapboxToken()
  } catch {
    msgs[p] = { text: ui('网络错误，保存失败'), err: true }
  } finally {
    busy[p] = false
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
    msgs[p] = res.ok ? { text: ui('已删除'), err: false } : { text: await errText(res), err: true }
    if (res.ok) {
      await refreshAll()
      if (p === 'mapbox') void refreshMapboxToken()
    }
  } catch {
    msgs[p] = { text: ui('网络错误，删除失败'), err: true }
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

.settings-dialog .usage-group {
  margin-top: 10px;
  padding: 14px 16px;
  border-radius: var(--sd-r-card);
  background: rgb(from var(--ui-bg-accented) r g b / 0.5);
}

.settings-dialog .usage-provider {
  display: flex;
  align-items: center;
  margin-bottom: 14px;
}

.settings-dialog .provider-name {
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
}

.settings-dialog .usage-row + .usage-row {
  margin-top: 14px;
}

.settings-dialog .usage-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
}

.settings-dialog .usage-name {
  font-size: var(--sd-fs-body);
  color: var(--ui-text-highlighted);
}

.settings-dialog .usage-num {
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.settings-dialog .usage-num.is-warn {
  color: var(--sd-warn);
}

.settings-dialog .usage-num.is-full {
  color: var(--ui-error, #e5484d);
}

.settings-dialog .bar {
  height: 6px;
  border-radius: 3px;
  background: var(--ui-border-accented);
  overflow: hidden;
}

.settings-dialog .bar-fill {
  height: 100%;
  border-radius: 3px;
  background: var(--sd-ok);
  transition: width 0.3s ease;
}

.settings-dialog .bar-fill.is-warn {
  background: var(--sd-warn);
}

.settings-dialog .bar-fill.is-full {
  background: var(--ui-error, #e5484d);
}

.settings-dialog .keys {
  margin-top: 20px;
  border-top: 1px solid var(--ui-border);
}

.settings-dialog .key-head {
  gap: 0;
}

.settings-dialog .key-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  margin-right: 8px;
  border-radius: 50%;
  background: var(--ui-border-accented);
}

.settings-dialog .key-dot.on {
  background: var(--sd-ok);
}

.settings-dialog .key-tags {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-left: auto;
  padding-left: 12px;
}

.settings-dialog .key-tag {
  padding: 1px 8px;
  border-radius: 6px;
  background: var(--ui-bg);
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-cap);
}

/* 卡片内输入框用 --ui-bg，与卡片底色区分 */
.settings-dialog .usage-group .text-input {
  background: var(--ui-bg);
}

.settings-dialog .act-btn.quiet:hover {
  background: var(--ui-bg);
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

/* 「检查中…」与「保存」换字时宽度不变 */
.settings-dialog .key-save {
  min-width: 6em;
}

.settings-dialog .key-clear {
  margin-top: 8px;
}

html[data-motion='low'] .settings-dialog .bar-fill {
  transition: none;
}
</style>

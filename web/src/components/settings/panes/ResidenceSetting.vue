<template>
  <div class="row row-block">
    <span class="row-label">{{ ui('常驻地') }}</span><HelpTip :text="[ui('仅用于判断照片是否为外地拍摄（如自动识别多日旅行时限定在常驻地以外），不在界面其他位置显示'), ui('未手动设置时，自动取拍摄天数最多的城市；支持添加多个（如曾居住于多个城市）')]" />
    <p v-if="loadError" class="desc is-error">
      {{ ui('读取失败：{0}，', loadError) }}<button type="button" class="res-link" @click="load">{{ ui('点击重试') }}</button>
    </p>
    <template v-else-if="state">
      <!-- 已选常驻地 -->
      <div class="res-chips" role="list" :aria-label="ui('已设置的常驻地')">
        <span v-if="state.mode === 'auto' && state.cities.length" v-tooltip.bottom="ui('由图库自动推断；添加或移除城市后会转为手动设置')"
          class="res-auto">{{ ui('自动') }}</span>
        <span v-for="c in state.cities" :key="c" class="res-chip" :class="{ 'is-ghost': !daysByCity.has(c) }" role="listitem">
          <span class="res-name">{{ c }}</span><span class="res-days">{{ daysLabel(c) }}</span>
          <button v-if="state.mode === 'manual'" type="button" class="res-remove"
            :aria-label="ui('移除 {0}', c)" :disabled="busy" @click="save(state.cities.filter((x) => x !== c), ui('已移除 {0}', c))">
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2"
              stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </span>
        <span v-if="!state.cities.length" class="res-none">{{ ui('暂无常驻地') }}</span>
      </div>

      <div class="res-status">
        <p class="desc">
          <template v-if="state.mode === 'auto'">
            {{ state.inferred ? ui('自动推断：拍照天数最多的城市') : ui('图库中暂无同时包含城市和拍摄日期的照片，暂无法推断常驻地') }}
          </template>
          <template v-else>
            {{ ui('手动设置') }}<template v-if="state.inferred">{{ ui('，自动推断的是 {0}', state.inferred.city) }}</template>
          </template>
        </p>
        <button v-if="state.mode === 'manual'" v-tooltip="ui('放弃手动设置，改回自动推断')" type="button" class="act-btn quiet res-restore"
          :disabled="busy" @click="save(null)">{{ ui('恢复自动') }}</button>
      </div>

      <!-- 高频城市：点一下直接加入 -->
      <div v-if="quickPicks.length" class="res-quick" role="group" :aria-label="ui('常去的城市')">
        <span class="res-quick-label">{{ ui('常去的城市') }}</span>
        <button v-for="c in quickPicks" :key="c.city" v-tooltip="ui('添加 {0}（{1} 天 · {2} 张）', c.city, c.days, c.photos)" type="button"
          class="res-pick" :aria-label="ui('添加 {0}，拍照 {1} 天', c.city, c.days)" :disabled="busy" @click="addCity(c.city)">
          <span class="res-plus" aria-hidden="true">+</span><span>{{ c.city }}</span><span class="res-days">{{ ui('{0}天', c.days) }}</span>
        </button>
      </div>

      <!-- 搜索添加：自定义下拉（combobox + listbox） -->
      <form class="res-add" autocomplete="off" @submit.prevent="add">
        <input ref="inputRef" v-model="draft" class="text-input" type="text" role="combobox" :placeholder="ui('搜索图库城市，或输入新城市名')"
          spellcheck="false" autocomplete="off" :aria-label="ui('添加常驻城市')" aria-autocomplete="list" aria-haspopup="listbox"
          :aria-expanded="open" :aria-controls="listId" :aria-activedescendant="active >= 0 ? optId(active) : undefined"
          :aria-busy="busy" :readonly="busy" @focus="openList" @click="openList" @input="onInput" @keydown="onKeydown"
          @blur="closeList" />
        <button type="submit" class="act-btn res-submit" :disabled="busy || !draft.trim()">{{ ui('添加') }}</button>
      </form>

      <Teleport defer to=".sd-main">
        <div v-if="open" ref="popRef" class="res-pop" @mousedown.prevent>
          <ul :id="listId" class="res-list" role="listbox" :aria-label="ui('候选城市')">
            <li v-for="(it, i) in items" :id="optId(i)" :key="it.kind + it.city" class="res-opt" :class="{ 'is-active': i === active, 'is-new': it.kind === 'new' }"
              role="option" :aria-selected="i === active" @pointermove="active = i" @click="choose(it)">
              <template v-if="it.kind === 'city'">
                <span class="res-opt-city">{{ it.city }}</span>
                <span class="res-opt-meta">{{ ui('{0} 天 · {1} 张', it.days, it.photos) }}</span>
              </template>
              <template v-else>
                <span class="res-opt-city">{{ ui('添加 “{0}”', it.city) }}</span>
                <span class="res-opt-meta">{{ ui('图库里没有') }}</span>
              </template>
            </li>
            <li v-if="hint" class="res-hint" role="presentation">{{ hint }}</li>
          </ul>
        </div>
      </Teleport>

      <p v-if="statusText" class="desc res-msg" :class="{ 'is-error': msgError && !busy }" :role="msgError && !busy ? 'alert' : 'status'">
        {{ statusText }}
      </p>
    </template>
    <p v-else class="desc">{{ ui('加载中…') }}</p>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { autoUpdate, computePosition, flip, hide, offset, size } from '@floating-ui/dom'
import HelpTip from '../HelpTip.vue'

type CityDays = { city: string; days: number; photos: number }
type Residence = { mode: 'auto' | 'manual'; cities: string[]; inferred: CityDays | null; candidates: CityDays[] }
type Item = ({ kind: 'city' } & CityDays) | { kind: 'new'; city: string }

const MAX_CITIES = 20 // 与后端上限一致
const QUICK_COUNT = 6
const LIST_MAX_H = 220

const state = ref<Residence | null>(null)
const loadError = ref('')
const busy = ref(false)
const draft = ref('')
const msg = ref('')
const msgError = ref(false)
let msgTimer: ReturnType<typeof setTimeout> | undefined

const daysByCity = computed(() => new Map((state.value?.candidates ?? []).map((c) => [c.city, c.days])))
// 候选：图库里的城市（已按拍照天数降序），去掉已经是常驻地的
const options = computed(() => (state.value?.candidates ?? []).filter((c) => !state.value!.cities.includes(c.city)))
const quickPicks = computed(() => options.value.slice(0, QUICK_COUNT))

const statusText = computed(() => (busy.value ? ui('保存中…') : msg.value))

function daysLabel(city: string): string {
  const d = daysByCity.value.get(city)
  return d ? ui('{0} 天', d) : ui('图库里没有')
}

function setMsg(text: string, isError = false) {
  clearTimeout(msgTimer)
  msg.value = text
  msgError.value = isError
  // 成功提示几秒后自动淡出，错误提示保留到下一次操作
  if (text && !isError) msgTimer = setTimeout(() => (msg.value = ''), 3500)
}

async function load() {
  try {
    const res = await fetch('/api/config/residence')
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    state.value = data
    loadError.value = ''
  } catch (e: any) {
    loadError.value = e?.message || String(e)
  }
}

async function save(cities: string[] | null, okMsg = ui('已保存')) {
  busy.value = true
  setMsg('')
  try {
    const res = await fetch('/api/config/residence', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cities }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    state.value = data
    setMsg(data.mode === 'auto' ? ui('已恢复自动推断') : okMsg)
    return true
  } catch (e: any) {
    setMsg(ui('保存失败：{0}', e?.message || e), true)
    return false
  } finally {
    busy.value = false
  }
}

// 自动模式下添加 = 在推断出的城市之外再加一个，转为手动设置
async function addCity(raw: string): Promise<boolean> {
  const city = raw.trim()
  if (!city || !state.value || busy.value) return false
  if (state.value.cities.includes(city)) {
    setMsg(ui('{0} 已经是常驻地', city))
    return true
  }
  if (state.value.cities.length >= MAX_CITIES) {
    setMsg(ui('常驻地最多 {0} 个', MAX_CITIES), true)
    return false
  }
  return save([...state.value.cities, city], ui('已添加 {0}', city))
}

/* ---------- 搜索下拉 ---------- */
let uid = 0
const listId = `res-list-${Date.now().toString(36)}-${++uid}`
const optId = (i: number) => `${listId}-o${i}`

const inputRef = ref<HTMLInputElement>()
const popRef = ref<HTMLElement>()
const open = ref(false)
const active = ref(-1)

const query = computed(() => draft.value.trim())

// 图库里所有城市（含已选）里与输入完全相同（不分大小写）的那个：输入它时不再给「添加 xxx」
const exact = computed(() => {
  const q = query.value.toLowerCase()
  if (!q || !state.value) return null
  return (
    state.value.candidates.find((c) => c.city.toLowerCase() === q)?.city ??
    state.value.cities.find((c) => c.toLowerCase() === q) ??
    null
  )
})

const items = computed<Item[]>(() => {
  const q = query.value.toLowerCase()
  const list: Item[] = options.value.filter((c) => !q || c.city.toLowerCase().includes(q)).map((c) => ({ kind: 'city', ...c }))
  if (q && !exact.value) list.push({ kind: 'new', city: query.value })
  return list
})

const hint = computed(() => {
  if (!state.value) return ''
  if (exact.value && state.value.cities.includes(exact.value)) return ui('{0} 已经是常驻地', exact.value)
  if (!items.value.length) return ui('图库里没有更多城市了，可以直接输入添加')
  return ''
})

function openList() {
  if (busy.value) return
  open.value = true
  // 已有输入时重新展开，同样默认高亮第一项
  if (active.value < 0 && query.value && items.value.length) active.value = 0
}
function closeList() {
  open.value = false
  active.value = -1
}

function onInput() {
  open.value = true
  // 输入后默认高亮第一项，直接回车即可；清空输入则回到无高亮
  active.value = query.value && items.value.length ? 0 : -1
}

function move(step: 1 | -1) {
  const n = items.value.length
  if (!n) return
  active.value = active.value < 0 ? (step > 0 ? 0 : n - 1) : (active.value + step + n) % n
}

function onKeydown(e: KeyboardEvent) {
  // 输入法组字中，方向键 / 回车属于输入法
  if (e.isComposing || e.keyCode === 229) return
  switch (e.key) {
    case 'ArrowDown':
    case 'ArrowUp':
      e.preventDefault()
      if (!open.value) openList()
      else move(e.key === 'ArrowDown' ? 1 : -1)
      break
    case 'Enter':
      // 有高亮项时选中它；否则交给表单提交（添加输入的原文）
      if (open.value && active.value >= 0 && items.value[active.value]) {
        e.preventDefault()
        choose(items.value[active.value])
      }
      break
    case 'Escape':
      // 下拉展开时 Esc 只收起它，不让设置对话框跟着关闭
      if (open.value) {
        e.preventDefault()
        e.stopPropagation()
        closeList()
      }
      break
  }
}

async function choose(it: Item) {
  if (await addCity(it.city)) {
    draft.value = ''
    closeList()
  }
}

async function add() {
  const typed = query.value
  if (!typed || !state.value) return
  // 与图库里的城市只差大小写时，用图库里的写法（后端按完全匹配判断）
  if (await addCity(exact.value ?? typed)) {
    draft.value = ''
    closeList()
  }
}

// 高亮项自动滚入列表可视范围
watch(active, async (i) => {
  if (i < 0) return
  await nextTick()
  const el = document.getElementById(optId(i))
  const pop = popRef.value
  if (!el || !pop) return
  if (el.offsetTop < pop.scrollTop) pop.scrollTop = el.offsetTop
  else if (el.offsetTop + el.offsetHeight > pop.scrollTop + pop.clientHeight) pop.scrollTop = el.offsetTop + el.offsetHeight - pop.clientHeight
})

// 浮层挂在设置内容区（脱离会裁切它的滚动容器），用 fixed 定位贴着输入框：下方放不下时翻到上方
async function place() {
  const anchor = inputRef.value
  const pop = popRef.value
  if (!anchor || !pop) return
  const { x, y, middlewareData } = await computePosition(anchor, pop, {
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [
      offset(4),
      flip({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight, rects, elements }) {
          Object.assign(elements.floating.style, {
            width: `${rects.reference.width}px`,
            maxHeight: `${Math.max(96, Math.min(LIST_MAX_H, availableHeight))}px`,
          })
        },
      }),
      hide(),
    ],
  })
  Object.assign(pop.style, {
    left: `${x}px`,
    top: `${y}px`,
    visibility: middlewareData.hide?.referenceHidden ? 'hidden' : 'visible',
  })
}

let stopFloat: (() => void) | undefined
watch(open, async (v) => {
  stopFloat?.()
  stopFloat = undefined
  if (!v) return
  await nextTick()
  if (inputRef.value && popRef.value) stopFloat = autoUpdate(inputRef.value, popRef.value, place)
})
// 列表高度随过滤结果变化，重新量一次
watch(items, async () => {
  if (!open.value) return
  await nextTick()
  place()
})

onMounted(load)
onBeforeUnmount(() => {
  stopFloat?.()
  clearTimeout(msgTimer)
})
</script>

<style scoped>
.res-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.res-auto {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 10px;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: default;
}

.res-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 4px 0 11px;
  border-radius: 8px;
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
}

.res-chip:not(:has(.res-remove)) {
  padding-right: 11px;
}

/* 图库里没有的城市：虚线外框 + 淡一档，提示它不会匹配到任何照片 */
.res-chip.is-ghost {
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--ui-border-accented);
  border-radius: 8px;
}

.res-chip.is-ghost .res-name {
  color: var(--ui-text-muted);
}

.res-name {
  font-family: var(--sd-font);
}

.res-days {
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
}

.res-none {
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
}

.res-remove {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

/* 视觉 22px，可点区域扩到 32px */
.res-remove::after {
  content: '';
  position: absolute;
  inset: -5px;
}

.res-remove:hover:not(:disabled) {
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
}

.res-remove:disabled,
.res-pick:disabled,
.res-restore:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.res-status {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
}

.res-status .desc {
  min-width: 0;
}

.res-restore {
  flex-shrink: 0;
  min-height: 32px;
  font-size: var(--sd-fs-body);
}

.res-quick {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
}

.res-quick-label {
  margin-right: 2px;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
}

.res-pick {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  box-sizing: border-box;
  height: 32px;
  padding: 0 11px 0 9px;
  border: 1px dashed var(--ui-border-accented);
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.res-plus {
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-name);
}

.res-pick:hover:not(:disabled) {
  border-style: solid;
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.res-add {
  display: flex;
  gap: 6px;
  margin-top: 10px;
}

.res-add .text-input {
  height: 32px;
  margin-top: 0;
  flex: 1;
  font-family: var(--sd-font);
}

.res-submit {
  min-height: 32px;
}

.res-msg {
  min-height: 1.4em;
}

.res-link {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

.res-chips :focus-visible,
.res-quick :focus-visible,
.res-status :focus-visible,
.res-submit:focus-visible,
.res-add .text-input:focus-visible,
.res-link:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.res-remove:focus-visible {
  outline-offset: 0;
}

/* 下拉浮层（挂在设置内容区里，fixed 定位，不受滚动容器裁切） */
.res-pop {
  position: fixed;
  z-index: 30;
  left: 0;
  top: 0;
  box-sizing: border-box;
  overflow-y: auto;
  overscroll-behavior: contain;
  max-height: 220px;
  padding: 4px;
  border: 1px solid var(--ui-border-accented);
  border-radius: var(--sd-r-card);
  background: var(--ui-bg);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16), 0 2px 6px rgba(0, 0, 0, 0.08);
  font-family: var(--sd-font);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-border-accented) transparent;
  animation: res-pop-in 0.12s ease;
}

html.dark .res-pop {
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5), 0 2px 6px rgba(0, 0, 0, 0.3);
}

.res-pop::-webkit-scrollbar {
  width: 6px;
}

.res-pop::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: var(--ui-border-accented);
}

.res-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.res-opt {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  cursor: pointer;
}

.res-opt.is-active {
  background: var(--ui-bg-accented);
}

.res-opt-city {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.res-opt-meta {
  flex-shrink: 0;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
}

/* 「添加 xxx」与图库城市之间用细线隔开 */
.res-opt.is-new {
  margin-top: 4px;
  position: relative;
}

.res-opt.is-new:not(:first-child)::before {
  content: '';
  position: absolute;
  left: 6px;
  right: 6px;
  top: -3px;
  border-top: 1px solid var(--ui-border);
}

.res-hint {
  padding: 8px 10px;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
}

@keyframes res-pop-in {
  from {
    opacity: 0;
    transform: translateY(-3px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

html[data-motion='low'] .res-pop {
  animation: none;
}

html[data-motion='low'] .res-remove,
html[data-motion='low'] .res-pick {
  transition: none;
}
</style>

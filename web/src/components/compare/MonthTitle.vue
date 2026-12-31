<template>
  <div ref="root" class="month-title" :class="{ up: open }">
    <h3 :class="{ marked }">
      <button v-if="total > 1" ref="btn" type="button" aria-haspopup="dialog" :aria-expanded="open" @click="open = !open">
        {{ name }}<span class="n">{{ ui('{0} 组', count) }}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true" :class="{ show: pinned || marked || open }"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <template v-else>{{ name }}<span class="n">{{ ui('{0} 组', count) }}</span></template>
    </h3>
    <div v-if="open" ref="pop" class="pop" role="dialog" :aria-label="ui('按月跳转')" :style="[place, { '--cols': cols }]">
      <template v-for="y in years" :key="y.key">
        <div v-if="y.key" class="year" role="group" :aria-label="ui('{0} 年', y.key)">
          <span>{{ y.key }}</span>
          <div>
            <button v-for="m in y.months" :key="m" type="button" :aria-current="m === month || undefined" @click="pick(m)">{{ monthText(Number(m.slice(5))) }}</button>
          </div>
        </div>
        <button v-else type="button" :aria-current="!month || undefined" @click="pick('')">{{ ui('无拍摄日期') }}</button>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 月份标题：滚动时停在照片上方，点开选有结果的年月。只有一个月时没有别处可去，就是普通标题 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { ui } from '../../composables/uiText'
import { monthText } from '../../utils/yearBook'

const props = defineProps<{
  month: string
  name: string
  count: number
  /** 有结果的年月，没有拍摄日期的键是空的 */
  years: { key: string; months: string[] }[]
  /** 正停在顶上 */
  pinned: boolean
  /** 刚跳到这里，但下面的内容不够，标题到不了顶上 */
  marked: boolean
}>()
const emit = defineEmits<{ jump: [month: string] }>()

const total = computed(() => props.years.reduce((n, y) => n + y.months.length, 0))
/** 面板一行放几个月：最多 6 个，月份少时面板跟着变窄 */
const cols = computed(() => Math.min(6, Math.max(...props.years.map((y) => y.months.length))))
const root = ref<HTMLElement | null>(null)
const btn = ref<HTMLElement | null>(null)
const pop = ref<HTMLElement | null>(null)
const open = ref(false)
const place = ref<Record<string, string>>({})
usePopoverDismiss(open, root, btn)

// 固定在窗口上，不撑高列表；下面放不下就放到标题上面
let top = 0
function onScroll(e: Event) {
  if (!root.value?.contains(e.target as Node) && Math.abs(btn.value!.getBoundingClientRect().top - top) > 8) open.value = false
}
const close = () => { open.value = false }
function listen(on: boolean) {
  const act = on ? 'addEventListener' : 'removeEventListener'
  document[act]('scroll', onScroll, true)
  window[act]('resize', close)
}
watch(open, async (on) => {
  listen(on)
  if (!on) return
  const r = btn.value!.getBoundingClientRect()
  top = r.top
  place.value = { left: `${r.left}px`, top: `${r.bottom + 6}px` }
  await nextTick()
  const h = pop.value?.offsetHeight ?? 0
  if (r.bottom + 6 + h > window.innerHeight - 12) place.value = { left: `${r.left}px`, top: `${Math.max(12, r.top - 6 - h)}px` }
})
onBeforeUnmount(() => listen(false))

function pick(month: string) {
  open.value = false
  emit('jump', month)
}
defineExpose({ focus: () => btn.value?.focus({ preventScroll: true }) })
</script>

<style scoped>
.month-title {
  position: sticky;
  /* 多盖住 1px：页面缩放时上边会漏出一线照片 */
  top: -1px;
  z-index: 2;
  margin: 0 -10px;
  padding: 10px 0 3px;
  background: var(--gray-bg);
}

/* 面板要盖住下面几个月的标题 */
.month-title.up { z-index: 4; }

h3 {
  display: flex;
  align-items: baseline;
  gap: 10px;
  width: fit-content;
  margin: 0;
  padding: 0 10px;
  border-radius: 9px;
  color: var(--p-text);
  font-size: var(--pf-main, 20px);
  font-weight: 600;
  line-height: 36px;
  transition: background-color 0.2s ease;
}

h3:has(button) { padding: 0; }
h3.marked { background: var(--sg-accent-soft); color: var(--gold); }

button {
  border: 0;
  border-radius: 9px;
  background: none;
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}

button:hover,
button[aria-expanded='true'] { background: color-mix(in srgb, var(--p-text) 8%, transparent); }
button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: -2px; }

h3 button {
  display: inline-flex;
  align-items: baseline;
  gap: 10px;
  height: 36px;
  padding: 0 10px;
}

.n { color: var(--p-muted); font-size: var(--pf-sub, 14px); font-weight: 400; font-variant-numeric: tabular-nums; }

/* 只有顶上那个一直显示箭头，其余的指到才显示 */
svg {
  align-self: center;
  width: 16px;
  height: 16px;
  fill: none;
  stroke: var(--p-muted);
  stroke-width: 2.4;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0;
  transition: transform 0.15s, opacity 0.15s;
}

svg.show,
button:hover svg,
button:focus-visible svg { opacity: 1; }
button[aria-expanded='true'] svg { transform: rotate(180deg); }

.pop {
  position: fixed;
  box-sizing: border-box;
  display: grid;
  justify-items: start;
  gap: 2px;
  max-width: calc(100vw - var(--nav-w) - 28px);
  max-height: calc(100vh - 140px);
  padding: 10px 12px;
  overflow-y: auto;
  scrollbar-width: thin;
  border: 1px solid color-mix(in srgb, var(--p-text) 13%, transparent);
  border-radius: 12px;
  background: var(--panel-bg);
  box-shadow: 0 20px 60px rgb(0 0 0 / 28%);
  color: var(--p-text);
}

html.dark .pop { box-shadow: 0 20px 60px #000000a6; }

.year { display: grid; grid-template-columns: 62px minmax(0, 1fr); }
.year > span { padding-left: 12px; color: var(--p-muted); font-size: var(--pf-btn, 16px); line-height: 38px; font-variant-numeric: tabular-nums; }
.year > div { display: grid; grid-template-columns: repeat(var(--cols), 62px); }
.pop button { height: 38px; padding: 0 12px; border-radius: 8px; font-size: var(--pf-btn, 16px); font-variant-numeric: tabular-nums; }
.year button { padding: 0; }
.pop [aria-current] { background: var(--sg-accent-soft); color: var(--gold); }

@media (max-width: 1024px), (pointer: coarse) {
  h3 button, .pop button { height: 44px; }
  .year > span { line-height: 44px; }
}

@media (max-width: 740px) {
  .year > div { grid-template-columns: repeat(3, 62px); }
}

html[data-motion='low'] h3, html[data-motion='low'] svg { transition: none; }
</style>

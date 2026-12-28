<template>
  <div ref="root" class="cl" :class="{ 'cl-fixed': fixed }" role="group" :aria-label="listLabel">
    <p v-if="!rows.length" class="cl-empty">{{ emptyText }}</p>
    <div v-for="row in rows" :key="row.key" class="cl-line" :style="row.depth ? { paddingLeft: `${row.depth * 20}px` } : undefined">
      <template v-if="tree">
        <button
          v-if="row.hasChildren"
          type="button"
          class="cl-caret"
          :aria-expanded="!!row.open"
          :aria-label="`${ui(row.open ? '折叠' : '展开')} ${row.label}`"
          @click="emit('toggle-open', row.key)"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" :class="{ open: row.open }"><path d="M9 6l6 6-6 6" /></svg>
        </button>
        <span v-else class="cl-caret-gap"></span>
      </template>

      <!-- 点名字 = 展开 / 打开；勾选只通过行首的复选框 -->
      <div v-if="row.activate" class="cl-row" :class="{ dim: isDimRow(row), on: row.state === 'checked', opened: row.opened }">
        <input
          type="checkbox"
          class="cl-input"
          :checked="row.state === 'checked'"
          :indeterminate="row.state === 'mixed'"
          :aria-checked="row.state === 'mixed' ? 'mixed' : row.state === 'checked'"
          :aria-label="row.label"
          :disabled="isDimRow(row)"
          @change="onChange($event, row)"
          @keydown="onKey($event, row)"
        />
        <button
          type="button"
          class="cl-open"
          tabindex="-1"
          :aria-current="row.opened ? 'true' : undefined"
          :aria-expanded="row.hasChildren ? !!row.open : undefined"
          @click="emit('activate', row.key)"
        >
          <span class="cl-text">
            <span class="cl-name" v-tooltip.overflow="row.label">{{ row.label }}</span>
          </span>
          <span class="cl-n">{{ row.count }}</span>
          <svg v-if="row.chevron" class="cl-chev" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>

      <!-- 末级与搜索结果：点整行就是勾选 -->
      <label v-else class="cl-row" :class="{ dim: isDimRow(row), on: row.state === 'checked' }">
        <input
          type="checkbox"
          class="cl-input"
          :checked="row.state === 'checked'"
          :indeterminate="row.state === 'mixed'"
          :aria-checked="row.state === 'mixed' ? 'mixed' : row.state === 'checked'"
          :disabled="isDimRow(row)"
          @change="onChange($event, row)"
          @keydown="onKey($event, row)"
        />
        <span class="cl-text">
          <span v-if="row.pathPrefix" class="cl-path">{{ row.pathPrefix }}</span>
          <span class="cl-name" v-tooltip.overflow="row.pathPrefix ? `${row.pathPrefix}${row.label}` : row.label">{{ row.label }}</span>
          <span v-if="row.sub" class="cl-sub">{{ row.sub }}</span>
        </span>
        <span class="cl-n">{{ row.count }}</span>
      </label>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
/**
 * 带数量的多选列表（全应用唯一实现）：地点、器材、地点组都用它，两列分级浏览（CheckBrowser）也由它渲染每一列。
 * 平铺与树形只差展开箭头和缩进；行样式、悬停、选中、0 张处理、键盘与读屏全部一致。
 * 勾选状态完全由 rows 给出（已勾 / 半选 / 未勾），本组件只上报点击，不自己改状态。
 * 点名字的含义由行决定：activate 行是「展开 / 打开」（勾选只通过复选框），其余行点整行就是勾选。
 * 键盘：Tab 进入，空格勾选，回车展开 / 打开，上下方向键在行间移动，左右方向键收起 / 展开（或打开右列）。
 */
import { nextTick, ref } from 'vue'
import { isDimRow, type CheckRow } from '../../../utils/checkList'

const props = defineProps<{
  rows: CheckRow[]
  /** 树形：每行前留出展开箭头位 */
  tree?: boolean
  listLabel: string
  emptyText: string
  /** 固定高度（高度由 --cl-h 决定，默认 300px，内容多了滚动）；不固定则随内容、最高 270px */
  fixed?: boolean
}>()

const emit = defineEmits<{
  (e: 'toggle', key: string): void
  (e: 'toggle-open', key: string): void
  (e: 'activate', key: string): void
}>()

const root = ref<HTMLElement | null>(null)

function onChange(e: Event, row: CheckRow) {
  const el = e.target as HTMLInputElement
  emit('toggle', row.key)
  // 状态以 rows 为准：点击后浏览器自己翻转的勾选态，等父级更新后再对齐一次
  nextTick(() => {
    const cur = props.rows.find((r) => r.key === row.key)
    if (!cur) return
    el.checked = cur.state === 'checked'
    el.indeterminate = cur.state === 'mixed'
  })
}

function onKey(e: KeyboardEvent, row: CheckRow) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const inputs = Array.from(root.value?.querySelectorAll<HTMLInputElement>('.cl-input:not(:disabled)') ?? [])
    const i = inputs.indexOf(e.target as HTMLInputElement)
    const next = inputs[i + (e.key === 'ArrowDown' ? 1 : -1)]
    if (next) {
      e.preventDefault()
      next.focus()
    }
  } else if (row.activate && e.key === 'Enter') {
    e.preventDefault()
    emit('activate', row.key)
  } else if (e.key === 'ArrowRight') {
    if (row.hasChildren && !row.open) {
      e.preventDefault()
      emit('toggle-open', row.key)
    } else if (row.activate && row.chevron && !row.opened) {
      e.preventDefault()
      emit('activate', row.key)
    }
  } else if (e.key === 'ArrowLeft' && row.hasChildren && row.open) {
    e.preventDefault()
    emit('toggle-open', row.key)
  }
}
</script>

<style scoped>
.cl {
  min-width: 0;
  max-height: 270px;
  overflow-x: hidden;
  overflow-y: auto;
  display: grid;
  gap: 2px;
  align-content: start;
  padding-right: 4px;
  overscroll-behavior: contain;
}

.cl.cl-fixed {
  box-sizing: border-box;
  height: var(--cl-h, 300px);
  max-height: none;
}

.cl-line {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 2px;
}

.cl-caret {
  flex: none;
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 5px;
  cursor: pointer;
}

.cl-caret:hover {
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
}

.cl-caret svg {
  transition: transform 0.14s ease;
}

.cl-caret svg.open {
  transform: rotate(90deg);
}

.cl-caret-gap {
  flex: none;
  width: 24px;
}

.cl-row {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 0 6px;
  font-size: 13px;
  color: var(--p-text);
  border-radius: 6px;
  cursor: pointer;
}

.cl-row:hover:not(.dim) {
  background: color-mix(in srgb, var(--p-text) 5%, transparent);
}

.cl-row.on {
  background: color-mix(in srgb, var(--sg-accent) 9%, transparent);
}

.cl-row.on:hover {
  background: color-mix(in srgb, var(--sg-accent) 14%, transparent);
}

.cl-row.opened {
  background: color-mix(in srgb, var(--p-text) 8%, transparent);
}

.cl-row.opened:hover:not(.dim) {
  background: color-mix(in srgb, var(--p-text) 8%, transparent);
}

.cl-row.dim {
  opacity: 0.42;
  cursor: default;
}

.cl-input {
  flex: none;
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--sg-accent);
}

html.dark .cl-input {
  color-scheme: dark;
}

.cl-input:focus-visible,
.cl-caret:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.cl-open {
  flex: 1;
  min-width: 0;
  align-self: stretch;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  font: inherit;
  color: inherit;
  text-align: left;
  background: none;
  border: none;
  cursor: pointer;
}

.cl-row.dim .cl-open {
  cursor: default;
}

.cl-chev {
  flex: none;
  margin-right: -2px;
  color: var(--p-muted);
}

.cl-row.opened .cl-chev {
  color: var(--p-text);
}

.cl-path {
  flex: none;
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--p-muted);
}

.cl-text {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.cl-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-sub {
  flex: none;
  font-size: 12px;
  color: var(--p-muted);
}

.cl-n {
  flex: none;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.cl-empty {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}

html[data-motion='low'] .cl-caret svg {
  transition: none;
}
</style>

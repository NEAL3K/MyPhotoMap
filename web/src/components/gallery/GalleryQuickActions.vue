<template>
  <Transition name="qa">
    <div v-if="show" class="qa" role="toolbar" :aria-label="ui('画廊工具')">
      <button type="button" class="qa-btn" :class="{ active: filterOpen || filterCount > 0 }"
        v-tooltip.bottom="ui('筛选')" :aria-label="filterLabel(filterCount)"
        :aria-expanded="filterOpen" @click="emit('filter')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <span v-if="filterCount" class="qa-count" aria-hidden="true">{{ filterCount }}</span>
      </button>
      <button type="button" class="qa-btn" :class="{ active: selectMode }" :disabled="selectDisabled"
        v-tooltip.bottom="selectMode ? ui('退出选择') : ui('选择')" :aria-label="selectMode ? ui('退出选择') : ui('选择')"
        :aria-pressed="selectMode" @click="emit('select')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path v-if="selectMode" d="M8.5 12.3l2.5 2.5 4.5-5" />
        </svg>
      </button>
      <button type="button" class="qa-btn" v-tooltip.bottom="sortAscending ? ui('时间正序') : ui('时间倒序')"
        :aria-label="sortAscending ? ui('时间正序') : ui('时间倒序')" @click="emit('sort')">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path v-if="sortAscending" d="M12 19V5M5 12l7-7 7 7" />
          <path v-else d="M12 5v14M19 12l-7 7-7-7" />
        </svg>
      </button>
      <RouterLink to="/gallery/compare" class="qa-btn" v-tooltip.bottom="ui('对照照片')" :aria-label="ui('对照照片')">
        <CompareIcon />
      </RouterLink>
      <RouterLink to="/gallery/trash" class="qa-btn" v-tooltip.bottom="ui('垃圾桶')" :aria-label="trashLabel(trashCount)">
        <TrashIcon />
        <span v-if="trashCount" class="qa-count" aria-hidden="true">{{ trashCount }}</span>
      </RouterLink>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { ui, filterLabel, trashLabel } from '../../composables/uiText'
import { RouterLink } from 'vue-router'
import CompareIcon from '../compare/CompareIcon.vue'
import TrashIcon from '../trash/TrashIcon.vue'

/** 画廊工具栏滚出屏幕后固定在右上角的筛选、选择、排序、对照照片、垃圾桶。位置由画廊页的 --qa-top / --qa-right 决定 */
defineProps<{
  show: boolean
  filterOpen: boolean
  filterCount: number
  selectMode: boolean
  selectDisabled: boolean
  sortAscending: boolean
  trashCount: number
}>()

const emit = defineEmits<{ (e: 'filter'): void; (e: 'select'): void; (e: 'sort'): void }>()
</script>

<style scoped>
.qa {
  position: fixed;
  top: var(--qa-top);
  /* 查看器锁定滚动期间让出滚动条的宽度，见 useScrollLock */
  right: calc(var(--qa-right) + var(--scroll-lock-w, 0px));
  z-index: 26;
  display: flex;
  gap: 8px;
}

.qa-btn {
  position: relative;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid var(--g-border);
  border-radius: 50%;
  background: var(--g-panel-solid);
  color: var(--g-text);
  box-shadow: var(--g-shadow);
  cursor: pointer;
  transition: border-color 0.2s, color 0.2s, transform 0.15s;
}

.qa-btn svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.qa-btn:hover:not(:disabled),
.qa-btn.active {
  border-color: var(--g-accent);
  color: var(--g-accent);
}

.qa-btn:active:not(:disabled) {
  transform: scale(0.94);
}

.qa-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.qa-btn:focus-visible {
  outline: 2px solid var(--g-accent);
  outline-offset: 2px;
}

.qa-count {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--g-accent);
  color: var(--g-bg);
  font-family: var(--font-kaiti);
  font-size: 11px;
  line-height: 16px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.qa-enter-active,
.qa-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.qa-enter-from,
.qa-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

:global(html[data-motion='low'] .qa-enter-active),
:global(html[data-motion='low'] .qa-leave-active) {
  transition: none;
}
</style>

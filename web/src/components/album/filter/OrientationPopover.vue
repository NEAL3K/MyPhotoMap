<template>
  <div class="or">
    <div class="or-head">
      <span class="or-title">构图</span>
      <button type="button" class="or-clear" :style="hasOrient ? undefined : { visibility: 'hidden' }" :tabindex="hasOrient ? 0 : -1" @click="clearOrient">清空</button>
    </div>

    <div class="or-grid" role="group" aria-label="选择构图方向">
      <button
        v-for="o in options"
        :key="o.key"
        type="button"
        class="or-btn"
        :class="{ active: isActive(o.key), dim: o.count === 0 && !isActive(o.key) }"
        :disabled="o.count === 0 && !isActive(o.key)"
        :aria-pressed="isActive(o.key)"
        @click="toggle(o.key)"
      >
        <span class="or-icon-box" aria-hidden="true">
          <svg v-if="o.key === 'landscape'" viewBox="0 0 36 28" width="36" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
            <rect x="3" y="6" width="30" height="16" rx="3" />
          </svg>
          <svg v-else-if="o.key === 'portrait'" viewBox="0 0 28 36" width="28" height="36" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
            <rect x="6" y="3" width="16" height="30" rx="3" />
          </svg>
          <svg v-else viewBox="0 0 30 30" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
            <rect x="5" y="5" width="20" height="20" rx="3" />
          </svg>
        </span>
        <span class="or-label">{{ o.label }}</span>
        <span class="or-n">{{ o.count }}</span>
      </button>
    </div>

    <p class="or-tip">按转正后的宽高比判定：&gt;1.05 为横，&lt;0.95 为竖，其余为方。</p>
  </div>
</template>

<script setup lang="ts">
/**
 * 构图编辑浮层：横、竖、方三个比例线条图形按钮，可多选，0 张变灰不可选。
 */
import { computed } from 'vue'
import type { OrientationKey, PhotoFilter } from '../../../utils/suggestionsApi'

const props = defineProps<{
  filter: PhotoFilter
  options: { key: OrientationKey; label: string; count: number }[]
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const hasOrient = computed(() => !!props.filter.orientations?.length)
const isActive = (k: OrientationKey) => !!props.filter.orientations?.includes(k)

function toggle(k: OrientationKey) {
  const cur = props.filter.orientations ?? []
  const nextArr = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k]
  const next: PhotoFilter = { ...props.filter }
  if (nextArr.length) next.orientations = nextArr
  else delete next.orientations
  emit('change', next)
}

function clearOrient() {
  const next: PhotoFilter = { ...props.filter }
  delete next.orientations
  emit('change', next)
}
</script>

<style scoped>
.or {
  width: min(320px, calc(100vw - 48px));
  display: grid;
  gap: 12px;
}

.or-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.or-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--p-text);
}

.or-clear {
  min-height: 28px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.or-clear:hover {
  color: var(--p-text);
}

.or-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.or-btn {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding: 14px 6px 12px;
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-text) 6%, transparent);
  border: none;
  border-radius: 12px;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}

.or-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--p-text) 9%, transparent);
}

.or-btn.active {
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
}

.or-btn.dim {
  opacity: 0.4;
  cursor: default;
}

.or-icon-box {
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.or-label {
  font-size: 13px;
  font-weight: 600;
}

.or-n {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--p-muted);
}

.or-btn.active .or-n {
  color: color-mix(in srgb, var(--sg-accent) 85%, transparent);
}

.or-tip {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}

.or-clear:focus-visible,
.or-btn:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

html[data-motion='low'] .or-btn {
  transition: none;
}
</style>

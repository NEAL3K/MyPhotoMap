<template>
  <!-- 图库管理里一个后台任务的进度条：状态文字、已处理 / 总数、剩余时间、取消（叉号） -->
  <div class="ltb" role="group" :aria-label="label">
    <div class="ltb-main">
      <span class="ltb-spin" :class="{ still: queued }" aria-hidden="true"></span>
      <span class="ltb-text">{{ label }}</span>
      <span v-if="countText" class="ltb-count">{{ countText }}</span>
      <span v-if="eta" class="ltb-eta">{{ eta }}</span>
      <button type="button" class="ltb-x" :aria-label="ui('取消：{0}', label)" :disabled="task.cancelling"
        @click="askCancel(task)">
        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
          stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
    <div class="ltb-bar" role="progressbar" :aria-valuenow="task.processed" :aria-valuemax="task.total || undefined">
      <div v-if="!queued" class="ltb-fill" :class="{ wait: pct === null }" :style="pct !== null ? { width: pct + '%' } : undefined"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed } from 'vue'
import { askCancel, etaText, percentOf, useTasks, type TaskInfo } from '../../composables/tasks'

const props = defineProps<{ task: TaskInfo }>()
const { etaSec } = useTasks()

const queued = computed(() => props.task.status === 'queued')
const pct = computed(() => percentOf(props.task))
const label = computed(() => {
  const t = props.task
  if (t.cancelling) return ui('正在停止…')
  if (t.status === 'queued') {
    if (t.kind === 'scan') return ui('扫描排队中')
    if (t.kind === 'geocode') return ui('地名查询排队中')
    if (t.kind === 'thumb') return ui('缩略图排队中')
    if (t.kind === 'heic') return ui('HEIC 转换排队中')
    if (t.kind === 'thumbhash') return ui('占位图补算排队中')
    if (t.kind === 'mini-thumb') return ui('迷你缩略图排队中')
    return ui('预览生成排队中')
  }
  if (t.kind === 'scan') return t.total > 0 ? ui('正在扫描') : ui('正在统计文件')
  if (t.kind === 'geocode') return ui('正在查询地名')
  if (t.kind === 'thumb') return ui('正在处理缩略图')
  if (t.kind === 'heic') return ui('正在转换 HEIC')
  if (t.kind === 'thumbhash') return ui('正在补算占位图')
  if (t.kind === 'mini-thumb') return ui('正在生成迷你缩略图')
  return ui('正在生成预览')
})
const countText = computed(() => {
  const t = props.task
  return t.status === 'running' && t.total > 0 ? `${Math.min(t.processed, t.total)} / ${t.total}` : ''
})
const eta = computed(() => (props.task.cancelling ? '' : etaText(etaSec.value[props.task.id])))
</script>

<style scoped>
.ltb {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--ui-bg-accented);
}

.ltb-main {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
}

.ltb-text {
  flex: 1;
  min-width: 0;
  color: var(--ui-text);
}

.ltb-count,
.ltb-eta {
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.ltb-spin {
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  flex-shrink: 0;
  margin: 1px;
  border: 2px solid var(--ui-border-accented);
  border-top-color: var(--ui-text-highlighted);
  border-radius: 50%;
  animation: ltb-spin 0.8s linear infinite;
}

/* 排队中：不转，只是一个空心圈 */
.ltb-spin.still {
  animation: none;
  border-top-color: var(--ui-border-accented);
}

@keyframes ltb-spin {
  to {
    transform: rotate(360deg);
  }
}

.ltb-x {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 32px;
  height: 32px;
  margin: -6px -8px -6px 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.ltb-x:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
}

.ltb-x:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.ltb-x:disabled {
  opacity: 0.4;
  cursor: default;
}

.ltb-bar {
  height: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--ui-border-accented);
}

.ltb-fill {
  height: 100%;
  border-radius: 2px;
  background: var(--sd-ok);
  transition: width 0.4s ease;
}

.ltb-fill.wait {
  width: 30%;
  animation: ltb-wait 1.4s ease-in-out infinite alternate;
}

@keyframes ltb-wait {
  from {
    transform: translateX(0);
  }

  to {
    transform: translateX(230%);
  }
}

/* 低动效：不转、不滑动，只显示进度 */
:global(html[data-motion='low'] .ltb-spin),
:global(html[data-motion='low'] .ltb-fill.wait) {
  animation: none;
}

:global(html[data-motion='low'] .ltb-fill) {
  transition: none;
}

:global(html[data-motion='low'] .ltb-fill.wait) {
  width: 100%;
  opacity: 0.3;
}
</style>

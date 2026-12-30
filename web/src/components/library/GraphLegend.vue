<template>
  <div class="legend" aria-hidden="true">
    <span><i class="sw"></i>{{ ui('已开启') }}</span>
    <span>
      <svg viewBox="0 0 14 14" width="1em" height="1em">
        <circle cx="7" cy="7" r="6" class="lock-bg" />
        <rect x="4.5" y="6.8" width="5" height="3.8" rx="0.8" class="lock" />
        <path d="M5.6 6.8V5.6a1.4 1.4 0 0 1 2.8 0v1.2" class="lock" />
      </svg>
      {{ ui('不可关闭') }}
    </span>
    <span>
      <svg viewBox="0 0 12 12" width="1em" height="1em">
        <circle cx="6" cy="6" r="5" class="half" />
        <path d="M6 1a5 5 0 0 1 0 10z" class="half-dark" />
        <circle cx="6" cy="6" r="5" class="half-line" />
      </svg>
      {{ ui('部分图库已开启') }}
    </span>
    <span><i class="sw run"></i>{{ ui('运行中') }}</span>
  </div>
</template>

<script setup lang="ts">
/** 关系图的图例，和标题在同一行 */
import { ui } from '../../composables/uiText'
</script>

<style scoped>
.legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 4px 22px;
  margin-left: auto;
  font-size: var(--pf-sub, 11px);
  color: var(--ui-text-muted);
}

.legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.sw {
  width: 14px;
  border-top: 2px solid var(--ui-text-muted);
}

.sw.run {
  border-top: 2px dashed var(--sd-warn);
}

.lock-bg {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.2;
}

.lock {
  fill: none;
  stroke: var(--ui-text-muted);
  stroke-width: 1.3;
}

.half {
  fill: #fff;
}

.half-dark {
  fill: #27272a;
}

.half-line {
  fill: none;
  stroke: #27272a;
  stroke-width: 1.5;
}

html.dark .half-line {
  stroke: #d4d4d8;
}
</style>

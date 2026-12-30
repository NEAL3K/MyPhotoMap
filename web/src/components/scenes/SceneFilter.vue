<template>
  <div class="scene-row">
    <button type="button" :aria-label="ui('场景与物品')" :aria-expanded="s.open" @click="s.open ? s.clear() : s.open = true">
      {{ ui('场景与物品') }}
      <svg viewBox="0 0 16 16" width="13" height="13" stroke="currentColor" fill="none" aria-hidden="true">
        <path :d="s.open ? 'M3 11L8 6L13 11' : 'M3 6L8 11L13 6'" />
      </svg>
    </button>
    <template v-if="s.open">
      <template v-if="s.error">
        <span role="alert">{{ s.error }}</span>
        <button :aria-label="ui('重试')" @click="s.load">{{ ui('重试') }}</button>
      </template>
      <span v-else-if="!s.state" role="status">{{ ui('加载中…') }}</span>
      <template v-else>
        <button v-for="g in s.groups" :key="g.id" :aria-label="uiLabel(g.label)" :aria-pressed="g.id === s.selected"
          :disabled="!g.kept.length && !g.removed.length && g.id !== s.selected" @click="s.select(g.id)">
          {{ uiLabel(g.label) }} <span>{{ g.kept.length }}</span>
        </button>
        <button v-if="s.current?.removed.length" :aria-pressed="s.excluded" :aria-label="ui('已排除')" @click="s.excluded = !s.excluded">
          {{ ui('已排除') }} {{ s.current.removed.length }}
        </button>
        <button v-if="s.current && searchReady" :aria-label="ui('按画面继续找')" @click="s.search">{{ ui('按画面继续找') }}</button>
        <span v-if="s.empty" role="status">{{ s.empty }}</span>
        <span v-else-if="total" role="status" v-tooltip.bottom="ui('可分类 {0} 张，搜图已分析 {1} 张，失败 {2} 张', s.state.available, s.state.indexed, s.state.failed)">
          {{ ui('已分类 {0} / {1} 张', s.state.available - s.state.pending.length, total) }}
        </span>
        <button v-if="s.state.pending.length" :disabled="s.blocked" :aria-label="ui('更新分类')" @click="s.askUpdate">{{ ui('更新分类') }}</button>
        <button v-if="s.state.available < total" :aria-label="ui('搜图设置')" @click="s.settings">{{ ui('搜图设置') }}</button>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue'
import { ui, uiLabel } from '../../composables/uiText'
import type { Scenes } from './useScenes'
const props = defineProps<{ s: Scenes; total: number }>()
const searchReady = computed(() => !!props.s.current && document.documentElement.dataset.mpmSearchDescription === 'ready')
</script>
<style scoped>
.scene-row { display: flex; flex: 1 1 auto; align-items: center; flex-wrap: wrap; gap: 6px; color: var(--g-text-muted); font-size: 14px; font-variant-numeric: tabular-nums; }
button {
  display: inline-flex; align-items: center; gap: 6px; padding: 0 10px; min-height: 32px; font: inherit;
  background: transparent; color: var(--g-text); border: 1px solid transparent; border-radius: 999px; cursor: pointer;
}
button:first-child { border-color: var(--g-border); background: var(--g-surface); }
button[aria-pressed=true], button:hover:not(:disabled) { border-color: var(--g-accent); color: var(--g-accent); background: var(--g-surface); }
button:disabled { color: var(--g-text-muted); opacity: .6; cursor: default; }
button:focus-visible { outline: 2px solid var(--g-accent); outline-offset: 2px; }
</style>

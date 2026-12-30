<template>
  <div class="scenes">
    <div v-if="s.error" class="row">
      <span role="alert">{{ s.error }}</span>
      <button type="button" class="link" @click="s.load">{{ ui('重试') }}</button>
    </div>
    <span v-else-if="!s.state" role="status">{{ ui('加载中…') }}</span>
    <template v-else>
      <div v-if="s.groups.length" class="tags" role="group" :aria-label="ui('场景与物品')">
        <button v-for="g in s.groups" :key="g.id" type="button" class="tag" :aria-pressed="g.id === s.selected"
          :disabled="!g.kept.length && !g.removed.length && g.id !== s.selected" @click="s.select(g.id)">
          {{ uiLabel(g.label) }} <span>{{ g.kept.length }}</span>
        </button>
      </div>
      <div v-if="s.current && (s.current.removed.length || searchReady)" class="row">
        <button v-if="s.current.removed.length" type="button" class="tag" :aria-pressed="s.excluded" @click="s.excluded = !s.excluded">
          {{ ui('已排除') }} <span>{{ s.current.removed.length }}</span>
        </button>
        <button v-if="searchReady" type="button" class="link" @click="emit('search')">{{ ui('按画面继续找') }}</button>
      </div>
      <div v-if="s.empty || total" class="row">
        <span v-if="s.empty" role="status">{{ s.empty }}</span>
        <span v-else role="status" v-tooltip.bottom="ui('可分类 {0} 张，搜图已分析 {1} 张，失败 {2} 张', s.state.available, s.state.indexed, s.state.failed)">
          {{ ui('已分类 {0} / {1} 张', s.state.available - s.state.pending.length, total) }}
        </span>
        <button v-if="s.state.pending.length" type="button" class="link" :disabled="s.blocked" @click="s.askUpdate">{{ ui('更新分类') }}</button>
        <button v-if="s.state.available < total" type="button" class="link" @click="s.settings">{{ ui('搜图设置') }}</button>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
/** 筛选弹窗里「场景与物品」的选择面板 */
import { computed } from 'vue'
import { ui, uiLabel } from '../../composables/uiText'
import type { Scenes } from './useScenes'
const props = defineProps<{ s: Scenes; total: number }>()
const emit = defineEmits<{ search: [] }>()
const searchReady = computed(() => !!props.s.current && document.documentElement.dataset.mpmSearchDescription === 'ready')
</script>
<style scoped>
.scenes { display: grid; gap: 12px; width: min(340px, calc(100vw - 60px)); color: var(--p-muted); font-size: 14px; font-variant-numeric: tabular-nums; }
.tags, .row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; }
button { min-height: 32px; font: inherit; cursor: pointer; }
.tag { padding: 0 12px; border: 1px solid var(--p-line); border-radius: 999px; background: none; color: var(--p-text); font-size: 15px; }
.tag span { color: var(--p-muted); font-size: 14px; }
.tag:hover:not(:disabled) { border-color: color-mix(in srgb, var(--p-text) 35%, transparent); }
.tag[aria-pressed=true] { border-color: var(--sg-accent); background: var(--sg-accent-soft); color: var(--sg-accent); }
.link { padding: 0 8px; border: 0; border-radius: 7px; background: none; color: var(--sg-accent); }
.link:hover:not(:disabled) { background: color-mix(in srgb, var(--p-text) 8%, transparent); }
button:disabled { opacity: .45; cursor: default; }
button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 1px; }
</style>

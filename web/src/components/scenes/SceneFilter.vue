<template>
  <div class="scenes" role="group" :aria-label="ui('场景与物品')">
    <button v-for="g in tags" :key="g.id" type="button" class="tag" :aria-pressed="g.id === s.selected" :disabled="g.id !== s.selected && !g.usable"
      @click="s.select(g.id)">{{ uiLabel(g.label) }}</button>
    <template v-if="s.error">
      <span role="alert">{{ s.error }}</span>
      <button type="button" class="link" @click="s.load">{{ ui('重试') }}</button>
    </template>
    <template v-else-if="s.state">
      <button v-if="s.current?.removed.length" type="button" class="link" :aria-pressed="s.excluded" @click="s.excluded = !s.excluded">
        {{ ui('已排除') }} {{ s.current.removed.length }}
      </button>
      <button v-if="searchReady" type="button" class="link" @click="emit('search')">{{ ui('按画面继续找') }}</button>
      <span v-if="s.empty" role="status">{{ s.empty }}</span>
      <span v-else-if="partial" role="status" v-tooltip.bottom="ui('可分类 {0} 张，搜图已分析 {1} 张，失败 {2} 张', s.state.available, s.state.indexed, s.state.failed)">
        {{ ui('已分类 {0} / {1} 张', s.state.available - s.state.pending.length, total) }}
      </span>
      <button v-if="s.state.pending.length" type="button" class="link" :disabled="s.blocked" @click="s.askUpdate">{{ ui('更新分类') }}</button>
      <button v-if="s.state.available < total" type="button" class="link" @click="s.settings">{{ ui('搜图设置') }}</button>
    </template>
  </div>
</template>
<script setup lang="ts">
/** 筛选弹窗里的「场景与物品」：直接列出可选的标签。还不能用或没有分类完时，后面写原因和入口 */
import { computed } from 'vue'
import { ui, uiLabel } from '../../composables/uiText'
import type { Scenes } from './useScenes'

const props = defineProps<{ s: Scenes; total: number }>()
const emit = defineEmits<{ search: [] }>()
/** 还没读到分类时也先列出来。名称和 server/src/services/scenes/rules.ts 一致 */
const KNOWN = [{ id: 'food', label: '美食' }, { id: 'dog', label: '狗' }, { id: 'boat', label: '船' }]
const tags = computed(() => props.s.groups.length
  ? props.s.groups.map(g => ({ id: g.id, label: g.label, usable: !!(g.kept.length || g.removed.length) }))
  : KNOWN.map(k => ({ ...k, usable: false })))
const partial = computed(() => !!props.s.state && (props.s.state.pending.length > 0 || props.s.state.available < props.total))
const searchReady = computed(() => !!props.s.current && document.documentElement.dataset.mpmSearchDescription === 'ready')
</script>
<style scoped>
.scenes { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; font-variant-numeric: tabular-nums; }
.scenes > span { margin-left: 5px; }
button { height: 40px; border-radius: 9px; font: inherit; white-space: nowrap; cursor: pointer; }
.tag { padding: 0 13px; border: 1px solid var(--p-line); background: var(--sf-field); color: var(--p-text); font-size: 16px; }
.tag:hover:not(:disabled) { border-color: color-mix(in srgb, var(--p-text) 35%, transparent); }
.tag[aria-pressed=true] { border-color: color-mix(in srgb, var(--gold) 55%, transparent); color: var(--gold); }
.link { padding: 0 9px; border: 0; background: none; color: var(--gold); }
.link:hover:not(:disabled) { background: color-mix(in srgb, var(--p-text) 7%, transparent); }
.link[aria-pressed=true] { background: var(--gold-soft); }
button:disabled { opacity: .45; cursor: default; }
button:focus-visible { outline: 2px solid var(--gold); outline-offset: 1px; }
</style>

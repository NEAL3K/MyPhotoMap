<template>
  <nav :aria-label="ui('存放目录')" class="directories">
    <FilterSearch :model-value="query" @update:model-value="emit('update:query', $event)" :placeholder="ui('搜索文件夹…')" :label="ui('搜索文件夹')" />
    <div class="directory-list">
      <div class="dir-row" :class="{ current: !selected }">
        <button class="folder" :aria-current="!selected || undefined" @click="choose(root)">
          <span>{{ ui('全部') }}</span><small>{{ root.count }}</small>
        </button>
      </div>
      <div v-for="{ node, depth, expanded } of rows" :key="node.key" class="dir-row"
        :class="{ current: node.key === selected }" :style="{ paddingLeft: Math.min(depth, 6) * 14 + 'px' }">
        <button v-if="node.children.length" class="caret" :aria-expanded="expanded"
          :aria-label="ui(expanded ? '收起' : '展开') + ' ' + node.label" @click="toggle(node.key)">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <path d="M6 3l5 5-5 5" />
          </svg>
        </button>
        <button class="folder" :aria-current="node.key === selected || undefined" @click="choose(node)">
          <span>{{ node.label }}</span>
          <small>{{ node.count }}</small>
        </button>
      </div>
      <p v-if="!rows.length" class="empty-search">{{ ui('没有匹配的文件夹。') }}</p>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import FilterSearch from '../album/filter/FilterSearch.vue'
import { ui } from '../../composables/uiText'
import { folderRows, pickTrail, type PickNode } from '../../utils/pickFolders'

const props = defineProps<{ root: PickNode; selected: string; query: string }>()
const emit = defineEmits<{ choose: [key: string]; 'update:query': [value: string] }>()
const collapsed = ref(new Set<string>())
const rows = computed(() => folderRows(props.root, collapsed.value))
watch(() => props.query, () => collapsed.value.clear())
function toggle(key: string) {
  if (!collapsed.value.delete(key)) collapsed.value.add(key)
}
function choose(node: PickNode) {
  for (const n of pickTrail(props.root, node.key)) collapsed.value.delete(n.key)
  emit('choose', node.key)
}
</script>

<style scoped>
.directories {
  --p-text: var(--ui-text-highlighted);
  --p-line: var(--ui-border-accented);
  --sg-accent: var(--g-accent, var(--ui-primary));
  --sg-field: var(--ui-bg);
  display: flex;
  flex-direction: column;
  min-height: 0;
  font-size: 15px;
}
.directories input { flex: none; font: inherit; }
.directory-list { margin-top: 10px; overflow-y: auto; overscroll-behavior: contain; }
.dir-row { display: flex; align-items: center; border-radius: 7px; margin-bottom: 2px; }
.dir-row:hover { background: var(--ui-bg-accented); }
.dir-row.current { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); font-weight: 600; }
button { display: flex; align-items: center; border: none; background: none; color: inherit; font: inherit; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: -2px; border-radius: 6px; }
.folder { padding: 7px 9px 7px 26px; line-height: 1.45; min-width: 0; flex: 1; gap: 6px; text-align: left; }
.caret { width: 26px; height: 34px; padding: 0; justify-content: center; flex: none; }
.caret[aria-expanded=true] svg { transform: rotate(90deg); }
.caret + .folder { padding-left: 0; }
.folder span { overflow-wrap: anywhere; }
.folder small { margin-left: auto; font: 13px/1.3 system-ui; font-variant-numeric: tabular-nums; color: var(--ui-text-muted); }
.empty-search { color: var(--ui-text-muted); text-align: center; }
@media (min-width: 641px) { .sidebar .empty-search { display: none; } }
</style>

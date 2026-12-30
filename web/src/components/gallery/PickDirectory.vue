<template>
  <nav :aria-label="ui('存放目录')" class="directories">
    <slot />
    <div class="directory-list">
      <div class="dir-row all" :class="{ current: !selected }">
        <button class="folder" :aria-current="!selected || undefined" @click="choose(root)">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" />
          </svg>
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
          <span v-tooltip.overflow="node.label">{{ node.label }}</span>
          <small>{{ node.count }}</small>
        </button>
      </div>
      <p v-if="!rows.length" class="empty-search">{{ ui('没有匹配的文件夹。') }}</p>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { folderRows, pickTrail, type PickNode } from '../../utils/pickFolders'

const props = defineProps<{ root: PickNode; selected: string; query: string }>()
const emit = defineEmits<{ choose: [key: string] }>()
const collapsed = ref(new Set<string>())
const searchCollapsed = ref(new Set<string>())
const folds = computed(() => props.query.trim() ? searchCollapsed.value : collapsed.value)
const rows = computed(() => folderRows(props.root, folds.value))
watch(() => props.query, () => searchCollapsed.value.clear())
function toggle(key: string) {
  if (!folds.value.delete(key)) folds.value.add(key)
}
function choose(node: PickNode) {
  for (const n of pickTrail(props.root, node.key)) folds.value.delete(n.key)
  emit('choose', node.key)
}
</script>

<style scoped>
.directories {
  --sg-accent: var(--g-accent, var(--ui-primary));
  display: flex;
  flex-direction: column;
  min-height: 0;
  font-family: var(--font-kaiti);
  font-size: var(--pf-main, 14px);
}
.directory-list { overflow-y: auto; overscroll-behavior: contain; }
.dir-row { display: flex; align-items: center; border-radius: 7px; margin: 2px 0; }
.dir-row.all { margin-bottom: 9px; }
.dir-row:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
.dir-row.current { background: color-mix(in srgb, currentColor 13%, transparent); color: var(--ui-text-highlighted); }
button { display: flex; align-items: center; min-height: max(36px, calc(var(--pf-main, 0px) * 2.25)); border: none; background: none; color: inherit; font: inherit; cursor: pointer; }
button:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: -2px; border-radius: 6px; }
.folder { padding: 0 8px 0 19px; line-height: 1.35; min-width: 0; flex: 1; gap: 7px; text-align: left; }
.all .folder { padding-left: 9px; gap: 13px; }
.folder svg { flex: none; }
.caret { width: 32px; padding: 0; justify-content: center; flex: none; color: var(--ui-text-muted); }
.caret[aria-expanded=true] svg { transform: rotate(90deg); }
.caret + .folder { padding-left: 0; }
.folder span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.folder small { margin-left: auto; font-size: var(--pf-sub, 13px); font-variant-numeric: tabular-nums; color: var(--ui-text-muted); }
.current small { color: inherit; }
.empty-search { color: var(--ui-text-muted); font-size: var(--pf-sub, 14px); text-align: center; }
/* 整页时右边已经写了 */
.sidebar .empty-search { display: none; }
</style>

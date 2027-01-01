<template>
  <div class="options" :class="{ dark }" role="radiogroup" :aria-label="ui('要删的文件')" @keydown="onKey">
    <p v-if="restore" class="restore">{{ ui('已在垃圾桶里，再点图标恢复') }}</p>
    <p v-else-if="only">{{ ui('这张只有 {0}', only) }}</p>
    <button v-for="files in FILE_CHOICES" :key="files" type="button" role="radio" :aria-checked="files === current" @click="emit('pick', files)">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 4.800" /></svg>
      <span>{{ filesLabel(files) }}</span>
      <template v-if="count">
        <em>{{ ui('{0} 张', count(files).n) }}</em>
        <small v-if="count(files).skipped">{{ ui('{0} 张只有一种文件，跳过', count(files).skipped) }}</small>
      </template>
    </button>
  </div>
</template>

<script setup lang="ts">
/** 要删的文件三选一。大图和画廊的悬停面板、垃圾桶页的菜单共用，只报告选了哪一项 */
import { ui } from '../../composables/uiText'
import { FILE_CHOICES, filesLabel, type TrashFiles } from '../../utils/trashFiles'

defineProps<{
  current?: TrashFiles | null
  /** 大图始终是深色 */
  dark?: boolean
  /** 这张只有一种文件时写明是哪种 */
  only?: string
  restore?: boolean
  /** 选这一项会处理几张、跳过几张 */
  count?: (files: TrashFiles) => { n: number; skipped: number }
}>()
const emit = defineEmits<{ pick: [files: TrashFiles] }>()

function onKey(e: KeyboardEvent) {
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  e.preventDefault()
  e.stopPropagation()
  const rows = Array.from((e.currentTarget as HTMLElement).querySelectorAll('button'))
  rows[(rows.indexOf(document.activeElement as HTMLButtonElement) + step + rows.length) % rows.length]?.focus()
}
</script>

<style scoped>
.options {
  --o-bg: #fffdf8f7;
  --o-text: #3a3225;
  --o-muted: #8a7d66;
  --o-line: #785f2833;
  --o-hover: #785f2814;
  --o-rule: #785f2826;
  --o-on: #a8812a;
  min-width: 190px;
  box-sizing: border-box;
  padding: 6px;
  border: 1px solid var(--o-line);
  border-radius: 12px;
  background: var(--o-bg);
  color: var(--o-text);
  box-shadow: 0 12px 32px #281e0a33;
  font-family: var(--font-kaiti);
  animation: options-in 0.14s ease-out both;
}
html.dark .options,
.options.dark {
  --o-bg: var(--c-surface, #1c1c20f5);
  --o-text: #eee;
  --o-muted: #a9a9b0;
  --o-line: #ffffff26;
  --o-hover: #ffffff14;
  --o-rule: #ffffff1a;
  --o-on: #f0e68c;
  box-shadow: 0 14px 36px #0009;
}
@keyframes options-in {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: none; }
}
html[data-motion='low'] .options { animation: none; }

p {
  margin: 0 0 5px;
  padding: 8px 12px 9px 38px;
  border-bottom: 1px solid var(--o-rule);
  color: var(--o-muted);
  font-size: 15px;
}
.restore {
  padding-inline: 14px;
  font-size: 14px;
}
button {
  display: grid;
  grid-template-columns: 18px 1fr auto;
  align-items: center;
  column-gap: 8px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 16px;
  line-height: 1.3;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}
button:hover { background: var(--o-hover); }
button:focus-visible { outline: 2px solid var(--o-on); outline-offset: -2px; }
svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: var(--o-on);
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0;
}
[aria-checked='true'] svg { opacity: 1; }
em {
  padding-left: 18px;
  font-style: normal;
  font-size: 14px;
  color: var(--o-muted);
  font-variant-numeric: tabular-nums;
}
small {
  grid-column: 2 / -1;
  padding-top: 3px;
  font-size: 13px;
  color: var(--o-muted);
  font-variant-numeric: tabular-nums;
}
</style>

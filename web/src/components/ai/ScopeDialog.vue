<template>
  <DialogShell :title="title" :width="510" class="scope" @close="emit('close')">
    <SegmentedControl v-if="task !== 'ocr'" v-model="kind" :options="tabs" :aria-label="title" />
    <FilterSearch v-model="query" :placeholder="ui('查找')" :label="ui('查找')" />
    <CheckList :rows="rows" fixed :list-label="title" :empty-text="ui('没有可选项')" @toggle="toggle" />
    <template #footer>
      <span class="selection" v-tooltip.overflow="summary">{{ summary }}</span>
      <button type="button" class="ds-btn" :aria-label="ui('取消')" @click="emit('close')">{{ ui('取消') }}</button>
      <button v-if="selected.length" type="button" class="ds-btn primary" :aria-label="submit" @click="emit('select', selected)">{{ submit }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import type { AiScope, AiTask } from '../../utils/aiApi'
import DialogShell from '../album/DialogShell.vue'
import CheckList from '../album/filter/CheckList.vue'
import FilterSearch from '../album/filter/FilterSearch.vue'
import SegmentedControl from '../settings/SegmentedControl.vue'
import { scopeKey, scopeNames, scopeRows, type Choice } from './analysis'

const props = defineProps<{ choices: Choice[]; task: AiTask; initial: AiScope[]; title: string; submit: string }>()
const emit = defineEmits<{ close: []; select: [scopes: AiScope[]] }>()
const kind = ref<AiScope['kind']>('album')
const tabs = computed(() => [{ value: 'album' as const, label: ui('相册') }, { value: 'library' as const, label: ui('图库') }])
const selected = ref<AiScope[]>([...props.initial])
const query = ref('')
const rows = computed(() => scopeRows(props.choices, selected.value, kind.value, query.value))
const summary = computed(() => scopeNames(selected.value, props.choices) || ui('未选择范围'))
watch(kind, () => { query.value = '' })
function toggle(key: string) {
  const entry = props.choices.find(c => scopeKey(c.scope) === key)
  if (!entry) return
  const i = selected.value.findIndex(s => scopeKey(s) === key)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(entry.scope)
}
</script>

<style scoped>
.scope {
  --p-text: var(--ui-text-highlighted);
  --p-line: var(--ui-border-accented);
  --p-muted: var(--ui-text-muted);
  --cl-h: min(38vh, 300px);
  position: fixed;
  inset: 0;
  z-index: 1150;
}
.scope :deep(.fs), .scope :deep(.seg) { margin-bottom: 12px; }
.scope :deep(.ds-body), .scope :deep(.cl) { scrollbar-gutter: stable; }
.scope :deep(.cl-row) { min-height: 34px; font-size: var(--sd-fs-body); }
.selection {
  flex: 1;
  align-self: center;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-muted);
}
</style>

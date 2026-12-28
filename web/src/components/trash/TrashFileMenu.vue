<template>
  <div ref="root" class="layout-menu" @focusout="onFocusOut">
    <button ref="trigger" type="button" class="tool-btn" :aria-expanded="open" :disabled="disabled"
      @click="open = !open" @keydown.down.prevent="focusCheck(0)" @keydown.up.prevent="focusCheck(-1)">
      <span class="sel-fixed">
        <span v-for="label in labels" :key="label" class="sel-ghost" aria-hidden="true">{{ label }}</span>
        <span>{{ labels[choice] }}</span>
      </span>
      <svg class="chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
    </button>
    <div v-if="open" class="menu" role="group" :aria-label="ui('删除的文件类型')"
      @keydown.down.prevent="focusCheck(1)" @keydown.up.prevent="focusCheck(-1)">
      <FileChecks :choice="choice" :jpg-label="jpgLabel" :disabled="disabled" @toggle="emit('toggle', $event)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed, nextTick, ref } from 'vue'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import type { FileKey, TrashFiles } from '../../utils/trashFiles'
import FileChecks from './FileChecks.vue'

const props = defineProps<{ choice: TrashFiles; jpgLabel: string; disabled: boolean }>()
const emit = defineEmits<{ toggle: [key: FileKey] }>()
const labels = computed<Record<TrashFiles, string>>(() => ({
  both: ui('删 {0} + RAW', props.jpgLabel),
  jpg: ui('只删 {0}', props.jpgLabel),
  raw: ui('只删 RAW'),
  none: ui('都不删'),
}))

const root = ref<HTMLElement | null>(null)
const trigger = ref<HTMLButtonElement | null>(null)
const open = ref(false)
usePopoverDismiss(open, root, trigger)

function onFocusOut(event: FocusEvent) {
  if (event.relatedTarget && !root.value?.contains(event.relatedTarget as Node)) open.value = false
}

async function focusCheck(step: number) {
  open.value = true
  await nextTick()
  const inputs = Array.from(root.value?.querySelectorAll('input') ?? [])
  const index = inputs.findIndex((input) => input === document.activeElement)
  const next = index < 0 ? (step < 0 ? inputs.length - 1 : 0) : (index + step + inputs.length) % inputs.length
  inputs[next]?.focus()
}
</script>

<style scoped src="../toolbarMenu.css"></style>
<style scoped src="../gallery/selectionWidth.css"></style>
<style scoped>
.tool-btn {
  height: 34px;
  font-family: inherit;
  font-size: 15px;
}
.menu {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
}
.checks {
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
  font-size: 15px;
}
.checks :deep(label) {
  padding: 8px;
  border-radius: 6px;
}
.checks :deep(label:hover),
.checks :deep(label:focus-within) {
  background: var(--g-float-hover);
}
@media (max-width: 740px) {
  .tool-btn { padding-inline: 7px; font-size: 14px; }
}
</style>

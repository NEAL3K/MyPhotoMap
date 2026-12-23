<template>
  <span class="chips" role="group" aria-label="删除的文件">
    <button v-for="k in KEYS" :key="k.key" type="button" class="chip" :class="stateOf(k.key)" :aria-pressed="stateOf(k.key) === 'some' ? 'mixed' : stateOf(k.key) === 'on'"
      :aria-label="`删除 ${k.label}`" @click="emit('toggle', k.key)">{{ k.label }}</button>
  </span>
</template>

<script setup lang="ts">
/** JPG、RAW 两个小按钮：划掉的是要删除的，虚线是这一批里有的删除有的不删。单张、整批、设置里的默认值共用 */
import { isDeleted, type FileKey, type TrashFiles } from '../../utils/trashFiles'

const props = defineProps<{ choices: TrashFiles[] }>()
const emit = defineEmits<{ (e: 'toggle', key: FileKey): void }>()

const KEYS: { key: FileKey; label: string }[] = [{ key: 'jpg', label: 'JPG' }, { key: 'raw', label: 'RAW' }]
function stateOf(key: FileKey): 'on' | 'some' | 'off' {
  const n = props.choices.filter((c) => isDeleted(c, key)).length
  return n === 0 ? 'off' : n === props.choices.length ? 'on' : 'some'
}
</script>

<style scoped>
.chips {
  display: inline-flex;
  gap: 6px;
}

.chip {
  min-width: 48px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid rgba(120, 112, 98, 0.55);
  border-radius: 8px;
  background: #fbf9f5;
  color: #2b2720;
  font-family: inherit;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s, background-color 0.15s;
}

.chip:hover {
  border-color: currentColor;
}

.chip.on {
  border-color: #b4472c;
  background: #f7e5df;
  color: #a03a21;
  text-decoration: line-through;
  text-decoration-thickness: 2px;
}

.chip.some {
  border-style: dashed;
  border-color: #b4472c;
}

.chip:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

html.dark .chip {
  border-color: rgba(236, 232, 223, 0.35);
  background: #24231f;
  color: #ece8df;
}

html.dark .chip.on {
  border-color: #e48a6c;
  background: #3a211a;
  color: #f0a288;
}

html.dark .chip.some {
  border-color: #e48a6c;
}

html[data-motion='low'] .chip {
  transition: none;
}
</style>

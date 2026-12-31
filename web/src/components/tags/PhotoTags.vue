<template>
  <div class="photo-tags">
    <span v-for="tag in tags" :key="tag" class="chip">
      <span class="chip-text">{{ tag }}</span>
      <button type="button" :disabled="readOnly" :aria-label="ui('去掉「{0}」', tag)" @click="set(tag, false)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </span>
    <div class="anchor">
      <button type="button" class="add" :aria-label="ui('加标签')" :disabled="readOnly" :aria-expanded="open" @click="open = !open">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>{{ ui('加标签') }}
      </button>
      <TagPicker v-if="open" variant="viewer" :photos="[photo]" @pick="set" @close="open = false" />
    </div>
  </div>
</template>

<script setup lang="ts">
/** 照片信息里的标签：看、去掉、加 */
import { computed, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import type { RecordEdit } from '../gallery/viewerHistory'
import TagPicker from './TagPicker.vue'

const props = defineProps<{ photo: { id: string; userTags?: string[] }; readOnly?: boolean; record: RecordEdit; photoKey: string }>()
const emit = defineEmits<{ fail: [text: string] }>()
/** 加标签的小窗口开着：大图的快捷键要停用 */
const open = defineModel<boolean>('open', { required: true })

const store = usePhotosStore()
const tags = computed(() => props.photo.userTags ?? [])
watch(() => [props.photo.id, props.readOnly], () => { open.value = false })

async function set(tag: string, on: boolean) {
  if (props.readOnly) return
  try {
    const saving = store.setTag([props.photo.id], tag, on)
    props.record({ key: props.photoKey }, saving, previous =>
      previous.length ? async () => !!(await store.restoreTags(previous)).length : null)
    await saving
  } catch (e) {
    console.error('修改标签失败', e)
    emit('fail', ui('修改标签失败'))
  }
}
</script>

<style scoped>
.photo-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  min-width: 0;
}

.anchor { display: contents; }

.chip,
.add {
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  height: 32px;
  padding: 0 11px;
  border: 1px solid #ffffff24;
  border-radius: 9px;
  background: #ffffff10;
  color: var(--v-text);
  font: 14px var(--font-kaiti);
  white-space: nowrap;
}

.chip {
  min-width: 48px;
  min-height: 32px;
  height: auto;
  white-space: normal;
  max-width: 100%;
  padding-right: 0;
}

.chip-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.chip button {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  opacity: 0.5;
  cursor: pointer;
}

.chip button:hover:not(:disabled) {
  opacity: 1;
}

svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.4;
  stroke-linecap: round;
}

.add {
  cursor: pointer;
  background: none;
  gap: 7px;
  border: 1px dashed #ffffff59;
  color: #ebe2d6b3;
}

.add svg {
  width: 14px;
  height: 14px;
  stroke-width: 2;
}

.add:hover:not(:disabled),
.add[aria-expanded='true'] {
  border-color: #ffffff80;
  color: var(--v-text);
}

.photo-tags button:disabled {
  opacity: 0.45;
  cursor: default;
}

.photo-tags button:focus-visible {
  outline: 2px solid var(--v-text);
  outline-offset: 1px;
}
</style>

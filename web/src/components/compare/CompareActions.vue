<template>
  <div ref="bar" class="actions" :class="{ dim: !active }">
    <StarRow :key="photo.id" :value="rating" :disabled="readOnly" @pick="n => rate(n === rating ? 0 : n)" />
    <button type="button" class="tool" :class="{ added }" :aria-label="pickLabel" :aria-busy="addingPicks.has(photo.id)"
      :disabled="readOnly" v-tooltip.dark="pickLabel" @click="addToPicks">
      <PickIcon :added="added" />
    </button>
    <!-- 最后一张的说明栏已隐藏，保留原来的桶，直到吸入和回弹结束。 -->
    <template v-if="inTrash && !ended">
      <TrashFileMenu v-if="pair || item?.files !== 'both'" :key="photo.id" :files="item?.files"
        :disabled="!pair || readOnly" dark align="right" @pick="changeFiles" />
      <button type="button" class="restore" :aria-label="ui('恢复')" :disabled="readOnly" @keydown.enter="blockRepeat" @keydown.space="blockRepeat" @click="clickTrash">{{ ui('恢复') }}</button>
    </template>
    <TrashModePicker v-else ref="picker" dark align="right" :active="!readOnly" :only="onlyFile(photo)">
      <span v-if="files !== 'both'" class="files">{{ filesLabel(files) }}</span>
      <button ref="canRef" type="button" class="tool" :aria-label="trashLabel" :disabled="readOnly" @keydown.enter="blockRepeat" @keydown.space="blockRepeat" @click="clickTrash"><TrashIcon /></button>
    </TrashModePicker>
  </div>
  <ConfirmDialog v-if="asking" :title="ui('把这张照片放进垃圾桶？')" :message="laterText(askedFiles) || undefined"
    :confirm-label="ui('放进垃圾桶')" danger skip-id="trash.put" @confirm="put(true, $event)" @cancel="asking = false" />
</template>

<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import { useMotion } from '../../composables/motion'
import { ui } from '../../composables/uiText'
import { picked, pickedLabel, useViewerPick } from '../../composables/picks'
import { matches, RATING_KEYS } from '../../composables/shortcuts'
import type { useNotice } from '../../composables/useNotice'
import type { Photo } from '../../stores/photos'
import { filesLabel, laterText, onlyFile } from '../../utils/trashFiles'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import PickIcon from '../gallery/PickIcon.vue'
import type { RecordEdit } from '../gallery/viewerHistory'
import StarRow from '../rating/StarRow.vue'
import { useViewerRating } from '../rating/useViewerRating'
import TrashIcon from '../trash/TrashIcon.vue'
import TrashFileMenu from '../trash/TrashFileMenu.vue'
import TrashModePicker from '../trash/TrashModePicker.vue'
import { useViewerTrash } from '../trash/useViewerTrash'

const props = defineProps<{
  picture: () => HTMLElement | null
  photo: Photo
  active: boolean
  ended: boolean
  readOnly: boolean
  record: RecordEdit
  messages: ReturnType<typeof useNotice>
}>()
const emit = defineEmits<{ advance: [id: string] }>()
const bar = ref<HTMLElement>()
const picker = ref<InstanceType<typeof TrashModePicker>>()
const photo = toRef(props, 'photo')
const { notice, notify, clear } = props.messages
const blocked = () => props.readOnly
const record: RecordEdit = (...args) => props.record(...args)
const { isLow } = useMotion()
const { canRef, toggle, askFromKey, asking, askedFiles, put, pair, item, changeFiles, files, inTrash, switchTo } = useViewerTrash({
  photo, record, isLow, frameRef: toRef(() => props.picture()), readOnly: blocked, notify, notice, clearNotice: clear, compare: id => emit('advance', id),
})
const { rating, rate } = useViewerRating({ photo, record, readOnly: blocked, notify, busy: () => asking.value })
const { addingPicks, addToPicks } = useViewerPick(() => props.photo, blocked, notify)
const added = computed(() => picked.value.has(props.photo.id))
const pickLabel = computed(() => added.value ? pickedLabel(props.photo.id) : ui('加入选片夹'))
const trashLabel = computed(() => [ui('放进垃圾桶'), files.value !== 'both' && filesLabel(files.value)].filter(Boolean).join(' · '))
function closePicker() {
  picker.value?.close()
}
function blockRepeat(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault()
}
function clickTrash(event: MouseEvent) {
  if (event.detail > 1) return
  closePicker()
  toggle(event.detail === 0)
}
function handleKey(e: KeyboardEvent) {
  const stars = RATING_KEYS.findIndex(id => matches(e, id))
  if (stars >= 0) void rate(stars)
  else if (matches(e, 'viewer.pick')) void addToPicks()
  else if (matches(e, 'viewer.trash')) {
    closePicker()
    askFromKey()
  } else if (!inTrash.value && (matches(e, 'viewer.trashJpg') || matches(e, 'viewer.trashRaw'))) {
    void switchTo(matches(e, 'viewer.trashJpg') ? 'jpg' : 'raw')
    picker.value?.flash()
  } else return false
  return true
}
defineExpose({ handleKey, asking, closePicker, fileMenu: () => !!bar.value?.querySelector('[aria-expanded="true"]') })
</script>

<style scoped>
.actions {
  position: relative;
  z-index: 4;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  min-width: 0;
  color: var(--tool-ink);
  white-space: nowrap;
}
.actions.dim { opacity: .52; }
.actions:not(.dim) { --star-dim: 1; }
.star-row { margin-right: 4px; }
.star-row :deep(button) { width: 32px; }
.tool, .restore {
  display: grid;
  place-items: center;
  height: 36px;
  min-width: 36px;
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  cursor: pointer;
  border-radius: 9px;
}
.tool svg { width: 22px; height: 22px; stroke-width: 1.7; }
.tool.added { color: #ffd66b; }
.tool:hover:not(:disabled) svg { transform: scale(1.12); }
html[data-motion='low'] .tool:hover:not(:disabled) svg { transform: none; }
.tool:focus-visible, .restore:focus-visible { outline: 2px solid currentColor; }
.restore {
  padding: 0 16px;
  font-size: var(--pf-btn, 16px);
  background: #181818cc;
  box-shadow: inset 0 0 0 1px #fff6;
  border-radius: 99px;
}
.restore:hover { box-shadow: inset 0 0 0 1px #fff; }
.files { font-size: var(--pf-sub, 14px); color: var(--p-muted); }
</style>

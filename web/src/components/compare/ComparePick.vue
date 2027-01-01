<template>
  <Teleport to="body">
    <CompareViewer v-if="pair" windowed direct role="dialog" aria-modal="true" :photos="pair" :members="members"
      :title="title" :day-of="dayOf" :history="history" :read-only="readOnly"
      @change="change" @restore-pair="ids = $event" @close="leave" />
  </Teleport>
</template>

<script setup lang="ts">
import { useFilterFields } from '../../composables/photoFields'
/** 只固定打开时的编号和顺序。标记、文件和照片本身始终取图库最新值。 */
import { computed, onUnmounted, ref, watch } from 'vue'
import { usePhotosStore, type Photo } from '../../stores/photos'
import { useTrashStore } from '../../stores/trash'
import { ui } from '../../composables/uiText'
import { photoDayKey } from '../../utils/localDay'
import { dayText } from '../../utils/yearBook'
import { SEQ_LABELS } from '../../utils/sequenceLabels'
import { lockPageScroll } from '../settings/useScrollLock'
import type { ViewerHistory, Side } from '../gallery/viewerHistory'
import CompareViewer from './CompareViewer.vue'
import { initialPair, replaceSide } from './compareSelection'

const props = defineProps<{ order: string[]; first?: string; readOnly?: boolean; history?: ViewerHistory }>()
const emit = defineEmits<{ close: [id?: string] }>()
const store = usePhotosStore()
const trash = useTrashStore()
const ids = ref(initialPair(props.order, id => trash.has(id), props.first))
const byId = computed(() => new Map(store.items.map(p => [p.id, p])))
const members = computed(() => props.order.flatMap(id => byId.value.get(id) ?? []))
useFilterFields(() => members.value, 'compare')
const pair = computed<[Photo, Photo] | null>(() => {
  const [a, b] = ids.value.map(id => byId.value.get(id))
  return a && b ? [a, b] : null
})
const dayOf = (id: string) => {
  const p = byId.value.get(id)
  const day = p && photoDayKey(p)
  return day ? dayText(day) : ui('无拍摄日期')
}
const title = computed(() => {
  const p = props.first && byId.value.get(props.first)
  return p && p.seqKind ? [SEQ_LABELS[p.seqKind], dayOf(p.id)].join(' · ') : ui('选中的照片')
})
function change(side: Side, id?: string) {
  ids.value = id ? replaceSide(ids.value, side, id) : [ids.value[1], ids.value[0]]
}
function leave(target?: string) {
  emit('close', target ?? ids.value.find(id => !trash.has(id)) ?? members.value.find(p => !trash.has(p.id))?.id ?? ids.value[0])
}
watch([pair, () => store.libraryRevision], ([now, rev], [, previous]) => {
  if (!now || rev !== previous) emit('close')
})
onUnmounted(lockPageScroll('padding'))
</script>

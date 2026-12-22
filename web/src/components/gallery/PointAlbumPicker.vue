<template>
  <div ref="anchorRef" class="point-picker" :style="pos">
    <AlbumPicker mode="add" variant="gallery" :photo-ids="photoIds" @close="emit('close')"
      @notice="(text, error) => emit('notice', text, error)" />
  </div>
</template>

<script setup lang="ts">
/** 在一个坐标处（右键点的位置）弹出「加入相册」选择器，整个留在窗口里；相册读出来后高度变化会重新摆放 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import AlbumPicker from '../album/AlbumPicker.vue'

const props = defineProps<{ x: number; y: number; photoIds: string[] }>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'notice', text: string, error: boolean): void }>()

const anchorRef = ref<HTMLElement | null>(null)
const pos = ref({ left: `${props.x}px`, top: `${props.y}px` })
const MARGIN = 8
let observer: ResizeObserver | null = null

function place() {
  const picker = anchorRef.value?.firstElementChild as HTMLElement | null
  if (!picker) return
  const { offsetWidth: w, offsetHeight: h } = picker
  const root = document.documentElement
  const left = Math.max(MARGIN, Math.min(props.x, root.clientWidth - w - MARGIN))
  const top = Math.max(MARGIN, Math.min(props.y, root.clientHeight - h - MARGIN))
  pos.value = { left: `${left}px`, top: `${top}px` }
}

onMounted(() => {
  const picker = anchorRef.value?.firstElementChild
  if (!picker) return
  observer = new ResizeObserver(place)
  observer.observe(picker)
  window.addEventListener('resize', place)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('resize', place)
})
</script>

<style scoped>
.point-picker {
  position: fixed;
  z-index: 55;
  width: 0;
  height: 0;
}

/* 选择器本来挂在按钮下方，这里直接从坐标处展开 */
.point-picker > :deep(.album-picker) {
  top: 0;
  left: 0;
}
</style>

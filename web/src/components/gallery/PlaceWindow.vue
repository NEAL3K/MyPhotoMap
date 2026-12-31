<template>
  <Teleport to="body">
    <Transition name="pe-fade" @after-leave="emit('closed')">
      <div v-if="show" class="pe-backdrop dark" v-on="overlay">
        <div v-bind="$attrs" class="settings-dialog pe-window" role="dialog" aria-modal="true" :aria-label="label" @keydown.stop>
          <header class="pe-top" :inert="frozen">
            <slot name="center" />
            <button type="button" class="pe-icon pe-close" :aria-label="ui('关闭')" @click="emit('close')">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </header>
          <slot />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/** 看大图时改地点的窗口外框，盖在照片上。整页时外框是 ToolPage，两边的插槽一样 */
import { useOverlayDismiss } from '../../composables/overlayDismiss'
import { ui } from '../../composables/uiText'

defineOptions({ inheritAttrs: false })
defineProps<{
  show: boolean
  label: string
  /** 正在确认或保存，页签和关闭按钮不能点 */
  frozen?: boolean
}>()
const emit = defineEmits<{
  close: []
  /** 淡出完了 */
  closed: []
}>()
const overlay = useOverlayDismiss(() => emit('close'))
</script>

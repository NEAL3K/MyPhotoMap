<template>
  <div ref="root" class="file-menu">
    <slot :open="open" :toggle="toggle">
      <button type="button" class="kind" :class="{ dark, partial: files !== 'both' }" :disabled="disabled" :aria-expanded="open"
        :aria-label="ui('要删的文件：{0}', filesLabel(files ?? 'both', jpgLabel))" @click="toggle">
        {{ filesLabel(files ?? 'both', jpgLabel) }}
        <svg v-if="!disabled" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </button>
    </slot>
    <div v-if="open" ref="drop" class="drop" :class="[up ? 'up' : 'down', align]">
      <FileOptions :current="files" :dark="dark" :jpg-label="jpgLabel" @pick="pick" />
    </div>
  </div>
</template>

<script setup lang="ts">
/** 改已经在垃圾桶里的照片要删的文件：点开三选一，选完就收起。默认插槽可换成别的按钮 */
import { computed, nextTick, ref } from 'vue'
import FileOptions from './FileOptions.vue'
import { ui } from '../../composables/uiText'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { filesLabel, type TrashFiles } from '../../utils/trashFiles'

withDefaults(defineProps<{
  files?: TrashFiles | null
  disabled?: boolean
  dark?: boolean
  jpgLabel?: string
  align?: 'left' | 'right'
}>(), { files: null, align: 'left', jpgLabel: 'JPG' })
const emit = defineEmits<{ pick: [files: TrashFiles] }>()

const root = ref<HTMLElement | null>(null)
const drop = ref<HTMLElement | null>(null)
const trigger = computed<HTMLElement | null>(() => root.value?.querySelector('button') ?? null)
const open = ref(false)
const up = ref(false)
usePopoverDismiss(open, root, trigger)

async function toggle() {
  open.value = !open.value
  if (!open.value) return
  up.value = (root.value?.getBoundingClientRect().top ?? 0) > window.innerHeight / 2
  await nextTick()
  const box = drop.value
  ;(box?.querySelector<HTMLElement>('[aria-checked="true"]') ?? box?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true })
}
function pick(files: TrashFiles) {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
  emit('pick', files)
}
</script>

<style scoped>
.file-menu { position: relative; }
.drop {
  position: absolute;
  z-index: 20;
  width: max-content;
}
.down { top: calc(100% + 6px); }
.up { bottom: calc(100% + 8px); }
.left { left: 0; }
.right { right: 0; }

.kind {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  box-sizing: border-box;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 99px;
  background: #000a;
  color: #fff;
  font: 14px/1 var(--font-kaiti);
  white-space: nowrap;
  cursor: pointer;
  backdrop-filter: blur(4px);
}
.kind:hover:not(:disabled),
.kind[aria-expanded='true'] { border-color: #fffa; }
.kind:disabled { cursor: default; }
.kind:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.kind.partial { color: #f7ec9a; }
.kind svg {
  width: 11px;
  height: 11px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.8;
}
/* 大图右下角，和旁边的「恢复」一样高 */
.kind.dark {
  height: 40px;
  padding: 0 14px;
  border-color: #fff4;
  background: #181818cc;
  color: #fff;
  font-size: 16px;
}
</style>

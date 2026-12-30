<template>
  <div class="image-box" :class="{ over }">
    <input ref="upload" hidden type="file" :accept="TYPES.join()" @change="choose" />
    <template v-if="image">
      <span class="chip">
        <img :src="url" alt="" />
        <span class="name" v-tooltip.bottom.overflow="image.name">{{ image.name }}</span>
        <button type="button" class="x" :aria-label="ui('去掉这张图片')" :disabled="locked" @click="emit('clear')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12m0-12L6 18" /></svg>
        </button>
      </span>
      <button type="button" class="again" :disabled="disabled || locked" @click="open">{{ ui('换一张') }}</button>
    </template>
    <button v-else ref="first" type="button" class="again first" :disabled="disabled" @click="open">
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="8.7" cy="9.7" r="1.6" /><path d="m4 17 5-4.5 3.5 3 3.5-4 4.5 4.5" /></svg>
      <span>{{ ui('点这里选一张图片，也可以拖进来或粘贴') }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
/** 以图搜图时代替输入框：点它选图片，也能拖进窗口或粘贴。图片只交给本机的服务 */
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'

const props = defineProps<{ image: File | null; disabled?: boolean; locked?: boolean }>()
const emit = defineEmits<{ pick: [file: File]; clear: []; reject: [] }>()
const TYPES = ['image/jpeg', 'image/png', 'image/webp']

const url = ref('')
watch(() => props.image, (file, _, cleanup) => {
  const made = url.value = file ? URL.createObjectURL(file) : ''
  if (made) cleanup(() => URL.revokeObjectURL(made))
}, { immediate: true })

const upload = ref<HTMLInputElement>()
const first = ref<HTMLButtonElement>()
function take(file: File | undefined) {
  if (!file || props.disabled || props.locked) return
  if (TYPES.includes(file.type)) emit('pick', file)
  else emit('reject')
}
const open = () => upload.value?.click()
function choose() {
  const file = upload.value?.files?.[0]
  upload.value!.value = ''
  take(file)
}

// 整个窗口都接：拖偏一点也不会让浏览器离开画廊去打开那张图
const over = ref(false)
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
function onDrag(e: DragEvent) {
  if (!hasFiles(e)) return
  e.preventDefault()
  over.value = !props.disabled && !props.locked
}
function onLeave(e: DragEvent) {
  if (!e.relatedTarget) over.value = false
}
function onDrop(e: DragEvent) {
  if (!hasFiles(e)) return
  e.preventDefault()
  over.value = false
  take(e.dataTransfer!.files[0])
}
function onPaste(e: ClipboardEvent) {
  const file = e.clipboardData?.files[0]
  if (!file) return
  e.preventDefault()
  // 截图粘贴进来时，浏览器一律叫它 image.png
  take(file.name && file.name !== 'image.png' ? file : new File([file], ui('粘贴的图片'), { type: file.type }))
}
onMounted(() => {
  window.addEventListener('dragover', onDrag)
  window.addEventListener('dragleave', onLeave)
  window.addEventListener('drop', onDrop)
  window.addEventListener('paste', onPaste)
})
onUnmounted(() => {
  window.removeEventListener('dragover', onDrag)
  window.removeEventListener('dragleave', onLeave)
  window.removeEventListener('drop', onDrop)
  window.removeEventListener('paste', onPaste)
})
defineExpose({ open, focus: () => first.value?.focus({ preventScroll: true }) })
</script>

<style scoped>
.image-box {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 32px;
  margin-right: 8px;
}

button {
  border: 0;
  background: none;
  color: var(--gray-muted);
  font: inherit;
  cursor: pointer;
}

button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

svg {
  flex: none;
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.again {
  flex: none;
  display: flex;
  align-items: center;
  gap: 9px;
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  font-size: 16px;
  white-space: nowrap;
}

.again:hover:not(:disabled) {
  background: color-mix(in srgb, var(--gray-text) 8%, transparent);
  color: var(--gray-text);
}

.first {
  flex: 1;
  min-width: 0;
  justify-content: center;
  border: 1.5px dashed color-mix(in srgb, var(--gray-text) 34%, transparent);
}

.first span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.first:hover:not(:disabled),
.over .first {
  border-color: var(--sg-accent);
  background: var(--sg-accent-soft);
  color: var(--gray-text);
}

.chip {
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 9px;
  height: 32px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--gray-text) 9%, transparent);
  color: var(--gray-text);
  font-size: 16px;
}

.over .chip {
  background: var(--sg-accent-soft);
}

.chip img {
  flex: none;
  width: 44px;
  height: 32px;
  border-radius: 9px 0 0 9px;
  object-fit: cover;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.x {
  flex: none;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 9px;
}

.x svg {
  width: 15px;
  height: 15px;
}

.x:hover:not(:disabled) {
  background: color-mix(in srgb, var(--gray-text) 10%, transparent);
  color: var(--gray-text);
}

@media (max-width: 800px) {
  .image-box {
    gap: 4px;
    margin-right: 2px;
  }

  .again {
    padding: 0 8px;
    font-size: 15px;
  }
}
</style>

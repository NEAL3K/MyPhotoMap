<template>
  <div ref="row" class="album-sub">
    <p class="excerpt"><span ref="line">{{ firstLine }}</span></p>
    <button v-if="truncated" ref="trigger" type="button" class="read" :aria-label="ui('全文')" :aria-expanded="open"
      @click="open = true">
      <span>
        {{ ui('全文') }}
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
/** 相册内页标题旁的一行说明；一行放不下时给出「全文」，由 AlbumInterior 打开扉页（AlbumReader）。 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'

const props = defineProps<{ text: string }>()
/** 扉页是否打开；说明改短到一行放得下时自动关上。只是变宽后放得下不算，读到一半不打断 */
const open = defineModel<boolean>('open', { default: false })
const firstLine = computed(() => props.text.replace(/[\r\n][\s\S]*/, '…'))
const row = ref<HTMLElement>()
const line = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const truncated = ref(false)

// 只决定「全文」出不出现。比较单行原宽和未扣除按钮的整行宽度，否则放宽窗口后按钮本身会让文字继续溢出。
function measure() {
  if (!row.value || !line.value) return
  truncated.value = firstLine.value !== props.text ||
    line.value.getBoundingClientRect().width > row.value.getBoundingClientRect().width
}

let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(measure)
  observer.observe(row.value!)
  document.fonts.addEventListener('loadingdone', measure)
  measure()
})
onBeforeUnmount(() => {
  observer.disconnect()
  document.fonts.removeEventListener('loadingdone', measure)
})
watch(() => props.text, (text, old) => {
  const fitted = !truncated.value
  measure()
  if (!truncated.value && (!fitted || text.length < old.length)) open.value = false
}, { flush: 'post' })

defineExpose({ trigger })
</script>

<style scoped>
.album-sub {
  min-width: 0;
  flex: 1 1 0;
  max-width: 460px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  font-size: 14px;
  color: var(--p-muted);
}

.excerpt {
  margin: 0;
  white-space: pre;
  overflow: hidden;
  text-overflow: ellipsis;
}

button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #875413;
  cursor: pointer;
}

.excerpt:last-child,
.read {
  margin-right: auto;
}

.read {
  width: var(--read-width);
  height: 32px;
  margin-block: -6px;
  white-space: nowrap;
}

html.dark .read:not(:hover) {
  color: #dfc599;
}

.read span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 30px;
  border-radius: inherit;
  pointer-events: none;
}

svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.read:hover {
  color: var(--p-text);
  text-decoration: underline;
  text-underline-offset: 4px;
}

.read:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}

@media (max-width: 900px) {
  .album-sub {
    flex-basis: 100%;
  }

  .read {
    height: 44px;
    margin-block: -14px -9px;
    padding-top: 5px;
  }
}
</style>

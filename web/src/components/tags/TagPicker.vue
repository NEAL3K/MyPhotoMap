<template>
  <div ref="rootRef" class="tag-picker" :class="`v-${variant}`" role="dialog" :aria-label="ui('标签')" @click.stop @keydown.stop
    @mousedown="keepFocus">
    <input ref="inputRef" v-model="text" type="text" :maxlength="MAX_TAG_LENGTH" spellcheck="false" autocomplete="off"
      :placeholder="ui('输入标签，回车添加')" :aria-label="ui('输入标签')" @keydown.enter="onEnter" />
    <div v-if="rows.length || fresh" class="tp-list">
      <button v-if="fresh" type="button" class="tp-tag is-new" v-tooltip="tip(fresh)" @click="add(fresh)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><span>{{ fresh }}</span>
      </button>
      <button v-for="r in rows" :key="r.name" type="button" class="tp-tag" :class="`is-${r.state}`"
        :aria-pressed="r.state === 'some' ? 'mixed' : r.state === 'all'" v-tooltip="tip(r.name)" @click="emit('pick', r.name, r.state !== 'all')">
        <span>{{ r.name }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 加标签的小窗口，大图和画廊选中几张共用。只说要加还是要去掉，保存和提示由使用方做 */
import { computed, onMounted, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { usePickerDismiss } from '../../composables/pickerDismiss'
import { usePhotosStore } from '../../stores/photos'
import { MAX_TAG_LENGTH, countTags, tagKey } from '../../utils/photoTags'

const props = defineProps<{ photos: { id: string; userTags?: string[] }[]; variant: 'gallery' | 'viewer' }>()
const emit = defineEmits<{ close: []; pick: [tag: string, on: boolean] }>()

const store = usePhotosStore()
const rootRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const text = ref('')
/** 点小窗口里的空白和标签时，光标留在输入框里 */
function keepFocus(e: MouseEvent) {
  if (e.target !== inputRef.value) e.preventDefault()
}

const counts = computed(() => new Map(countTags(props.photos).map((t) => [tagKey(t.name), t.count])))
const has = (name: string) => counts.value.get(tagKey(name)) ?? 0

// 开着时顺序不变，点了一个不会跳走；新加的排到最前面。去掉到没有照片在用的，也留到关上，点错了可以再点回来
const order = ref(store.tags.map((t) => t.name))
watch(() => store.tags.map((t) => t.name), (names) => {
  const keys = new Set(order.value.map(tagKey))
  const added = names.filter(n => !keys.has(tagKey(n)))
  if (added.length) order.value = [...added, ...order.value]
})

const typed = computed(() => tagKey(text.value))
const rows = computed(() => order.value.filter((name) => tagKey(name).includes(typed.value)).map((name) => {
  const n = has(name)
  return { name, state: !n ? 'none' : n < props.photos.length ? 'some' : 'all' }
}))
/** 输入的字没有对应的标签时可以新建 */
const fresh = computed(() => typed.value && !order.value.some((name) => tagKey(name) === typed.value) ? text.value.trim().replace(/\s+/g, ' ') : '')

/** 选中很多张时先写明会改几张 */
function tip(name: string) {
  const total = props.photos.length
  if (total < 2) return ''
  const n = has(name)
  return n < total ? ui('加到 {0} 张', total - n) : ui('从 {0} 张去掉', n)
}

function add(name: string) {
  text.value = ''
  if (has(name) < props.photos.length) emit('pick', name, true)
}

function onEnter(e: KeyboardEvent) {
  // 输入法组字时的回车是确认候选词
  if (e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  if (typed.value) add(fresh.value || order.value.find((name) => tagKey(name) === typed.value)!)
}

usePickerDismiss(rootRef, {
  escape: () => emit('close'),
  outside: () => emit('close'),
  // 画廊的提示条紧贴小窗口上方。按下「撤销」时若先收起窗口，按钮会在松开前移走。
  inside: target => props.variant === 'gallery' && !!target.closest('.album-toast.v-gallery .toast-act'),
})
onMounted(() => inputRef.value?.focus({ preventScroll: props.variant !== 'viewer' }))
</script>

<style scoped>
.tag-picker {
  --tp-bg: var(--g-float-bg, #fffdf8);
  --tp-text: var(--g-text, #3a3225);
  --tp-muted: var(--g-text-muted, #8a7d66);
  --tp-border: var(--g-float-border, rgba(120, 95, 40, 0.16));
  --tp-hover: var(--g-float-hover, rgba(120, 95, 40, 0.07));
  --tp-gold: #b08a2e;
  --tp-gold-text: #8a6a14;
  --tp-w: 320px;
  --tp-h: 34px;

  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  z-index: 30;
  box-sizing: border-box;
  width: var(--tp-w);
  max-width: calc(100vw - 24px);
  padding: 10px;
  border: 1px solid var(--tp-border);
  border-radius: 13px;
  background: var(--tp-bg);
  backdrop-filter: blur(16px) saturate(1.2);
  color: var(--tp-text);
  font: 15px var(--font-kaiti);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28);
  transform: translateX(-50%);
}

html.dark .tag-picker,
.tag-picker.v-viewer {
  --tp-gold: #e2bd4f;
  --tp-gold-text: #f3d571;
}

.tag-picker.v-viewer {
  --tp-bg: var(--c-surface);
  --tp-text: #f2f2f2;
  --tp-muted: rgba(255, 255, 255, 0.55);
  --tp-border: rgba(255, 255, 255, 0.14);
  --tp-hover: rgba(255, 255, 255, 0.09);
  --tp-w: 100%;
  position: static;
  flex: 1 0 100%;
  padding: 9px;
  border-radius: 11px;
  background: #ffffff0a;
  box-shadow: none;
  --tp-h: 32px;

  backdrop-filter: none;
  font-size: 14px;
  transform: none;
}

input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 38px;
  padding: 0 11px;
  border: 1px solid var(--tp-border);
  border-radius: 9px;
  background: var(--tp-hover);
  color: inherit;
  font: inherit;
  outline: none;
}

input:focus {
  border-color: var(--tp-gold);
}

input::placeholder {
  color: var(--tp-muted);
}

.tp-list {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  max-height: 208px;
  margin-top: 10px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.tp-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  height: var(--tp-h);
  padding: 0 11px;
  border: 1px solid var(--tp-border);
  border-radius: 9px;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.tp-tag span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tp-tag:hover {
  background: var(--tp-hover);
}

/* 选中的照片都有 */
.tp-tag.is-all {
  border-color: var(--tp-gold);
  background: color-mix(in srgb, var(--tp-gold) 16%, transparent);
  color: var(--tp-gold-text);
}

/* 只有一部分有 */
.tp-tag.is-some {
  border: 1px dashed var(--tp-gold);
}

.tp-tag.is-new {
  border-style: dashed;
}

.tp-tag svg {
  flex: none;
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
}

.tp-tag:focus-visible {
  outline: 2px solid var(--tp-gold);
  outline-offset: 1px;
}
</style>

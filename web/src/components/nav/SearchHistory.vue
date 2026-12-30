<template>
  <!-- 点这里时焦点留在输入框 -->
  <div class="history" role="group" :aria-label="ui('搜索历史')" @mousedown.prevent>
    <header>
      <span>{{ ui('搜索历史') }}</span>
      <button type="button" class="clear" @click="emit('clear')">{{ ui('清空') }}</button>
    </header>
    <div ref="list" class="words" @keydown="onKey">
      <span v-for="w in words" :key="w" class="item">
        <button type="button" class="word" tabindex="-1" :disabled="disabled" v-tooltip.overflow="w" @click="emit('pick', w)">{{ w }}</button>
        <button type="button" class="remove" tabindex="-1" :aria-label="ui('删除“{0}”', w)" @click="emit('remove', w)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10m0-10L7 17" /></svg>
        </button>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 搜索框下面的历史：一行放多个，最多显示 5 行。从输入框按下箭头进来，方向键移动 */
import { nextTick, ref } from 'vue'
import { ui } from '../../composables/uiText'

defineProps<{ words: string[]; disabled?: boolean }>()
const emit = defineEmits<{ pick: [word: string]; remove: [word: string]; clear: []; /** 从第一行往上，回到输入框 */ leave: [] }>()

const list = ref<HTMLElement | null>(null)
/** 看得见的词。第 5 行以后被裁掉，键盘也不进去 */
function shown() {
  const all = Array.from(list.value?.querySelectorAll<HTMLElement>('.word') ?? [])
  const rows = [...new Set(all.map((b) => b.getBoundingClientRect().top))]
  return rows.length > 5 ? all.filter((b) => b.getBoundingClientRect().top < rows[5]) : all
}
/** 上一行或下一行里，左右位置最近的那个 */
function beside(all: HTMLElement[], from: HTMLElement, step: 1 | -1) {
  const at = (b: HTMLElement) => b.getBoundingClientRect()
  const middle = (b: HTMLElement) => at(b).left + at(b).width / 2
  const rows = [...new Set(all.map((b) => at(b).top))]
  const top = rows[rows.indexOf(at(from).top) + step]
  return all.filter((b) => at(b).top === top).sort((a, b) => Math.abs(middle(a) - middle(from)) - Math.abs(middle(b) - middle(from)))[0]
}
async function onKey(e: KeyboardEvent) {
  const all = shown()
  const i = all.indexOf(document.activeElement as HTMLElement)
  if (i < 0) return
  if (e.key === 'Delete') {
    e.preventDefault()
    emit('remove', all[i].textContent!)
    await nextTick()
    const left = shown()
    left[Math.min(i, left.length - 1)]?.focus()
    return
  }
  const steps: Record<string, () => HTMLElement | undefined> = {
    ArrowLeft: () => all[i - 1], ArrowRight: () => all[i + 1],
    ArrowUp: () => beside(all, all[i], -1), ArrowDown: () => beside(all, all[i], 1),
  }
  if (!steps[e.key]) return
  e.preventDefault()
  const next = steps[e.key]()
  if (next) next.focus()
  else if (e.key === 'ArrowUp') emit('leave')
}
defineExpose({ focus: () => shown()[0]?.focus() })
</script>

<style scoped>
.history {
  position: absolute;
  top: calc(100% + 8px);
  right: -1px;
  left: -1px;
  z-index: 1;
  padding: 14px 18px 18px;
  border: 1px solid var(--gray-line);
  border-radius: 13px;
  background: var(--gray-panel);
  color: var(--gray-text);
  font-size: 16px;
  box-shadow: 0 14px 40px rgb(0 0 0 / 22%);
}

html.dark .history {
  box-shadow: 0 14px 40px #0008;
}

header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 32px;
  margin-bottom: 9px;
  font-size: 17px;
}

button {
  padding: 0;
  border: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.clear {
  height: 32px;
  margin-right: -8px;
  padding: 0 8px;
  border-radius: 8px;
  background: none;
  color: var(--gray-muted);
  font-size: 16px;
}

.clear:hover {
  background: color-mix(in srgb, var(--gray-text) 8%, transparent);
  color: var(--gray-text);
}

/* 5 行高 34px，中间隔 10px，再多的裁掉。四周多留 9px，露在外面的小叉不会被裁 */
.words {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  box-sizing: border-box;
  max-height: 228px;
  margin: -9px;
  padding: 9px;
  overflow: hidden;
}

.item {
  position: relative;
  max-width: min(340px, 100%);
}

.word {
  display: block;
  width: 100%;
  height: 34px;
  padding: 0 14px;
  overflow: hidden;
  border-radius: 9px;
  background: color-mix(in srgb, var(--gray-text) 9%, transparent);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item:hover .word {
  background: color-mix(in srgb, var(--gray-text) 16%, transparent);
}

.remove {
  position: absolute;
  top: -7px;
  right: -7px;
  display: none;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--gray-text) 55%, var(--gray-panel));
  color: var(--gray-panel);
}

/* 小叉看着小，能点的范围是 32px */
.remove::before {
  position: absolute;
  inset: -6px;
  content: '';
}

.item:hover .remove {
  display: grid;
}

.remove:hover {
  background: var(--gray-text);
}

svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.6;
  stroke-linecap: round;
}
</style>

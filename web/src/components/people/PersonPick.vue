<template>
  <DialogShell :title="title" :width="640" :busy="busy" class="pick-shell" initial-focus=".name" @close="emit('close')">
    <form v-if="create || named" class="find" @submit.prevent="submit">
      <input v-model="name" class="name" type="text" maxlength="40" :placeholder="create ? ui('查找或输入新名字') : ui('查找人物')"
        :aria-label="create ? ui('查找或输入新名字') : ui('查找人物')" autocomplete="off" spellcheck="false" :disabled="busy" />
    </form>
    <!-- 高度固定：边输入边收窄时窗口不跳 -->
    <ul v-if="choices.length" class="list">
      <li v-for="p in shown" :key="p.id">
        <button type="button" class="person" :class="{ selected: multi && picked.has(p.id) }" :aria-pressed="multi ? picked.has(p.id) : undefined" :disabled="busy"
          :aria-label="`${p.name ?? ui('未命名')} ${ui('{0} 张', p.photoCount)}`" @click="choose(p.id)">
          <span class="face">
            <PersonAvatar :cover="p.cover" :name="p.name" />
            <SelectionMark v-if="multi && picked.has(p.id)" :selected="true" />
          </span>
          <span v-if="p.name" class="person-name">{{ p.name }}</span>
          <span class="person-n">{{ ui('{0} 张', p.photoCount) }}</span>
        </button>
      </li>
    </ul>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">{{ ui('取消') }}</button>
      <button v-if="multi" type="button" class="ds-btn primary" :disabled="busy || !picked.size" @click="emit('picks', [...picked])">{{ ui('合并') }}</button>
      <button v-else-if="create" type="button" class="ds-btn primary" :disabled="busy || !name.trim()" @click="submit">{{ same ? ui('移到「{0}」', same.name!) : ui('新建人物') }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ui } from '../../composables/uiText'
import { fetchSimilar, type PersonSummary } from '../../utils/peopleApi'
import SelectionMark from '../gallery/SelectionMark.vue'
import DialogShell from '../album/DialogShell.vue'
import PersonAvatar from './PersonAvatar.vue'

/** 选人物：最像的排在前面。移动时点一位就是选定，也可以另取名字；合并时可以勾几位 */
const props = defineProps<{
  title: string
  people: PersonSummary[]
  /** 不列出的人物：自己、同一张照片里已经有的 */
  exclude?: number[]
  /** 按和谁、和哪几张脸相像来排 */
  like?: { personId: number } | { refs: string[] }
  create?: boolean
  multi?: boolean
  busy?: boolean
  error?: string
}>()
const emit = defineEmits<{ (e: 'pick', to: { personId: number } | { name: string }): void; (e: 'picks', ids: number[]): void; (e: 'close'): void }>()

const name = ref('')
const picked = ref(new Set<number>())
// 排好序再显示，免得正要点时换了位置；算不出相似就按原来的顺序
const rank = ref<Map<number, number> | null>(props.like ? null : new Map())
onMounted(async () => {
  if (props.like) rank.value = new Map((await fetchSimilar(props.like).catch((): number[] => [])).map((id, i) => [id, i] as const))
})
const choices = computed(() => props.people.filter((p) => !props.exclude?.includes(p.id)))
const named = computed(() => choices.value.some((p) => p.name))
const sorted = computed(() => {
  const at = rank.value
  return at ? [...choices.value].sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || 0) : []
})
const shown = computed(() => {
  const q = name.value.trim().toLowerCase()
  // 隐藏的人物只有按名字找时才列出
  return sorted.value.filter((p) => (q ? p.name?.toLowerCase().includes(q) : !p.hidden))
})
// 写的就是已有人物的名字，直接选这个人
const same = computed(() => choices.value.find((p) => p.name && p.name.toLowerCase() === name.value.trim().toLowerCase()))

function choose(id: number) {
  if (!props.multi) return emit('pick', { personId: id })
  const next = new Set(picked.value)
  if (!next.delete(id)) next.add(id)
  picked.value = next
}
function submit() {
  const text = name.value.trim()
  if (!text || props.busy || !props.create) return
  emit('pick', same.value ? { personId: same.value.id } : { name: text })
}
</script>

<style scoped>
.pick-shell {
  --p-text: var(--ui-text-highlighted);
  --p-muted: var(--ui-text-muted);
  --p-line: var(--ui-border-accented);
  position: fixed;
  inset: 0;
  z-index: 1200;
  font-family: var(--font-kaiti);
}

.pick-shell button,
.pick-shell input {
  font-family: inherit;
}

.find {
  margin-bottom: 12px;
}

.name {
  box-sizing: border-box;
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border: 1px solid var(--p-line);
  border-radius: 8px;
  background: transparent;
  color: var(--p-text);
  font-size: var(--pf-main, 16px);
}

.name:focus {
  outline: none;
  border-color: var(--sg-accent);
}

.list {
  --avatar: 84px;
  --g-accent: var(--sg-accent);
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  align-content: start;
  gap: 6px 4px;
  height: min(420px, 50vh);
  margin: 0 -10px;
  padding: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  list-style: none;
}

.person {
  display: flex;
  flex-direction: column;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  padding: 8px 4px;
  border: none;
  border-radius: 10px;
  background: none;
  color: var(--p-text);
  cursor: pointer;
}

.person:hover,
.person.selected {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.face {
  position: relative;
  border-radius: 50%;
}

.person.selected .face {
  box-shadow: 0 0 0 3px var(--sg-accent);
}

.face :deep(.select-mark) {
  top: -2px;
  left: -2px;
}

.person-name {
  max-width: 100%;
  margin-top: 6px;
  overflow: hidden;
  font-size: var(--pf-main, 16px);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.person-n {
  margin-top: 3px;
  color: var(--p-muted);
  font-size: var(--pf-sub, 14px);
  font-variant-numeric: tabular-nums;
}

.person:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.error {
  margin: 10px 0 0;
  color: #b4472c;
  font-size: var(--pf-sub, 14px);
}

html.dark .error {
  color: #e48a6c;
}
</style>

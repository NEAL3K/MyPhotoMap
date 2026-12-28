<template>
  <DialogShell :title="title" :width="440" :busy="busy" class="pick-shell" :initial-focus="choices.length ? '.person' : '.name'" @close="emit('close')">
    <ul v-if="choices.length" class="list">
      <li v-for="p in shown" :key="p.id">
        <button type="button" class="person" :disabled="busy" @click="emit('pick', { personId: p.id })">
          <PersonAvatar :cover="p.cover" :name="p.name" />
          <span class="person-name">{{ p.name }}</span>
          <span class="person-n">{{ ui('{0} 张', p.photoCount) }}</span>
        </button>
      </li>
    </ul>
    <form v-if="create" class="new" @submit.prevent="submit">
      <input v-model="name" class="name" type="text" maxlength="40" :placeholder="choices.length ? ui('新名字') : ui('名字')" :aria-label="ui('名字')"
        autocomplete="off" spellcheck="false" :disabled="busy" />
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">{{ ui('取消') }}</button>
      <button v-if="create" type="button" class="ds-btn primary" :disabled="busy || !name.trim()" @click="submit">{{ confirmLabel ?? ui('确认') }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ui } from '../../composables/uiText'
import type { PersonSummary } from '../../utils/peopleApi'
import DialogShell from '../album/DialogShell.vue'
import PersonAvatar from './PersonAvatar.vue'

/** 选一个已有人物，或另取名字。输入名字时，已有人物按输入的内容收窄 */
const props = defineProps<{
  title: string
  people: PersonSummary[]
  /** 不列出的人物：已排除的、同一张照片里已经有的 */
  exclude?: number[]
  create?: boolean
  initial?: string
  confirmLabel?: string
  busy?: boolean
  error?: string
}>()
const emit = defineEmits<{ (e: 'pick', to: { personId: number } | { name: string }): void; (e: 'close'): void }>()

const name = ref(props.initial ?? '')
const choices = computed(() => props.people.filter((p) => !props.exclude?.includes(p.id)))
const shown = computed(() => {
  const q = name.value.trim().toLowerCase()
  const hits = q ? choices.value.filter((p) => p.name.toLowerCase().includes(q)) : []
  return hits.length ? hits : choices.value
})

function submit() {
  const text = name.value.trim()
  if (!text || props.busy) return
  // 写的就是已有人物的名字，直接选这个人
  const same = choices.value.find((p) => p.name.toLowerCase() === text.toLowerCase())
  emit('pick', same ? { personId: same.id } : { name: text })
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

.list {
  max-height: min(380px, 48vh);
  margin: 0 -10px 12px;
  padding: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  list-style: none;
}

.person {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 7px 10px;
  border: none;
  border-radius: 10px;
  background: none;
  color: var(--p-text);
  font-size: 17px;
  text-align: left;
  cursor: pointer;
}

.person:hover {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.person-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.person-n {
  color: var(--p-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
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
  font-size: 16px;
}

.name:focus {
  outline: none;
  border-color: var(--sg-accent);
}

.person:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.error {
  margin: 10px 0 0;
  color: #b4472c;
  font-size: 14px;
}

html.dark .error {
  color: #e48a6c;
}
</style>

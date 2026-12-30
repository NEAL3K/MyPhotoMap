<template>
  <DialogShell :title="shared.length ? ui('这些照片里同时有要合并的人物') : ui('合并后用谁的名字？')" :width="520" :busy="busy" class="merge-shell" initial-focus=".ds-foot button" @close="emit('close')">
    <ul v-if="shared.length" class="photos">
      <li v-for="p in photos" :key="p.id">
        <button type="button" class="photo" :aria-label="`${ui('查看')} ${p.title ?? ''}`" @click="emit('view', p.id, shared)">
          <img :src="p.thumbnailUrl" alt="" loading="lazy" decoding="async" />
        </button>
      </li>
    </ul>
    <div v-else class="names" role="radiogroup" :aria-label="ui('合并后用谁的名字？')">
      <button v-for="p in named" :key="p.id" type="button" class="who" role="radio" :aria-checked="p.id === into" :class="{ on: p.id === into }" @click="into = p.id">
        <PersonAvatar :cover="p.cover" :name="p.name" />
        <span>{{ p.name }}</span>
      </button>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">{{ shared.length ? ui('关闭') : ui('取消') }}</button>
      <button v-if="!shared.length" type="button" class="ds-btn primary" :disabled="busy" @click="emit('merge', into)">{{ ui('合并') }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import type { PersonSummary } from '../../utils/peopleApi'
import DialogShell from '../album/DialogShell.vue'
import PersonAvatar from './PersonAvatar.vue'

/** 合并前要主人决定的两种情况：几位都有名字；同一张照片里同时有他们，先看照片里是谁认错了 */
const props = defineProps<{ people: PersonSummary[]; shared: string[]; initial: number; busy?: boolean; error?: string }>()
const emit = defineEmits<{ (e: 'merge', into: number): void; (e: 'view', photoId: string, ids: string[]): void; (e: 'close'): void }>()

const into = ref(props.initial)
const named = computed(() => props.people.filter((p) => p.name))
const store = usePhotosStore()
const photos = computed(() => {
  const ids = new Set(props.shared)
  return store.items.filter((p) => ids.has(p.id))
})
</script>

<style scoped>
.merge-shell {
  --p-text: var(--ui-text-highlighted);
  --p-muted: var(--ui-text-muted);
  --p-line: var(--ui-border-accented);
  position: fixed;
  inset: 0;
  z-index: 1200;
  font-family: var(--font-kaiti);
}

.merge-shell :deep(button) {
  font-family: inherit;
}

.names {
  --avatar: 84px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.who {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 112px;
  padding: 10px 4px;
  border: 0;
  border-radius: 10px;
  background: none;
  color: var(--p-text);
  font-size: var(--pf-main, 16px);
  cursor: pointer;
}

.who span:last-child {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.who:hover,
.who.on {
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.who.on :deep(.avatar) {
  box-shadow: 0 0 0 3px var(--sg-accent);
}

.photos {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  max-height: min(400px, 50vh);
  margin: 0;
  padding: 3px;
  overflow-y: auto;
  list-style: none;
}

.photo {
  display: block;
  width: 100%;
  aspect-ratio: 3 / 2;
  padding: 0;
  overflow: hidden;
  border: 0;
  border-radius: 8px;
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
  cursor: pointer;
}

.photo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.who:focus-visible,
.photo:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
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

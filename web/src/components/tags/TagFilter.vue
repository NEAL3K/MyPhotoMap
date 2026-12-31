<template>
  <div v-if="names.length" class="tag-filter" role="group" :aria-label="ui('标签')">
    <span v-if="!bare" aria-hidden="true">{{ ui('标签') }}</span>
    <div class="tf-row">
      <button v-for="name in names" :key="name" type="button" :aria-pressed="selected.has(tagKey(name))" @click="toggle(name)">
        <span v-tooltip.overflow="name">{{ name }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 筛选里的「标签」一行，画廊的筛选弹窗和按条件收录的相册共用：可以选几个，照片有其中任意一个就留下 */
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import { tagKey, uniqueTags } from '../../utils/photoTags'

const props = defineProps<{ value: string[]; /** 不写标题，用在已经写明是标签的浮层里 */ bare?: boolean }>()
const emit = defineEmits<{ choose: [value: string[] | undefined] }>()

const store = usePhotosStore()
const selected = computed(() => new Set(props.value.map(tagKey)))
/** 选着的已经没有照片在用时也列出来，才能去掉 */
const names = computed(() => {
  const used = store.tags.map((t) => t.name)
  return uniqueTags([...used, ...props.value])
})

function toggle(name: string) {
  const key = tagKey(name)
  const next = selected.value.has(key) ? props.value.filter(v => tagKey(v) !== key) : [...props.value, name]
  emit('choose', next.length ? next : undefined)
}
</script>

<style scoped>
.tag-filter {
  display: grid;
  gap: 6px;
  align-content: start;
}

.tf-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-height: 40px;
}

button {
  max-width: 220px;
  height: 36px;
  padding: 0 13px;
  border: 1px solid var(--p-line);
  border-radius: 9px;
  background: var(--sf-field, transparent);
  color: var(--p-text);
  font: inherit;
  font-size: 16px;
  cursor: pointer;
}

button span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

button:hover {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

button[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--gold) 55%, transparent);
  color: var(--gold);
}

button:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 2px;
}
</style>

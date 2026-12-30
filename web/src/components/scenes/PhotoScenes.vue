<template>
  <section v-if="scenes.tags.value.length" class="info-group">
    <h3 class="group-title">{{ ui('场景与物品') }}</h3>
    <div class="tags">
      <template v-for="tag in scenes.tags.value" :key="tag.id">
        <button type="button" class="tag" :aria-expanded="open === tag.id" @click="open = open === tag.id ? '' : tag.id">
          {{ uiLabel(tag.label) }}
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6l5 5 5-5" /></svg>
        </button>
        <button v-if="open === tag.id" type="button" class="tag wrong" :disabled="readOnly || scenes.busy.value"
          @click="scenes.exclude(tag)">{{ ui('不是{0}', uiLabel(tag.label)) }}</button>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
/** 大图信息栏里的场景标签。没有标签时整块不显示 */
import { ref, watch } from 'vue'
import { ui, uiLabel } from '../../composables/uiText'
import type { PhotoScenes } from './usePhotoScenes'

const props = defineProps<{ scenes: PhotoScenes; readOnly?: boolean }>()
const open = ref('')
watch(props.scenes.tags, (tags) => { if (!tags.some((t) => t.id === open.value)) open.value = '' })
</script>

<style scoped>
.group-title {
  margin: 0 0 10px;
  color: var(--c-group);
  font-family: var(--font-data-cjk);
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.1em;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid var(--c-divider);
  border-radius: 99px;
  background: var(--c-link-bg);
  color: var(--v-text);
  font-family: var(--font-kaiti);
  font-size: 15px;
  cursor: pointer;
}

.tag:hover:not(:disabled) {
  background: var(--c-link-hover);
}

.wrong {
  background: none;
}

.tag:disabled {
  opacity: 0.5;
  cursor: default;
}

.tag:focus-visible {
  outline: 2px solid var(--v-text);
  outline-offset: 2px;
}
</style>

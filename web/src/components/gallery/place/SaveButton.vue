<template>
  <p v-if="error" class="pe-hint pe-err" role="alert">{{ error }}</p>
  <slot />
  <div class="pe-save-row" :class="{ split }">
    <button v-tooltip="blocked" type="button" class="act-btn primary pe-save" :disabled="saving" :aria-disabled="blocked ? 'true' : undefined"
      :aria-label="label" :aria-description="blocked || undefined" @click="!blocked && emit('save')">{{ label }}</button>
    <RowMenu v-if="split" class="pe-save-mode" :choice-label="ui('保存方式')" :items="items" :disabled="saving" upward>
      <template #trigger>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 5-5 5 5"/></svg>
      </template>
    </RowMenu>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ui } from '../../../composables/uiText'
import RowMenu from '../../library/RowMenu.vue'

const props = defineProps<{ blocked: string; saving: boolean; error: string; split?: boolean }>()
const emit = defineEmits<{ (e: 'save'): void }>()
const nameOnly = defineModel<boolean>('nameOnly', { default: false })
const label = computed(() => ui(props.split && nameOnly.value ? '仅更新地名' : '保存'))
const items = computed(() => [
  {
    label: ui('更新地名，地图采用新坐标'),
    help: ui('仅在软件内生效，不会改动原图文件'),
    checked: !nameOnly.value, action: () => { nameOnly.value = false },
  },
  { label: ui('仅更新地名'), checked: nameOnly.value, action: () => { nameOnly.value = true } },
])
</script>

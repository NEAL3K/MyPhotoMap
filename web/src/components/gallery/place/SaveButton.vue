<template>
  <p v-if="error || reserveError" class="pe-hint" :class="{ 'pe-err': error, 'pe-reserved': reserveError }" :role="error ? 'alert' : undefined">{{ error }}</p>
  <div class="pe-save-row" :class="{ split }">
    <button v-tooltip="blocked" type="button" class="act-btn primary pe-save" :disabled="saving" :aria-disabled="blocked ? 'true' : undefined"
      :aria-label="label" :aria-description="blocked || undefined" @click="!blocked && emit('save')">{{ label }}</button>
    <RowMenu v-if="split" class="pe-save-mode" :choice-label="en ? 'Save options' : '保存方式'" :items="items" :disabled="saving" upward>
      <template #trigger>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 5-5 5 5"/></svg>
      </template>
    </RowMenu>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import RowMenu from '../../library/RowMenu.vue'

const props = defineProps<{ blocked: string; saving: boolean; error: string; split?: boolean; reserveError?: boolean }>()
const emit = defineEmits<{ (e: 'save'): void }>()
const nameOnly = defineModel<boolean>('nameOnly', { default: false })
const en = document.documentElement.lang.startsWith('en')
const only = en ? 'Update name only' : '仅更新地名'
const label = computed(() => props.split && nameOnly.value ? only : en ? 'Save' : '保存')
const items = computed(() => [
  {
    label: en ? 'Update name and use new map coordinates' : '更新地名，地图采用新坐标',
    help: en ? 'Only applies in this app. Original files stay unchanged.' : '仅在软件内生效，不会改动原图文件',
    checked: !nameOnly.value, action: () => { nameOnly.value = false },
  },
  { label: only, checked: nameOnly.value, action: () => { nameOnly.value = true } },
])
</script>

<template>
  <p v-if="error" class="pe-hint pe-err" role="alert">{{ error }}</p>
  <div v-if="$slots.default || action" class="pe-foot">
    <span v-if="action?.warning" class="pe-restore-warning">{{ action.warning }}</span>
    <slot />
    <button v-if="action" type="button" class="pe-link" :disabled="saving || restoreBlocked" v-tooltip="action.tip"
      :aria-label="action.label" :aria-description="action.description || undefined" @click="emit('restore')">{{ action.label }}</button>
  </div>
  <div ref="saveRow" class="pe-save-row" :class="{ split }">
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
import { computed, nextTick, ref, useSlots, watch } from 'vue'
import type { restoreButton } from './restoreText'
import { ui } from '../../../composables/uiText'
import RowMenu from '../../library/RowMenu.vue'

const props = defineProps<{
  blocked: string
  saving: boolean
  error: string
  split?: boolean
  action?: ReturnType<typeof restoreButton> | null
  restoreBlocked?: boolean
}>()
const emit = defineEmits<{ (e: 'save'): void; (e: 'restore'): void }>()
const slots = useSlots()
const saveRow = ref<HTMLElement | null>(null)

// 窄屏整页滚动。提示变化时，仅在已滚到底的情况下保持操作行在吸底的保存按钮上方。
watch([() => props.error, () => props.action?.warning, () => props.action?.label], async () => {
  if (!slots.default && !props.action) return
  const main = saveRow.value?.closest<HTMLElement>('.pe-main')
  if (!main?.scrollTop || main.scrollHeight - main.clientHeight - main.scrollTop > 1) return
  await nextTick()
  main.scrollTop = main.scrollHeight
})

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

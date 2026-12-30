<template>
  <SegmentedControl :aria-label="ui('格式偏好')" :options="options" v-model="mode" :disabled="busy" @keydown="move" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { PickMode } from '../../composables/picks'
import { ui } from '../../composables/uiText'
import SegmentedControl from '../settings/SegmentedControl.vue'

const props = defineProps<{ busy?: boolean }>()
const mode = defineModel<PickMode>({ required: true })
const options = computed(() => [
  { value: 'raw', label: ui('优先 RAW') }, { value: 'jpeg', label: ui('优先 JPEG') }, { value: 'both', label: ui('两种都要') },
] as const)

function move(e: KeyboardEvent) {
  if (props.busy || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
  e.preventDefault()
  const i = options.value.findIndex((o) => o.value === mode.value)
  const btn = (e.currentTarget as HTMLElement).querySelectorAll('button')[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3]
  btn.focus()
  btn.click()
}
</script>

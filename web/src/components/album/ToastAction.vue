<template>
  <button type="button" :disabled="disabled" @click="run">{{ action.label }}</button>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { noticeButton, type NoticeAction } from '../../composables/useNotice'

const props = defineProps<{ action: NoticeAction; disabled?: boolean }>()
const { run, onKey } = noticeButton(props)
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

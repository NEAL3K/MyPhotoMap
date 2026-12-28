<template>
  <Teleport to="body">
    <ConfirmDialog v-if="cancelAsk && copy && !direct" :title="copy.title" :message="copy.body"
      :confirm-label="copy.confirm" skip-id="task.cancel" :busy="busy" @confirm="confirm" @cancel="cancelAsk = null" />
  </Teleport>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed, ref, watch } from 'vue'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import { cancelAsk, cancelCopy, cancelTask } from '../../composables/tasks'
import { isSkipped, repeatedClick, rememberConfirm, type ConfirmChoice } from '../../composables/confirmSkip'
import { showResult } from '../../composables/useNotice'

const busy = ref(false)
const direct = ref(false)
const copy = computed(() => cancelAsk.value && cancelCopy(cancelAsk.value))

watch(cancelAsk, (task) => {
  direct.value = !!task && isSkipped('task.cancel')
  if (direct.value && repeatedClick('task.cancel')) cancelAsk.value = null
  else if (direct.value) void confirm()
})

async function confirm(id?: ConfirmChoice) {
  const task = cancelAsk.value
  if (!task || busy.value) return
  busy.value = true
  try {
    await cancelTask(task.id)
    showResult(task.status === 'queued' ? ui('已取消排队') : ui('已请求停止任务'))
    await rememberConfirm(id)
  } catch (e) {
    showResult((e as Error).message || ui('取消失败'), true)
  } finally {
    busy.value = false
    cancelAsk.value = null
  }
}
</script>

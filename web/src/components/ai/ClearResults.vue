<template>
  <Teleport to="body">
    <ConfirmDialog class="settings-dialog" :class="pageText" :title="ui('清除 {0} 的{1}结果？', name, ui(taskNames[task]))" :confirm-label="ui('清除')" danger :busy="busy" :error="error"
      @confirm="clear" @cancel="emit('close')">
      <p>{{ ui('会清除已经识别的 {0} 张，并关闭{1}。', count.toLocaleString(), ui(taskNames[task])) }}{{ task === 'facial-recognition' ? ui('照片、你起的名字和手动整理过的内容都保留。') : ui('照片不受影响。') }}</p>
    </ConfirmDialog>
  </Teleport>
</template>

<script setup lang="ts">
/** 清除一个图库一项的识别结果，并关闭这一项 */
import { ref } from 'vue'
import { changeAi } from '../../composables/ai'
import { ui } from '../../composables/uiText'
import { aiApi, type AiTask } from '../../utils/aiApi'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import { usePageText } from '../page/pageText'
import { taskNames } from './models'

const props = defineProps<{ task: AiTask; root: string | null; name: string; count: number }>()
const emit = defineEmits<{ close: [] }>()
const pageText = usePageText()
const busy = ref(false)
const error = ref('')
async function clear() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await changeAi(aiApi.clear(props.task, [props.root]))
    emit('close')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

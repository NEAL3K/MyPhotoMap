<template>
  <Teleport to="body">
    <ConfirmDialog v-if="recheckAsk" class="settings-dialog" :class="pageText" :title="`全部重新核对${KIND_NAME[recheckAsk.kind]}？`" confirm-label="重新核对"
      @confirm="run" @cancel="recheckAsk = null">
      <p>会重新核对「{{ recheckAsk.view.name }}」的 {{ recheckAsk.view.total.toLocaleString() }} 张照片。完成前保留现有分组，已忽略的照片对不受影响。</p>
    </ConfirmDialog>
  </Teleport>
</template>

<script setup lang="ts">
import { KIND_NAME, recheckAsk, updateDup } from '../../composables/duplicates'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import { usePageText } from '../page/pageText'
const pageText = usePageText()
function run() {
  const ask = recheckAsk.value
  recheckAsk.value = null
  if (ask) updateDup([ask.view], ask.kind)
}
</script>

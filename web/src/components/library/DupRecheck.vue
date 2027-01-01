<template>
  <Teleport to="body">
    <ConfirmDialog v-if="recheckAsk" class="settings-dialog" :class="pageText" :title="ui('全部重新核对{0}？', KIND_NAME[recheckAsk.kind])" :confirm-label="ui('重新核对')"
      @confirm="run" @cancel="recheckAsk = null">
      <p>{{ ui('会重新核对「{0}」的 {1} 张照片。完成前保留现有分组，已忽略的照片对不受影响。', recheckAsk.view.name, recheckAsk.view.total.toLocaleString()) }}</p>
    </ConfirmDialog>
  </Teleport>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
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

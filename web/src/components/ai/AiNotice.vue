<template>
  <span v-if="state && (offline || fault)" class="notice" role="status">
    <i aria-hidden="true" />{{ fault || ui('没有连接 {0}', service) }}
    <HelpTip v-if="offline && !immich" :text="ui('双击电脑右下角的 MyPhotoMap AI 图标，点「启动」。已经识别的结果照常能用。')" />
    <button type="button" class="act-btn" :disabled="checking" @click="recheck">{{ checking ? ui('检测中…') : ui('重新检测') }}</button>
  </span>
  <span v-else-if="state?.paused" class="notice" role="status">
    <i aria-hidden="true" />{{ ui('识别已暂停') }}
    <button type="button" class="act-btn" @click="actAi(() => aiApi.setPaused(false))">{{ ui('继续') }}</button>
  </span>
</template>

<script setup lang="ts">
/** 「智能识别」标题旁：没有连上或暂停时写明，并能马上处理。正常时不显示 */
import { aiState as state } from '../../composables/ai'
import { ui } from '../../composables/uiText'
import { showResult } from '../../composables/useNotice'
import { aiApi } from '../../utils/aiApi'
import HelpTip from '../settings/HelpTip.vue'
import { actAi, useAiConnection } from './connection'

const { immich, service, fault, offline, checking, checkError, check } = useAiConnection()
async function recheck() {
  await check()
  if (checkError.value) showResult(checkError.value, true)
}
</script>

<style scoped>
.notice {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  font-size: var(--sd-fs-cap);
  font-weight: 400;
  letter-spacing: 0;
  color: var(--ui-text-highlighted);
}

i {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--sd-warn);
}

.act-btn {
  height: auto;
  padding: 5px 10px;
  font-size: inherit;
  color: inherit;
  white-space: nowrap;
}
</style>

<template>
  <p v-if="error && !state" class="desc is-error" role="alert">{{ ui('读取失败：{0}', displayError(error)) }}</p>
  <template v-else-if="state">
    <div class="ai-row">
      <span class="row-label">{{ usingImmich(state) ? 'Immich ML' : 'MyPhotoMap AI' }}</span>
      <span class="link" role="status">
        <i :class="{ on: state.connected && !state.failure }" aria-hidden="true"></i>{{ linkText }}
        <HelpTip v-if="offline && !usingImmich(state)" :text="ui('双击电脑右下角的 MyPhotoMap AI 图标，点「启动」。')" />
      </span>
      <div class="end">
        <button type="button" class="act-btn" :disabled="checking" @click="check">{{ checking ? ui('检测中…') : ui('重新检测') }}</button>
      </div>
      <p v-if="checkError" class="desc is-error" role="alert">{{ checkError }}</p>
    </div>

    <template v-if="shown.length">
      <h3>{{ ui('模型') }}<HelpTip :text="ui('换了模型，照片要重新识别。识别完之前，原来的结果还能用。')" /></h3>
      <ModelRow v-for="f in shown" :key="f.task" :feature="f" :connected="state.connected && !state.failure" />
    </template>

    <div class="ai-row compat">
      <span class="row-label">{{ ui('兼容连接') }}<HelpTip :text="ui('以前用 MT Photos AI 或 Immich 识别过的，可以继续连接。新安装不需要。')" /></span>
      <div class="end">
        <button type="button" class="act-btn" :aria-label="ui('设置兼容连接')" @click="compat = true">{{ ui('设置…') }}</button>
      </div>
    </div>
    <CompatDialog v-if="compat" :state="state" @close="compat = false" />
  </template>
</template>

<script setup lang="ts">
/** 设置 →「智能识别」：有没有连上识别服务、三项功能用哪个模型、兼容连接。每个图库开启或关闭在图库里 */
import { computed, ref } from 'vue'
import { changeAi, useAi } from '../../../composables/ai'
import { ui } from '../../../composables/uiText'
import { displayError } from '../../../locales/errors'
import { aiApi } from '../../../utils/aiApi'
import CompatDialog from '../../ai/CompatDialog.vue'
import ModelRow from '../../ai/ModelRow.vue'
import { usingImmich } from '../../ai/models'
import HelpTip from '../HelpTip.vue'

const { state, error } = useAi()
const compat = ref(false)
/** 从没连上过时还不知道有哪些模型 */
const shown = computed(() => state.value!.features.filter(f => f.provider === 'mt' || f.model))
const offline = computed(() => !state.value!.connected && (!state.value!.failure || state.value!.failure.code === 'offline'))
const linkText = computed(() => {
  const { connected, failure } = state.value!
  if (failure && failure.code !== 'offline') return displayError(failure.message)
  return connected ? ui('已连接') : ui('没有连接')
})

const checking = ref(false)
const checkError = ref('')
async function check() {
  if (checking.value) return
  checking.value = true
  checkError.value = ''
  try {
    await changeAi(aiApi.refresh())
    // 以前手动填过的地址连不上时，重新找本机的 MyPhotoMap AI
    if (!state.value!.connected && state.value!.source === 'manual' && !usingImmich(state.value)) {
      await aiApi.automatic().then(() => changeAi(aiApi.state()), () => {})
    }
  } catch (e) {
    checkError.value = (e as Error).message
  } finally {
    checking.value = false
  }
}
</script>

<style scoped src="../../ai/aiRow.css"></style>
<style scoped>
.link {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-body);
}

.link i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--sd-warn);
}

.link i.on {
  background: var(--sd-ok);
}

h3 {
  margin: 22px 0 4px;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-body);
  font-weight: 600;
}

.compat {
  margin-top: 22px;
}
</style>

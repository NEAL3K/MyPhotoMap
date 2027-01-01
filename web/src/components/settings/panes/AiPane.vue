<template>
  <p v-if="error && !state" class="desc is-error" role="alert">{{ ui('读取失败：{0}', displayError(error)) }}</p>
  <template v-else-if="state">
    <div class="ai-row">
      <span class="row-label">{{ service }}</span>
      <span class="link" role="status">
        <i :class="{ on: state.connected && !state.failure }" aria-hidden="true"></i>{{ linkText }}
        <HelpTip v-if="offline && !immich" :text="ui('双击电脑右下角的 MyPhotoMap AI 图标，点「启动」。')" />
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

    <div v-if="state.batch" class="ai-row batch">
      <span class="row-label">{{ ui('批量识别') }}<HelpTip :text="batchTips" /></span>
      <SegmentedControl :aria-label="ui('批量识别')" :options="modes" :model-value="state.batch.mode" :disabled="savingBatch" @update:model-value="saveBatch">
        <template #default="{ option }">
          {{ option.label }}
          <span v-if="option.value === state.batch.recommended" class="recommended">{{ isEnglish ? ui('建议值') : ui('建议') }}</span>
        </template>
      </SegmentedControl>
      <span class="end muted" role="status">
        <span v-if="state.batch.fallback" class="link"><i aria-hidden="true"></i>{{ state.batch.fallbackReason === 'oom' ? ui('显存不足，本次改用节省显存') : ui('加速不可用，本次改用节省显存') }}</span>
        <template v-else-if="state.batch.vramGb">{{ ui('约占 {0} GB 显存', state.batch.vramGb.toFixed(1)) }}</template>
      </span>
      <p v-if="batchError" class="desc is-error" role="alert">{{ ui('保存失败：{0}', displayError(batchError)) }}</p>
    </div>

    <div v-if="state.preparation" class="ai-row preparation" :class="{ paired: state.batch }">
      <span class="row-label">{{ ui('同时处理') }}<HelpTip :text="ui('同时处理的照片越多，通常识别越快，占用的内存也越多。')" /></span>
      <SegmentedControl :aria-label="ui('同时处理')" :options="options" :model-value="state.preparation.photos"
        :disabled="saving" @update:model-value="savePreparation">
        <template #default="{ option }">
          {{ option.label }}
          <span v-if="option.value === state.preparation.recommended" class="recommended">{{ isEnglish ? ui('建议值') : ui('建议') }}</span>
        </template>
      </SegmentedControl>
      <span class="end muted" role="status">{{ ui('约占 {0} GB 内存', state.preparation.memoryGb.toFixed(1)) }}</span>
      <p v-if="saveError" class="desc is-error" role="alert">{{ ui('保存失败：{0}', displayError(saveError)) }}</p>
    </div>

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
import { computed, onMounted, ref } from 'vue'
import { changeAi, recheckAi, useAi } from '../../../composables/ai'
import { isEnglish, ui } from '../../../composables/uiText'
import { displayError } from '../../../locales/errors'
import { aiApi } from '../../../utils/aiApi'
import CompatDialog from '../../ai/CompatDialog.vue'
import ModelRow from '../../ai/ModelRow.vue'
import { useAiConnection } from '../../ai/connection'
import HelpTip from '../HelpTip.vue'
import SegmentedControl from '../SegmentedControl.vue'

const { state, error } = useAi()
onMounted(recheckAi)
const compat = ref(false)
const options = computed(() => state.value?.preparation?.options.map(value => ({ value, label: ui('{0} 张', value) })) ?? [])
const saving = ref(false)
const saveError = ref('')
async function savePreparation(photos: number) {
  if (saving.value) return
  saving.value = true
  saveError.value = ''
  try { await changeAi(aiApi.setPreparation(photos)) }
  catch (e) { saveError.value = (e as Error).message }
  finally { saving.value = false }
}
/** 几项识别怎么用显存。建议、占用和有没有改用都由后端给出 */
const modes = computed(() => [{ value: 'saver' as const, label: ui('节省显存') }, { value: 'fast' as const, label: ui('加速识别') }])
const batchTips = computed(() => [
  ui('节省显存：识别完一项再换下一项，显存里只留一个模型。'),
  ui('加速识别：同一张照片有多项待识别时，共用准备好的画面。显存不足时，本次改用节省显存，保留已识别的结果。'),
  ui('加速识别结束后，空闲时释放模型。平时浏览照片不加载模型。'),
])
const savingBatch = ref(false)
const batchError = ref('')
async function saveBatch(mode: 'saver' | 'fast') {
  if (savingBatch.value) return
  savingBatch.value = true
  batchError.value = ''
  try { await changeAi(aiApi.setBatch(mode)) }
  catch (e) { batchError.value = (e as Error).message }
  finally { savingBatch.value = false }
}
/** 从没连上过时还不知道有哪些模型 */
const shown = computed(() => state.value!.features.filter(f => f.provider === 'mt' || f.model))
const { immich, service, fault, connecting, offline, checking, checkError, check } = useAiConnection()
const linkText = computed(() => fault.value || (connecting.value ? ui('正在连接') : state.value!.connected ? ui('已连接') : ui('没有连接')))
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

.batch, .preparation, .compat {
  margin-top: 22px;
}

/* 两行都是批量识别时怎么用这台电脑，挨在一起 */
.preparation.paired {
  margin-top: 0;
}

.batch :deep(.seg),
.preparation :deep(.seg) {
  height: 32px;
}

.batch :deep(.seg-btn),
.preparation :deep(.seg-btn) {
  min-width: 72px;
  height: 28px;
  gap: 6px;
  padding: 0 14px;
}

.recommended {
  color: var(--sd-ok);
  font-size: var(--sd-fs-cap);
}
</style>

<template>
  <div class="ai-line">
    <label :for="field">{{ ui('模型') }}</label>
    <select :id="field" :value="option?.id ?? ''" :disabled="busy" @change="emit('select', ($event.target as HTMLSelectElement).value)">
      <option v-if="!option" disabled value="">{{ ui('所选模型不可用或已变更') }}</option>
      <option v-for="entry in options" :key="entry.id" :value="entry.id">{{ entry.title }}</option>
    </select>
    <HelpTip v-if="option?.model" :text="deviceDetails" />
  </div>
  <div v-if="file" class="ai-line transfer">
    <button type="button" class="act-btn quiet" :aria-label="ui('来源与许可')" @click="showLicense = true">{{ ui('来源与许可') }}</button>
    <span class="ai-muted">{{ size }}</span>
    <span v-if="file.status === 'failed'" role="alert" class="ai-error">{{ ui('下载失败') }} {{ file.error }}</span>
    <span v-if="file.ready" class="ai-muted">{{ option?.model?.ready ? ui('已下载') : ui('当前设备不可用') }}</span>
    <button v-else-if="file.status === 'downloading'" type="button" class="act-btn" :aria-label="ui('暂停下载')" :disabled="busy" @click="transfer('cancel')">{{ ui('暂停下载') }}</button>
    <span v-else-if="!file.downloadable" class="ai-muted">{{ ui('请在识别服务中导入模型') }}</span>
    <button v-else-if="needsAcceptance" type="button" class="act-btn" :aria-label="ui('查看许可')" @click="showLicense = true">{{ ui('查看许可') }}</button>
    <button v-else type="button" class="act-btn" :disabled="busy" :aria-label="download" @click="transfer('download')">{{ download }}</button>
  </div>
  <p v-else-if="!option?.model?.ready" class="ai-muted">{{ ui('模型不可用') }}</p>
  <p v-if="error" role="alert" class="ai-error">{{ error }}</p>
  <ConfirmDialog v-if="showLicense && file" :title="ui('来源与许可')" :confirm-label="needsAcceptance ? ui('同意许可') : ui('确定')"
    @cancel="showLicense = false" @confirm="accept">
    <p>{{ file.modelName }} · {{ file.revision }}</p>
    <table v-if="sources.length" class="sources">
      <tbody>
        <tr v-for="(item, index) in sources" :key="index">
          <th scope="row">{{ item.role }}</th>
          <td>{{ item.source }}</td>
        </tr>
      </tbody>
    </table>
    <p v-else>{{ file.source }}</p>
    <p>{{ file.license }}</p>
    <p v-if="needsAcceptance">{{ ui('同意许可后，需另行选择下载。') }}</p>
  </ConfirmDialog>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { aiApi } from '../../utils/aiApi'
import { formatBytes } from '../../utils/fileSize'
import HelpTip from '../settings/HelpTip.vue'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import { deviceText, modelSources, type ModelOption } from './analysis'

const field = useId()
const props = defineProps<{ options: ModelOption[]; option?: ModelOption }>()
const emit = defineEmits<{ select: [id: string]; refresh: [] }>()
const deviceDetails = computed(() => {
  const m = props.option?.model
  return m ? [ui('配置 {0}', deviceText(m.device)), m.actualDevice ? ui('运行 {0}', deviceText(m.actualDevice)) : ui('运行设备尚未确认')] : []
})
const file = computed(() => props.option?.file)
const sources = computed(() => modelSources(file.value))
const busy = ref(false)
const error = ref('')
const showLicense = ref(false)
const accepted = ref('')
const license = computed(() => JSON.stringify([props.option?.id, file.value?.source, file.value?.license]))
const needsAcceptance = computed(() => file.value?.requiresAcceptance && file.value.downloadable && !file.value.ready && accepted.value !== license.value)
const download = computed(() => file.value?.status === 'paused' ? ui('继续下载') :
  file.value?.status === 'failed' ? ui('重新下载') : ui('下载模型'))
const size = computed(() => {
  const m = file.value
  if (!m) return ''
  const total = m.bytes ? formatBytes(m.bytes) : ''
  return m.ready || !m.downloadedBytes ? total : [formatBytes(m.downloadedBytes), total].filter(Boolean).join(' / ')
})
watch(license, () => { showLicense.value = false; error.value = '' })
function accept() {
  if (needsAcceptance.value) accepted.value = license.value
  showLicense.value = false
}
async function transfer(action: 'download' | 'cancel') {
  if (!file.value || busy.value || (action === 'download' && needsAcceptance.value)) return
  busy.value = true
  error.value = ''
  try {
    await aiApi.transfer(action, file.value, action === 'download' && accepted.value === license.value)
    emit('refresh')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
select {
  min-width: 0;
  max-width: 100%;
  flex: 1;
  min-height: 34px;
  border: 1px solid var(--ui-border-accented);
  border-radius: var(--sd-r-ctl);
  background: var(--ui-bg);
  padding: 0 8px;
  color: inherit;
  font-size: var(--sd-fs-body);
}
.transfer { justify-content: flex-end; font-variant-numeric: tabular-nums; }
.transfer button:first-child { margin-right: auto; }
.sources { border-collapse: collapse; font-size: var(--sd-fs-body); }
.sources th { width: 1%; padding-right: 12px; white-space: nowrap; text-align: left; vertical-align: top; font-weight: 500; }
.sources td { user-select: text; }
</style>

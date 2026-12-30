<template>
  <button v-if="file?.status === 'downloading'" type="button" class="act-btn" :aria-label="ui('取消下载 {0}', current)" :disabled="busy" @click="transfer('cancel')">{{ ui('取消') }}</button>
  <button v-else-if="file && !file.downloadable && importFiles[file.modelName]" type="button" class="act-btn" :aria-label="ui('导入模型')" :disabled="!connected" @click="openImport">{{ ui('导入模型') }}</button>
  <span v-else-if="file && !file.downloadable" class="gone">{{ ui('模型不可用') }}</span>
  <button v-else type="button" :class="link ? 'link' : 'act-btn'" :disabled="busy || !connected || !file" :aria-label="ui('下载 {0}', current)" @click="download">
    {{ file?.status === 'failed' ? ui('重新下载') : file?.bytes ? ui('下载 {0}', formatModelSize(file.bytes)) : ui('下载') }}
  </button>
  <Teleport to="body" :disabled="!pageText">
    <ConfirmDialog :class="pageText && ['settings-dialog', pageText]" v-if="accepting && file" :title="ui('下载 {0}？', current)" :confirm-label="ui('同意并下载')" :busy="busy" :error="dialogError"
      @confirm="transfer('download', true)" @cancel="accepting = false">
      <p>{{ ui('下载前请先阅读许可。') }}</p>
      <p class="license">{{ file.license }}</p>
      <table v-if="sources.length" class="sources">
        <tbody>
          <tr v-for="(item, index) in sources" :key="index">
            <th scope="row">{{ item.role }}</th>
            <td>{{ item.source }}</td>
          </tr>
        </tbody>
      </table>
      <p v-else class="source">{{ file.source }}</p>
    </ConfirmDialog>
    <ConfirmDialog :class="pageText && ['settings-dialog', pageText]" v-if="importing && file && !file.ready" :title="ui('导入{0}模型', ui(taskNames[feature.task]))" :confirm-label="ui('导入好了')"
      :busy="busy" :busy-label="ui('检测中…')" :error="dialogError" @confirm="recheck" @cancel="importing = false">
      <ol class="steps">
        <li>{{ ui('双击屏幕右下角的 MyPhotoMap AI 图标。') }}</li>
        <li>{{ ui('选中「{0}」，点「自备导入」→「从文件夹导入…」。', ui(taskNames[feature.task]) + ' · ' + file.modelName) }}</li>
        <li>{{ ui('选中放模型的文件夹。') }}{{ ui('里面要有 {0}。', needed) }}</li>
      </ol>
    </ConfirmDialog>
  </Teleport>
</template>

<script setup lang="ts">
/** 下载、取消下载或导入一项识别的模型，带许可和导入说明的窗口。设置和图库页共用 */
import { computed, ref } from 'vue'
import { aiState, changeAi } from '../../composables/ai'
import { isEnglish, ui } from '../../composables/uiText'
import { aiApi, type AiFeature } from '../../utils/aiApi'
import { formatModelSize } from '../../utils/fileSize'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import { usePageText } from '../page/pageText'
import { chosenOption, importFiles, modelName, modelSources, taskNames } from './models'

const props = defineProps<{ feature: AiFeature; /** 只显示成一行字，放在表头里 */ link?: boolean }>()
const emit = defineEmits<{ error: [text: string] }>()
/** 在图库页里，窗口要挂到 body 上，不受表格和卡片的限制；在设置里留在设置窗口内 */
const pageText = usePageText()
const connected = computed(() => !!aiState.value?.connected && !aiState.value.failure)
const file = computed(() => chosenOption(props.feature))
const current = computed(() => file.value ? modelName(file.value.modelName) : ui('模型'))
const sources = computed(() => modelSources(file.value))
const needed = computed(() => (importFiles[file.value?.modelName ?? ''] ?? []).join(isEnglish.value ? ', ' : '、'))

const busy = ref(false)
const dialogError = ref('')
/** 做完返回 true。有窗口打开时原因写在窗口里 */
async function run(work: () => ReturnType<typeof aiApi.state>, inDialog = false) {
  if (busy.value) return false
  busy.value = true
  dialogError.value = ''
  emit('error', '')
  try {
    await changeAi(work())
    return true
  } catch (e) {
    if (inDialog) dialogError.value = (e as Error).message
    else emit('error', (e as Error).message)
    return false
  } finally {
    busy.value = false
  }
}

const accepting = ref(false)
function download() {
  if (!file.value?.requiresAcceptance) return void transfer('download')
  dialogError.value = ''
  accepting.value = true
}
async function transfer(action: 'download' | 'cancel', accepted = false) {
  if (await run(() => aiApi.transfer(action, file.value!, accepted), accepted)) accepting.value = false
}
const importing = ref(false)
function openImport() {
  dialogError.value = ''
  importing.value = true
}
async function recheck() {
  if (!(await run(aiApi.refresh, true))) return
  if (file.value?.ready) importing.value = false
  else dialogError.value = ui('尚未检测到此模型')
}
</script>

<style scoped>
.act-btn {
  flex: none;
  white-space: nowrap;
}

.gone {
  color: var(--ui-text-muted);
}

.link {
  padding: 0;
  border: 0;
  background: none;
  color: color-mix(in srgb, var(--sg-accent) 80%, var(--ui-text-highlighted));
  font: inherit;
  cursor: pointer;
}

.link:hover:not(:disabled) {
  text-decoration: underline;
}

.link:disabled {
  opacity: 0.5;
  cursor: default;
}

.license {
  max-height: 180px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  white-space: pre-wrap;
  user-select: text;
}

.source,
.sources td {
  user-select: text;
}

.sources {
  border-collapse: collapse;
  font-size: var(--sd-fs-body);
}

.sources th {
  width: 1%;
  padding-right: 12px;
  font-weight: 500;
  text-align: left;
  vertical-align: top;
  white-space: nowrap;
}

.steps {
  display: grid;
  gap: 10px;
  margin: 0;
  padding-left: 22px;
  list-style: decimal;
}
</style>

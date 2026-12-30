<template>
  <div class="ai-row">
    <span class="row-label">{{ ui(taskNames[feature.task]) }}</span>
    <div v-if="feature.provider !== 'mt' && feature.options.length > 1" ref="root" class="picker">
      <button ref="btn" type="button" class="pick" aria-haspopup="listbox" :aria-expanded="open" :disabled="busy"
        :aria-label="ui('{0}的模型：{1}', ui(taskNames[feature.task]), current)" @click="toggle" @keydown.down.prevent="show">
        <span>{{ current }}</span>
        <em v-if="feature.model">{{ modelTag(feature.model.modelName) }}</em>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <div v-if="open" ref="list" class="list" role="listbox" :aria-label="ui('模型')" @keydown="onKey">
        <button v-for="o in feature.options" :key="o.modelName + o.revision" type="button" role="option" :aria-selected="sameModel(o, feature.model)" @click="pick(o)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="sameModel(o, feature.model)" d="M5 12.5l4.5 4.5L19 7.5" /></svg>
          <span>{{ modelName(o.modelName) }}</span>
          <em>{{ modelTag(o.modelName) }}</em>
          <small>{{ o.ready ? ui('已下载') : o.bytes ? formatModelSize(o.bytes) : '' }}</small>
        </button>
      </div>
    </div>
    <span v-else class="only">{{ current }}</span>

    <div v-if="file && feature.provider !== 'mt'" class="end">
      <template v-if="file.ready">
        <span class="muted">{{ connected && !file.usable ? ui('当前设备不可用') : file.source && !file.downloadable ? ui('已导入') : ui('已下载') }}</span>
      </template>
      <span v-else-if="!connected" class="muted">{{ file.bytes ? formatModelSize(file.bytes) : ui('未下载') }}</span>
      <template v-else-if="file.status === 'downloading'">
        <span class="muted" role="status">{{ ui('正在下载 {0}%', percent) }}</span>
        <button type="button" class="act-btn" :aria-label="ui('取消下载 {0}', current)" :disabled="busy" @click="transfer('cancel')">{{ ui('取消') }}</button>
      </template>
      <button v-else-if="file.downloadable" type="button" class="act-btn" :disabled="busy" :aria-label="ui('下载 {0}', current)" @click="download">
        {{ file.status === 'failed' ? ui('重新下载') : file.bytes ? ui('下载 {0}', formatModelSize(file.bytes)) : ui('下载') }}
      </button>
      <button v-else-if="importFiles[file.modelName]" type="button" class="act-btn" :aria-label="ui('导入模型')" @click="openImport">{{ ui('导入模型') }}</button>
      <span v-else class="muted">{{ ui('模型不可用') }}</span>
    </div>
    <p v-if="problem" role="alert" class="desc is-error">{{ problem }}</p>

    <ConfirmDialog v-if="changing" :title="ui('换成 {0}？', modelName(changing.modelName))" :confirm-label="ui('更换')" :busy="busy" :error="dialogError"
      @confirm="change" @cancel="changing = null">
      <p>{{ usable ? ui('已经识别过的 {0} 张照片会用新模型重新识别。识别完之前，原来的结果还能用。', usable.toLocaleString()) : ui('所有图库都会改用这个模型。') }}</p>
      <p v-if="!changing.ready">{{ ui('这个模型还没有下载，下载好以后才会更换。') }}</p>
    </ConfirmDialog>
    <ConfirmDialog v-if="accepting && file" :title="ui('下载 {0}？', current)" :confirm-label="ui('同意并下载')" :busy="busy" :error="dialogError"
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
    <ConfirmDialog v-if="importing && file && !file.ready" :title="ui('导入{0}模型', ui(taskNames[feature.task]))" :confirm-label="ui('导入好了')"
      :busy="busy" :busy-label="ui('检测中…')" :error="dialogError" @confirm="recheck" @cancel="importing = false">
      <ol class="steps">
        <li>{{ ui('双击屏幕右下角的 MyPhotoMap AI 图标。') }}</li>
        <li>{{ ui('选中「{0}」，点「自备导入」→「从文件夹导入…」。', ui(taskNames[feature.task]) + ' · ' + file.modelName) }}</li>
        <li>{{ ui('选中放模型的文件夹。') }}{{ ui('里面要有 {0}。', needed) }}</li>
      </ol>
    </ConfirmDialog>
  </div>
</template>

<script setup lang="ts">
/** 一项识别的模型：下拉选择，右边是有没有下载、下载进度和取消 */
import { computed, nextTick, ref } from 'vue'
import { changeAi } from '../../composables/ai'
import { usePopoverDismiss } from '../../composables/popoverDismiss'
import { isEnglish, ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import { aiApi, type AiFeature, type ModelOption } from '../../utils/aiApi'
import { formatModelSize } from '../../utils/fileSize'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import { chosenOption, importFiles, modelName, modelSources, modelTag, sameModel, taskNames, usableCount } from './models'

const props = defineProps<{ feature: AiFeature; connected: boolean }>()
const file = computed(() => chosenOption(props.feature))
const current = computed(() => props.feature.provider === 'mt' ? 'MT Photos AI' : props.feature.model ? modelName(props.feature.model.modelName) : ui('没有可用的模型'))
const usable = computed(() => usableCount(props.feature))
const sources = computed(() => modelSources(file.value))
const needed = computed(() => (importFiles[file.value?.modelName ?? ''] ?? []).join(isEnglish.value ? ', ' : '、'))
/** 不到 100% 时不写成 100% */
const percent = computed(() => file.value?.bytes ? Math.min(99, Math.floor(file.value.downloadedBytes / file.value.bytes * 100)) : 0)

const busy = ref(false)
const error = ref('')
const dialogError = ref('')
/** 找不到存放模型的文件夹是三项一起的，写在连接那一行。下载失败的原因是错误码，只有磁盘满了要主人处理 */
const problem = computed(() => error.value || (props.feature.error ? props.connected ? displayError(props.feature.error.message) : ''
  : file.value?.status !== 'failed' ? '' : file.value.error === 'disk_full' ? ui('下载失败，磁盘空间不足') : ui('下载失败')))

/** 做完返回 true。有窗口打开时原因写在窗口里 */
async function run(work: () => ReturnType<typeof aiApi.state>, where = error) {
  if (busy.value) return false
  busy.value = true
  error.value = dialogError.value = ''
  try {
    await changeAi(work())
    return true
  } catch (e) {
    where.value = (e as Error).message
    return false
  } finally {
    busy.value = false
  }
}

// ---- 选模型 ----
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const btn = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
usePopoverDismiss(open, root, btn)
const items = () => Array.from(list.value?.querySelectorAll('button') ?? [])
async function show() {
  open.value = true
  await nextTick()
  ;(items().find(b => b.ariaSelected === 'true') ?? items()[0])?.focus()
}
function toggle() {
  if (open.value) open.value = false
  else void show()
}
function onKey(e: KeyboardEvent) {
  const all = items()
  const i = all.indexOf(document.activeElement as HTMLButtonElement)
  const next = { ArrowDown: (i + 1) % all.length, ArrowUp: (i - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key]
  if (e.key === 'Tab') open.value = false
  if (next === undefined) return
  e.preventDefault()
  all[next].focus()
}
const changing = ref<ModelOption | null>(null)
function pick(o: ModelOption) {
  open.value = false
  btn.value?.focus()
  dialogError.value = ''
  if (!sameModel(o, props.feature.model)) changing.value = o
}
async function change() {
  if (changing.value && await run(() => aiApi.chooseModel(changing.value!), dialogError)) changing.value = null
}

// ---- 下载和导入 ----
const accepting = ref(false)
function download() {
  if (!file.value?.requiresAcceptance) return void transfer('download')
  dialogError.value = ''
  accepting.value = true
}
async function transfer(action: 'download' | 'cancel', accepted = false) {
  if (await run(() => aiApi.transfer(action, file.value!, accepted), accepted ? dialogError : error)) accepting.value = false
}
const importing = ref(false)
function openImport() {
  dialogError.value = ''
  importing.value = true
}
async function recheck() {
  if (!(await run(aiApi.refresh, dialogError))) return
  if (file.value?.ready) importing.value = false
  else dialogError.value = ui('尚未检测到此模型')
}
</script>

<style scoped src="./aiRow.css"></style>
<style scoped>
.picker {
  position: relative;
}

.pick {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  min-width: 260px;
  padding: 7px 10px 7px 12px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 9px;
  background: none;
  color: var(--ui-text-highlighted);
  font-size: var(--sd-fs-name);
  cursor: pointer;
}

.pick:hover:not(:disabled),
.pick[aria-expanded='true'] {
  background: color-mix(in srgb, var(--ui-text-highlighted) 6%, transparent);
}

.pick:disabled {
  opacity: 0.6;
  cursor: default;
}

svg {
  flex: none;
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.pick svg {
  margin-left: auto;
}

em,
small {
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-body);
  font-style: normal;
}

.only {
  padding-left: 13px;
  color: var(--ui-text-highlighted);
  font-size: var(--sd-fs-name);
}

.list {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 20;
  box-sizing: border-box;
  min-width: 100%;
  padding: 6px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 12px;
  background: var(--ui-bg);
  box-shadow: 0 14px 40px rgb(0 0 0 / 24%);
}

.list button {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 38px;
  padding: 6px 12px 6px 10px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--ui-text-highlighted);
  font-size: var(--sd-fs-name);
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}

.list button:hover,
.list button:focus {
  outline: none;
  background: color-mix(in srgb, var(--ui-text-highlighted) 8%, transparent);
}

.pick:focus-visible,
.list button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

.list svg {
  color: var(--sg-accent);
}

small {
  margin-left: auto;
  padding-left: 28px;
  font-variant-numeric: tabular-nums;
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

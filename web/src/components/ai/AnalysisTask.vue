<template>
  <div class="ai-line">
    <h3>{{ faces?.mt ? ui('改用 MyPhotoMap AI') : ui(taskNames[status.task]) }}</h3>
    <span v-if="!faces?.mt || faces.switching" class="ai-muted">{{ modeText(status.mode) }}</span>
    <span v-if="status.model && !switching" class="ai-muted">{{ status.model.modelName }}</span>
    <slot />
  </div>
  <div v-if="saved" class="ai-line">
    <span class="ai-muted">{{ ui('已保存范围') }}</span>
    <span class="ai-truncate" v-tooltip.overflow="saved">{{ saved }}</span>
  </div>
  <div v-if="coverage.total || actions.length" class="progress">
    <div v-if="switching && coverage.total" class="versions">
      <span>{{ ui('当前可用') }}</span><span>{{ status.activeModel!.modelName }}</span><span>{{ countText(status.activeCoverage) }}</span>
      <span>{{ ui('新模型') }}</span><span>{{ status.model!.modelName }}</span><span>{{ countText(coverage) }}</span>
    </div>
    <div class="ai-line" role="status">
      <span v-if="status.mode === 'eager'">{{ taskText(status) }}</span>
      <span v-if="!switching && coverage.total" class="numbers">{{ countText(coverage) }}</span>
      <span v-if="coverage.failed" class="ai-error">{{ ui('失败 {0} 张', coverage.failed) }}</span>
      <span class="buttons">
        <button v-for="action in actions" :key="action" type="button" class="act-btn" :disabled="busy"
          :aria-label="ui(actionNames[action])" v-tooltip="action !== 'cancel' && ui(actionNames[action])" @click="control(action)">
          <template v-if="action === 'cancel'">{{ ui(actionNames[action]) }}</template>
          <svg v-else viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path v-if="action === 'pause'" d="M8 5v14M16 5v14" />
            <path v-else-if="action === 'resume'" d="M7 4l12 8-12 8z" />
            <path v-else d="M3 4v6h6M4 10a8 8 0 1 1 0 5" />
          </svg>
        </button>
      </span>
    </div>
    <progress v-if="coverage.total && status.mode === 'eager'" :max="coverage.total" :value="coverage.analysed" :aria-label="ui('分析进度')" />
    <p v-if="status.error && (caps || status.error !== 'offline')" class="ai-error">{{ failureText(status.error) }}</p>
  </div>

  <div class="ai-line settings">
    <span>{{ ui('分析方式') }}</span>
    <HelpTip :text="help" />
    <SegmentedControl v-model="mode" :options="modeOptions" :disabled="busy" :aria-label="ui('分析方式')" />
  </div>
  <template v-if="mode !== 'off'">
    <p v-if="faces?.requireCoverage" class="ai-muted">{{ ui('范围须包含 MT Photos AI 已识别的全部照片。') }}</p>
    <p v-if="!faces && mode === 'on-demand' && !coverage.analysed" class="ai-muted">
      {{ status.task === 'ocr' ? ui('在大图中可按需识别文字。') : ui('按描述搜图需先选「预先」，指定范围并开始分析。') }}
    </p>
    <ModelControl v-if="options.length" :options="options" :option="option" :checking="checking" @select="chosen = $event" @refresh="emit('probe')" />
    <p v-else-if="caps && !blocker" class="ai-muted">{{ ui('服务未提供此模型') }}</p>
    <div v-if="mode === 'eager'" class="ai-line">
      <span>{{ ui('本次范围') }}</span>
      <span class="ai-truncate ai-muted" v-tooltip.overflow="draftNames">{{ draftNames || ui('未选择范围') }}</span>
      <button type="button" class="act-btn" :aria-label="ui('选择范围')" :disabled="busy" @click="picker = 'analyse'">{{ ui('选择范围') }}</button>
    </div>
    <p v-if="mode === 'on-demand' && changing" class="ai-muted">{{ ui('更换模型时，先选「预先」并指定范围。') }}</p>
  </template>
  <div class="ai-line commands">
    <button v-if="status.activeModel && !faces?.mt" type="button" class="act-btn danger" :disabled="busy" :aria-label="ui('清除结果')" @click="picker = 'clear'">{{ ui('清除结果') }}</button>
    <template v-if="blocker !== null">
      <span :id="reasonId" class="reason" role="status">{{ blocker }}</span>
      <button type="button" class="act-btn primary" :disabled="busy || !!blocker" :aria-label="submit" :aria-describedby="blocker ? reasonId : undefined" @click="review">{{ submit }}</button>
    </template>
  </div>
  <p v-if="error && !ask" class="ai-error" role="alert">{{ error }}</p>

  <ScopeDialog v-if="picker" :task="status.task" :choices="choices" :initial="picker === 'clear' ? [] : scopes"
    :title="picker === 'clear' ? ui('选择清除范围') : ui('选择分析范围')" :submit="picker === 'clear' ? ui('查看影响') : ui('确定')"
    @close="picker = null" @select="onSelect" />
  <ConfirmDialog v-if="ask" :title="ask.title" :message="ask.message" :detail="ask.detail" :confirm-label="ask.confirm"
    :error="error" :busy="busy" :danger="ask.danger" @cancel="dismiss" @confirm="apply" />
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { isEnglish, ui } from '../../composables/uiText'
import { aiApi, type AiAction, type AiCapabilities, type AiCoverage, type AiMode, type AiPlan, type AiScope, type AiStatus, type ModelFile } from '../../utils/aiApi'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import HelpTip from '../settings/HelpTip.vue'
import SegmentedControl from '../settings/SegmentedControl.vue'
import ModelControl from './ModelControl.vue'
import ScopeDialog from './ScopeDialog.vue'
import { failureText, fileId, identity, modelOptions, modeText, modes, planKey, scopeNames, startBlocker, taskActions, taskNames, taskText, type Choice, type PeoplePlan } from './analysis'

const props = defineProps<{ faces?: PeoplePlan; status: AiStatus; caps: AiCapabilities | null; files: ModelFile[]; choices: Choice[]; checking: boolean; check: () => void }>()
const emit = defineEmits<{ changed: []; probe: [] }>()
const coverage = computed(() => props.status.coverage)
const countText = (c: AiCoverage) => ui('已分析 {0} / {1} 张', c.analysed.toLocaleString(), c.total.toLocaleString())
const actions = computed(() => taskActions(props.status, props.caps))
const actionNames = { pause: '暂停', resume: '继续分析', retry: '重试', cancel: '停止' } as const
const saved = computed(() => scopeNames(props.status.scopes, props.choices))
const switching = computed(() => props.status.activeModel && identity(props.status.activeModel) !== identity(props.status.model))
const help = computed(() => [
  ui('关闭后保留已有结果。'),
  ...(props.faces?.requireCoverage ? [] : [ui('按需只处理当前照片。')]),
  ui('预先分析所选范围，之后补齐新增或变化的照片。'),
])
const modeOptions = computed(() => (Object.keys(modes) as AiMode[]).map(value => ({
  value, label: isEnglish.value && value === 'off' ? modeText(value) : ui(modes[value]),
  disabled: value === 'on-demand' && props.faces?.requireCoverage,
})))
// 从人物窗口进入时直接显示预建表单。必须另选范围并确认后才提交。
const initialMode = () => props.faces?.first && props.status.mode === 'off' ? 'eager' : props.status.mode
const mode = ref<AiMode>(initialMode())
const initialScopes = () => props.faces?.first && props.status.mode === 'off' ? [] : props.status.scopes
const scopes = ref<AiScope[]>(initialScopes())
const chosen = ref('')
const draftNames = computed(() => scopeNames(scopes.value, props.choices))
const options = computed(() => modelOptions(props.status.task, props.caps, props.files))
const option = computed(() => {
  const current = props.status.model
  const id = chosen.value || (current ? fileId(current) : '')
  return id ? options.value.find(o => o.id === id) : options.value[0]
})
const changing = computed(() => props.status.activeModel && option.value?.model && identity(props.status.activeModel) !== identity(option.value.model))
const draft = computed<AiPlan>(() => ({
  task: props.status.task, mode: mode.value, scopes: mode.value === 'eager' ? scopes.value : props.status.scopes,
  model: mode.value === 'off' ? props.status.activeModel : option.value?.model ?? null,
}))
const blocker = computed(() => mode.value === 'on-demand' && (props.faces?.requireCoverage || changing.value) ? null
  : startBlocker(props.status, {
    mode: mode.value, scopes: draft.value.scopes, option: option.value, options: options.value,
    connected: !!props.caps, checking: props.checking,
  }))
const reasonId = useId()
const submit = computed(() => mode.value === 'eager' ? ui('开始分析') : ui('保存方式'))
const picker = ref<'analyse' | 'clear' | null>(null)
const busy = ref(false)
const error = ref('')
type Prompt = { title: string; message: string; detail?: string; confirm: string; danger?: boolean; run: () => Promise<unknown> }
const ask = shallowRef<Prompt>()

function dismiss() {
  ask.value = undefined
  error.value = ''
}
watch([() => planKey(props.status), () => props.faces?.mt, () => props.faces?.requireCoverage], () => {
  mode.value = initialMode()
  scopes.value = initialScopes()
  chosen.value = ''
  picker.value = null
  dismiss()
})
async function execute(run: () => Promise<unknown>, save = false) {
  if (busy.value) return
  error.value = ''
  busy.value = true
  try {
    props.check()
    await run()
    if (save) {
      dismiss()
      emit('changed')
    }
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
function apply() {
  if (ask.value) void execute(ask.value.run, true)
}
function shortcut(retry: boolean) {
  if (busy.value || picker.value || ask.value) return
  const action = actions.value.find(a => retry ? a === 'retry' : a === 'pause' || a === 'resume')
  if (action) control(action)
}
defineExpose({ task: props.status.task, shortcut })
function control(action: AiAction) {
  const run = () => aiApi.action(props.status.task, action, props.check)
  if (action !== 'cancel') return execute(run, true)
  dismiss()
  ask.value = { title: ui('停止分析？'), message: ui('保留已有结果和人工订正。'), confirm: ui('停止'), run }
}
function onSelect(selection: AiScope[]) {
  const clear = picker.value === 'clear'
  picker.value = null
  if (!selection.length) return
  if (!clear) {
    scopes.value = selection
    return
  }
  void execute(async () => {
    const task = props.status.task
    // /coverage 只统计可检索相册。清除还可能涉及按需保存、未加入检索范围的照片。
    const model = props.status.activeModel
    if (!model) return
    const { coverage } = await aiApi.preview({ task, model, scopes: selection, mode: 'eager' })
    const subject = scopeNames(selection, props.choices)
    ask.value = {
      title: ui('清除{0}结果？', ui(taskNames[task])),
      message: ui('清除范围：{0}。共 {1} 张，已分析 {2} 张。', subject, coverage.total, coverage.analysed),
      detail: task === 'ocr'
        ? ui('所选相册将移出识别范围。其他已选相册共用的结果、原图和人工订正保留。')
        : ui('预先分析会暂停。同一张照片在其他相册中的结果也会清除。保留原图和人工订正。'),
      confirm: ui('清除'), danger: true, run: () => aiApi.clear(task, selection, props.check),
    }
  })
}
function review() {
  if (blocker.value !== '') return
  const plan = draft.value
  const run = () => aiApi.configure(plan, props.check)
  if (plan.mode !== 'eager') {
    dismiss()
    ask.value = {
      title: plan.mode === 'off' ? ui('关闭{0}分析？', ui(taskNames[plan.task])) : ui('改为按需分析？'),
      message: plan.mode === 'off' ? ui('关闭后保留已有结果。') : ui('按需只处理当前照片。'),
      detail: plan.mode === 'on-demand' && props.faces?.mt ? ui('首次识别后切换到 MyPhotoMap AI。') : undefined,
      confirm: ui('保存方式'), run,
    }
    return
  }
  void execute(async () => {
    const preview = await aiApi.preview(plan)
    const c = preview.coverage
    if (!c.total) throw new Error(ui('所选范围内没有可分析的照片'))
    const change = preview.activeModel && identity(preview.activeModel) !== identity(plan.model)
    const switchInfo = props.faces?.mt ? [
      props.faces.requireCoverage ? ui('范围须包含 MT Photos AI 已识别的全部照片。') : '',
      ui('分析完成后切换到 MyPhotoMap AI。自动分组可能变化，未匹配的人工标记可在「零散人脸」中复核。'),
    ].filter(Boolean).join(isEnglish.value ? ' ' : '') : ''
    ask.value = {
      title: ui('开始{0}分析？', ui(taskNames[plan.task])),
      message: ui('本次范围：{0}。共 {1} 张，待分析 {2} 张，失败 {3} 张。', scopeNames(plan.scopes, props.choices), c.total, c.pending, c.failed),
      detail: switchInfo || (change ? ui('改用 {0} 重新分析所选范围，完成后切换。范围外的旧结果不再显示，人工订正保留。', plan.model!.modelName)
        : ui('使用 {0}。之后只补齐新增或变化的照片。', plan.model!.modelName)),
      confirm: ui('开始分析'), run,
    }
  })
}
</script>

<style scoped>
h3 { font-size: var(--sd-fs-section); font-weight: 500; color: var(--ui-text-highlighted); }
.progress { margin-top: 8px; }
.versions {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 8px 16px;
  overflow-wrap: anywhere;
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
}
.versions span:nth-child(3n) { text-align: right; }
.numbers { font-size: var(--sd-fs-body); font-variant-numeric: tabular-nums; }
.buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
progress { width: 100%; height: 8px; accent-color: var(--sg-accent); display: block; margin: 5px 0 10px; }
.settings { margin: 16px 0 8px; }
.settings :deep(.seg) { margin-left: auto; }
.commands { margin-top: 14px; }
.commands .act-btn.primary:disabled { border-color: var(--ui-bg-accented); background: var(--ui-bg-accented); color: var(--ui-text-muted); opacity: 1; }
.reason { margin-left: auto; color: var(--sd-warn); font-size: var(--sd-fs-body); }
</style>

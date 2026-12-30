<template>
  <div class="settings-dialog lib-overlay ai-overlay" v-on="overlay">
    <div ref="panel" class="ai-panel" role="dialog" aria-modal="true" :aria-label="ui('AI 分析')" tabindex="-1" @focusin="keys.remember" @keydown="shortcut">
      <header>
        <h2>{{ ui('AI 分析') }}</h2>
        <span class="ai-muted ai-truncate" :class="{ connected: !!capabilities }" role="status" v-tooltip="state?.address">
          {{ serviceLabel }}
        </span>
        <HelpTip :text="ui('识别服务在本机运行。停止服务后，已保存的结果仍可查看。')" />
        <button v-if="support" type="button" class="act-btn quiet" :aria-label="ui('兼容连接')" @click="editing = true">{{ ui('兼容连接') }}</button>
        <button v-if="state?.source === 'manual'" type="button" class="act-btn" :aria-label="ui('自动连接')" :disabled="checking" @click="confirmAuto = true">{{ ui('自动连接') }}</button>
        <button type="button" class="act-btn" :aria-label="connectLabel" :disabled="checking" @click="reloadAll">{{ connectLabel }}</button>
        <button type="button" class="close" :aria-label="ui('关闭 AI 分析')" @click="close">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </header>
      <div class="ai-body">
        <nav :aria-label="ui('AI 分析')">
          <button v-for="(label, id) in taskNames" :key="id" type="button" :aria-label="ui(label)"
            :aria-pressed="task === id" @click="emit('update:task', id)">
            {{ ui(label) }}<span class="ai-muted">{{ summary(id) }}</span>
          </button>
        </nav>
        <section>
          <div v-if="task === 'facial-recognition' && (faces ? faces.used : state || statusError)" class="ai-line">
            <h2 v-if="!faces">{{ ui('人物识别') }}</h2>
            <span v-else>{{ faces.mt ? 'MT Photos AI' : 'MyPhotoMap AI' }}</span>
            <span v-if="faces?.switching" class="ai-muted">{{ ui('分析完成后切换') }}</span>
            <span v-else-if="(!faces || faces.mt) && people?.total" class="ai-muted">{{ ui('已分析 {0} / {1} 张', people.analysed, people.total) }}</span>
            <button type="button" class="act-btn" :aria-label="ui('识别服务')" @click="close(); openSettings('people', 'address')">{{ ui('识别服务') }}</button>
            <button type="button" class="act-btn" :aria-label="ui('打开人物')" @click="close(); openPeople()">{{ ui('打开人物') }}</button>
          </div>
          <template v-if="task !== 'facial-recognition' || faces || !state">
            <p v-if="statusError" class="ai-error" role="alert">{{ statusError }}</p>
            <p v-else-if="!state" class="ai-muted" role="status">{{ ui('读取中…') }}</p>
            <template v-else>
              <p v-if="!state.configured && !managed.some(t => t.activeModel)" class="ai-muted">{{ ui('未发现本机服务。请先安装并启动 MyPhotoMap AI。独立安装包尚未发布。') }}</p>
              <p v-else-if="serviceError || !state.configured" role="status">
                <span class="ai-error">{{ serviceError }}</span>
                <span v-if="!capabilities && managed.some(t => t.activeModel)" class="ai-muted"> {{ ui('已保存的结果仍可查看。') }}</span>
              </p>
              <p v-if="choiceError" class="ai-error" role="alert">{{ choiceError }}</p>
              <div v-for="item in managed" v-show="item.task === task" :key="item.task">
                <AnalysisTask ref="editors" :faces="item.task === 'facial-recognition' ? faces : undefined"
                  :status="item" :caps="capabilities" :files="files" :choices="choices" :checking="checking" :check="check"
                  @changed="refresh" @probe="connect()">
                  <button v-if="item.task === 'facial-recognition' && !faces?.used" type="button" class="act-btn open-people" :aria-label="ui('打开人物')" @click="close(); openPeople()">{{ ui('打开人物') }}</button>
                </AnalysisTask>
              </div>
            </template>
          </template>
        </section>
      </div>
    </div>
    <ImmichDialog v-if="editing && support && state" :address="state.address" :support="support"
      @close="editing = false" @saved="editing = false; reloadAll()" />
    <ConfirmDialog v-if="confirmAuto" :title="ui('改为自动连接？')" :message="ui('连接成功后会清除手动保存的连接设置。')"
      :confirm-label="ui('自动连接')" :busy="checking" :error="serviceError" @cancel="confirmAuto = false" @confirm="automatic" />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { dialogKeys } from '../../composables/dialogKeys'
import { useOverlayDismiss } from '../../composables/overlayDismiss'
import { ignoreViewerKey, matches } from '../../composables/shortcuts'
import { refreshStatus, usePeople } from '../../composables/people'
import { openPeople, openSettings } from '../../composables/settingsControl'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import { immichProtocol, type AiTask } from '../../utils/aiApi'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import '../library/library-buttons.css'
import HelpTip from '../settings/HelpTip.vue'
import { lockPageScroll } from '../settings/useScrollLock'
import AnalysisTask from './AnalysisTask.vue'
import ImmichDialog from './ImmichDialog.vue'
import { immichSupport, peoplePlan, taskNames, taskText } from './analysis'
import { useAnalysis } from './useAnalysis'

const props = defineProps<{ task: AiTask }>()
const emit = defineEmits<{ close: []; 'update:task': [task: AiTask] }>()
const { state, choices, files, capabilities, checking, serviceError, statusError, choiceError, connect, reloadAll, refresh } = useAnalysis()
const { status: people, error: peopleError } = usePeople()
watch(() => props.task, task => {
  if (task === 'facial-recognition' && (people.value || peopleError.value)) void refreshStatus()
}, { immediate: true })
const faces = computed(() => peopleError.value || capabilities.value?.protocolVersion === immichProtocol
  ? undefined : peoplePlan(people.value, state.value))
const managed = computed(() => state.value?.tasks.filter(s => s.task !== 'facial-recognition' || faces.value) ?? [])
watch(() => state.value?.tasks.find(s => s.task === 'facial-recognition')?.status, (status, before) => {
  if (before && status !== before) void refreshStatus()
})
function summary(task: AiTask) {
  if (task === 'facial-recognition' && (!faces.value || (faces.value.mt && !faces.value.switching))) {
    return people.value ? (people.value.enabled ? ui('已开启') : ui('已关闭')) : ''
  }
  const item = managed.value.find(s => s.task === task)
  return item ? taskText(item) : ''
}
const serviceLabel = computed(() => {
  if (checking.value) return ui('连接中…')
  if (!capabilities.value) return ui('未连接识别服务')
  return capabilities.value.protocolVersion === immichProtocol ? ui('已连接 Immich ML') : ui('已连接 MyPhotoMap AI')
})
const connectLabel = computed(() => capabilities.value ? ui('重新检测') : ui('连接本机服务'))
const confirmAuto = ref(false)
const support = computed(() => immichSupport(state.value))
const editing = ref(false)
async function automatic() {
  await connect(true)
  if (capabilities.value && !serviceError.value) confirmAuto.value = false
}

const editors = ref<InstanceType<typeof AnalysisTask>[]>([])
function shortcut(event: KeyboardEvent) {
  if (event.repeat || ignoreViewerKey(event) || (event.target as Element).closest('.ds-root')) return
  const editor = editors.value.find(e => e.task === props.task)
  if (matches(event, 'ai.connect') && !checking.value) reloadAll()
  else if (matches(event, 'ai.pause')) editor?.shortcut(false)
  else if (matches(event, 'ai.retry')) editor?.shortcut(true)
  else return
  event.preventDefault()
  event.stopPropagation()
}
const panel = ref<HTMLElement>()
const close = () => emit('close')
const overlay = useOverlayDismiss(close)
const keys = dialogKeys(() => panel.value, close)
const photos = usePhotosStore()
const revision = photos.libraryRevision
function check() {
  if (photos.writesInvalid || photos.libraryRevision !== revision) throw new Error(ui('无法确认照片仍在当前图库'))
}
watch(() => photos.libraryRevision, close)
const unlock = lockPageScroll()
onMounted(() => {
  keys.open()
  document.addEventListener('keydown', keys.onKey)
  panel.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', keys.onKey)
  keys.close()
  unlock()
})
</script>

<style scoped>
.ai-overlay {
  --sd-ctl-h: 36px;
  position: fixed;
  inset: 0;
  z-index: 1150;
  display: grid;
  place-items: center;
  background: rgb(0 0 0 / 40%);
  overscroll-behavior: contain;
}
.ai-panel {
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;
  background: #f1eee6;
  color: var(--ui-text);
  display: flex;
  flex-direction: column;
  width: min(924px, 94vw);
  height: min(610px, 92dvh);
  border-radius: 16px;
  border: 1px solid var(--ui-border-accented);
  box-shadow: 0 24px 60px rgb(0 0 0 / 35%);
  outline: none;
  font-size: var(--sd-fs-name);
  font-family: var(--sd-font);
}
html.dark .ai-panel {
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
  background: #18181a;
}
header, .ai-panel :deep(.ai-line) { display: flex; align-items: center; gap: 10px; }
header { padding: 13px 14px 13px 24px; flex-wrap: wrap; }
h2 { margin: 0 auto 0 0; font-size: var(--sd-fs-section); color: var(--ui-text-highlighted); font-weight: 400; }
header :deep(.help-tip-btn) { margin: 0; }
.open-people { margin-left: auto; }
.close, nav button { border: none; background: transparent; color: inherit; cursor: pointer; border-radius: var(--sd-r-ctl); }
.close { display: grid; place-items: center; width: 36px; height: 36px; }
.ai-body { flex: 1; min-height: 0; display: flex; }
nav { flex: 0 0 190px; padding: 18px 12px; }
nav button { display: grid; width: 100%; padding: 12px 16px; gap: 3px; text-align: left; }
nav button + button { margin-top: 6px; }
nav button[aria-pressed=true], nav button:hover, .close:hover { color: var(--ui-text-highlighted); background: color-mix(in srgb, currentColor 7%, transparent); }
nav button[aria-pressed=true] { font-weight: 600; }
section {
  flex: 1;
  min-width: 0;
  padding: 24px 32px;
  border-radius: 12px 0 16px;
  background: var(--ui-bg);
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
.ai-panel :deep(.ai-line) { min-height: 44px; flex-wrap: wrap; }
.ai-panel :deep(.ai-muted), .ai-panel :deep(.ai-error) { color: var(--ui-text-muted); font-size: var(--sd-fs-body); font-weight: 400; }
.ai-panel :deep(.ai-error + .ai-muted) { margin-left: 6px; }
.ai-panel :deep(.ai-error) { color: var(--lib-danger); }
.ai-panel :deep(.ai-truncate) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ai-panel :deep(.ai-line .ai-truncate) { flex: 1; }
.ai-panel :deep(.connected) { color: var(--sd-ok); }
.ai-panel :deep(p) { margin: 4px 0 12px; overflow-wrap: anywhere; }
.ai-panel :deep(.seg-btn) { height: 32px; }
.ai-panel :deep(:focus-visible:not(.ai-panel)) { outline: 2px solid var(--sg-accent); outline-offset: 2px; }
@media (max-width: 720px) {
  .ai-body { flex-direction: column; }
  header { padding: 8px 12px; gap: 6px; }
  header .close { margin-left: auto; }
  header :deep(.ai-truncate) { max-width: 55%; }
  .ai-panel :deep(.seg-btn) { font-size: var(--sd-fs-body); padding: 0 9px; }
  nav { display: flex; flex: 0 0 auto; padding: 0 8px 8px; }
  nav button { padding: 7px; text-align: center; }
  nav button + button { margin: 0; }
  section { padding: 12px; border-radius: 0 0 16px 16px; }
  .ai-panel :deep(.act-btn) { font-size: var(--sd-fs-body); padding: 0 8px; }
}
</style>

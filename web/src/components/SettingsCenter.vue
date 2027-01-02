<template>
  <div ref="rootRef" class="settings">
    <!-- 有任务、刚完成或有没看过的失败时才出现；在「设置」上面，「设置」的位置不动 -->
    <button v-if="ringState !== 'none' || failedUnseen.length || menuOpen" class="item job" type="button" :aria-label="jobLabel"
      aria-haspopup="menu" :aria-expanded="menuOpen" :disabled="!menuOpen && !activeTasks.length && !failedUnseen.length && !job" @click="toggleMenu">
      <span class="job-icon">
        <svg class="gr" :class="[`gr-${ringState}`]" viewBox="0 0 30 30" aria-hidden="true">
          <circle class="gr-track" cx="15" cy="15" r="12.5" />
          <circle v-if="ringState === 'progress'" class="gr-arc" cx="15" cy="15" r="12.5" :stroke-dasharray="ringDash" />
          <circle v-else-if="ringState === 'wait'" class="gr-arc gr-wait" cx="15" cy="15" r="12.5"
            :stroke-dasharray="`${RING_C * 0.25} ${RING_C}`" />
          <circle v-else-if="ringState === 'check'" class="gr-arc gr-ok" cx="15" cy="15" r="12.5" />
        </svg>
        <svg v-if="ringState === 'check'" class="job-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 12.5l3.5 3.5L17 9" /></svg>
        <span v-if="failedUnseen.length && ringState !== 'check'" class="fail-dot"></span>
      </span>
      <span>{{ jobText }}</span>
    </button>
    <button class="item gear" type="button" :aria-label="ui('设置')" aria-haspopup="dialog" @click="openGear">
      <svg class="gear-cog" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path
          d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
      <span>{{ ui('设置') }}</span>
    </button>

    <Transition name="menu-pop">
      <div v-if="menuOpen" class="menu" role="menu" :aria-label="ui('后台任务')">
        <div class="task-list">
          <p class="task-head">{{ ui('后台任务') }}</p>
          <div v-for="t in menuTasks" :key="t.id" class="task-row" :class="{ failed: t.status === 'failed' }"
            role="menuitem" tabindex="0" @click="openTask(t)" @keydown.enter.prevent="openTask(t)">
            <div class="task-text">
              <span class="task-title" v-tooltip.overflow="taskTitle(t)">{{ taskTitleShort(t) }}</span>
              <span class="task-sub">{{ t.status === 'failed' ? displayError(t.error || ui('任务失败')) : progressText(t, etaSec[t.id]) }}</span>
              <span v-if="t.status !== 'failed'" class="task-bar" aria-hidden="true">
                <span v-if="t.status === 'running'" class="task-bar-fill" :class="{ wait: percentOf(t) === null }"
                  :style="percentOf(t) !== null ? { width: percentOf(t) + '%' } : undefined"></span>
              </span>
            </div>
            <button v-if="t.status !== 'failed'" type="button" class="task-x" :aria-label="ui('取消{0}', taskTitle(t))"
              :disabled="t.cancelling" @click.stop="askCancel(t)">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
                stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
          <div v-if="job" class="task-row" role="menuitem" tabindex="0" @click="openJob" @keydown.enter.self.prevent="openJob">
            <div class="task-text">
              <span class="task-title">{{ job.paused ? ui('{0}已暂停', ui(taskNames[job.task])) : ui('正在识别：{0}', ui(taskNames[job.task])) }}</span>
              <AiProgressText class="task-sub" :text="job.text" :short="job.short" :eta="job.eta" />
              <span class="task-bar" aria-hidden="true"><span class="task-bar-fill" :style="{ width: job.ratio * 100 + '%' }"></span></span>
            </div>
            <button type="button" class="task-hold" @click.stop="actAi(() => aiApi.setPaused(!job!.paused))">{{ job.paused ? ui('继续') : ui('暂停') }}</button>
          </div>
        </div>
      </div>
    </Transition>

    <SettingsDialog v-model:show="settingsOpen" />
    <Teleport to="body">
      <!-- 只从大图里打开：盖在照片上，关掉回到这张照片 -->
      <Transition name="people-fade">
        <PeopleView v-if="personWindow !== null" windowed @close="personWindow = null" />
      </Transition>
      <Transition name="compare-fade">
        <CompareView v-if="compareWindow !== null" :photo="compareWindow" windowed @close="compareWindow = null" />
      </Transition>
    </Teleport>
    <TaskCancelConfirm />
    <Teleport to="body">
      <div v-if="results.length" class="operation-results">
        <div class="result-list">
          <AlbumToast v-for="item in results" :key="item.id" :notice="item" variant="album" />
        </div>
        <button v-if="results.length > 1" type="button" class="dismiss-results" @click="results.splice(0)">{{ ui('全部关闭') }}</button>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { displayError } from '../locales/errors'
import { ui, isEnglish } from '../composables/uiText'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { dialogKeys } from '../composables/dialogKeys'
import SettingsDialog from './settings/SettingsDialog.vue'
import CompareView from './compare/CompareView.vue'
import PeopleView from './people/PeopleView.vue'
import { results } from '../composables/useNotice'
import AlbumToast from './album/AlbumToast.vue'
import { refreshAi, useAi } from '../composables/ai'
import { aiApi, type AiTask } from '../utils/aiApi'
import { actAi } from './ai/connection'
import AiProgressText from './ai/AiProgressText.vue'
import { taskNames } from './ai/models'
import { aiJob } from './ai/status'
import TaskCancelConfirm from './tasks/TaskCancelConfirm.vue'
import { usePhotosStore } from '../stores/photos'
import { compareWindow, openCompare, openLibrary, openPeople, openRecognition, openSettings, personWindow, settingsOpen } from '../composables/settingsControl'
import {
  askCancel, markFailedSeen, onTaskFinished, percentOf, progressText, startTaskSync, taskTitle, taskTitleShort, useTasks,
  type TaskInfo,
} from '../composables/tasks'

const route = useRoute()
const photos = usePhotosStore()
const menuOpen = ref(false)
const rootRef = ref<HTMLElement>()
const menuKeys = dialogKeys(() => rootRef.value, () => { menuOpen.value = false })

const { activeTasks, overall, etaSec, showCheck, failedUnseen, tasks } = useTasks()

const { state: aiNow } = useAi()
/** 智能识别的进度，和后台任务放在同一个列表里 */
const job = computed(() => aiJob(aiNow.value, lastTask.value))
const lastTask = ref<AiTask>()
watch(() => aiNow.value?.running?.task, (task) => { if (task) lastTask.value = task })
/** 环上的比例：有后台任务时是它们的，否则是识别的 */
const ringRatio = computed(() => (activeTasks.value.length ? overall.value : job.value ? job.value.ratio : null))

// 进度环：none 无任务；progress 有进度；wait 排队或总数未知；check 刚完成
const RING_C = 2 * Math.PI * 12.5
const ringState = computed<'none' | 'progress' | 'wait' | 'check'>(() => {
  if (activeTasks.value.length || job.value) return ringRatio.value === null ? 'wait' : 'progress'
  return showCheck.value ? 'check' : 'none'
})
const ringDash = computed(() => `${RING_C * (ringRatio.value ?? 0)} ${RING_C}`)
const jobText = computed(() => ringState.value === 'progress' ? `${Math.floor((ringRatio.value ?? 0) * 100)}%`
  : ringState.value === 'wait' ? ui('排队中') : ringState.value === 'check' ? ui('已完成') : ui('任务失败'))
const jobLabel = computed(() => {
  const n = activeTasks.value.length + (job.value ? 1 : 0)
  if (!n) return `${ui('后台任务')}${isEnglish.value ? ': ' : '：'}${jobText.value}`
  const pct = ringRatio.value === null ? '' : Math.floor(ringRatio.value * 100)
  if (isEnglish.value) return `${n} background ${n === 1 ? 'task' : 'tasks'} running${pct === '' ? '' : `, ${pct}% overall`}`
  return `${n} 个后台任务进行中${pct === '' ? '' : `，整体 ${pct}%`}`
})

// 菜单里的任务：进行中的 + 打开时还没看过的失败任务（打开后红点消失，下次打开不再列出）
const failedShown = ref<string[]>([])
const menuTasks = computed(() =>
  tasks.value.filter((t) => t.status === 'queued' || t.status === 'running' || failedShown.value.includes(t.id)),
)

function toggleMenu() {
  menuOpen.value = !menuOpen.value
}
watch(menuOpen, (v) => {
  if (!v) return menuKeys.close()
  void refreshAi()
  menuKeys.open()
  failedShown.value = failedUnseen.value.map((t) => t.id)
  markFailedSeen()
})

// 列表里最后一个任务也结束了，就收起来
watch(() => menuTasks.value.length + (job.value ? 1 : 0), (n) => { if (!n) menuOpen.value = false })

function openGear() {
  menuOpen.value = false
  openSettings()
}

function openJob() {
  menuOpen.value = false
  openRecognition(job.value?.task)
}

// 点任务这一行：去图库页，定位到任务对应的图库；识别人物的去人物页，更新分组的去重复与相似页
function openTask(t: TaskInfo) {
  menuOpen.value = false
  if (t.kind === 'compare') openCompare()
  else if (t.kind === 'faces') openPeople()
  else openLibrary({ root: t.target ?? undefined })
}

// 点菜单外或按 Esc 关闭菜单
function onDocPointer(e: PointerEvent) {
  if (menuOpen.value && !rootRef.value?.contains(e.target as Node)) menuOpen.value = false
}
function onDocKey(e: KeyboardEvent) {
  if (menuOpen.value && e.key === 'Escape') menuKeys.onKey(e)
}

let offFinished: (() => void) | null = null
onMounted(() => {
  document.addEventListener('pointerdown', onDocPointer)
  document.addEventListener('keydown', onDocKey)
  startTaskSync()
  // 扫描、地名或 thumbhash 任务结束（含取消）后，页面上已加载的照片重新读取，不需要刷新整个页面
  offFinished = onTaskFinished((t) => {
    if (t.kind === 'preview') return
    const r = t.result ?? {}
    // 删除照片记录的扫描已通过 photos-changed 作废并重读，包括同一轮里的增改。
    if (t.kind === 'scan' && Number(r.removed) > 0) return
    const changed = t.kind === 'scan'
      ? Number(r.added ?? 0) + Number(r.updated ?? 0) + Number(r.moved ?? 0) > 0
      : t.kind === 'thumbhash' || t.kind === 'mini-thumb' || t.kind === 'thumb' || t.kind === 'heic'
        ? Number(r.generated ?? 0) > 0
        : Number(r.done ?? 0) > 0
    if (changed && (photos.items.length || t.kind === 'scan')) {
      void photos.fetchAll()
    }
  })
})
onBeforeUnmount(() => {
  menuKeys.close()
  document.removeEventListener('pointerdown', onDocPointer)
  document.removeEventListener('keydown', onDocKey)
  offFinished?.()
})

// 切换页面时关掉盖在上面的窗口
watch(() => route.path, () => {
  personWindow.value = null
  compareWindow.value = null
  menuOpen.value = false
})
</script>

<style scoped src="./nav/navItem.css"></style>
<style scoped>
.operation-results {
  --p-bg: var(--sg-panel);
  --p-text: var(--ui-text);
  display: grid;
  justify-items: center;
  gap: 8px;
  position: fixed;
  z-index: 3000;
  bottom: var(--viewer-toast-bottom, 24px);
  left: 0;
  right: 0;
  pointer-events: none;
}

body:has(.cv.tool-page) .operation-results {
  top: calc(var(--bar-h) + 12px);
  bottom: auto;
}

.result-list {
  display: grid;
  justify-items: center;
  gap: 8px;
  max-height: min(35dvh, calc(100dvh - var(--viewer-toast-bottom, 24px) - 60px));
  max-width: calc(100vw - 16px);
  overflow-y: auto;
  overscroll-behavior: contain;
  pointer-events: auto;
  padding: 8px;
  margin: -8px;
}

.result-list:only-child:not(:has(.error)) {
  pointer-events: none;
}

.dismiss-results {
  pointer-events: auto;
  background: var(--p-bg);
  border: 1px solid var(--ui-border-accented);
  border-radius: 14px;
  color: var(--p-text);
  padding: 5px 14px;
  font: inherit;
  cursor: pointer;
}

.operation-results :deep(.album-toast) {
  position: static;
  transform: none;
  overflow-wrap: anywhere;
  border-radius: 14px;
}

.settings {
  position: fixed;
  /* 左侧导航的最下面，四周的留白同 nav/SideNav.vue */
  bottom: 12px;
  left: 0;
  box-sizing: border-box;
  width: var(--nav-w);
  padding: 0 8px;
  /* 高于左侧导航（20），低于各种弹窗的遮罩（最低 60）；展开任务列表时盖过页面内容（时间轴 100） */
  z-index: 40;
}

.settings:has(.menu) {
  z-index: 500;
}

/* 进度和任务列表用中性灰，不影响从这里打开的窗口 */
.job,
.menu {
  --ui-bg: var(--gray-panel);
  --ui-bg-accented: var(--gray-hover);
  --ui-border-accented: var(--gray-line);
  --ui-text-highlighted: var(--gray-text);
  --ui-text-toned: var(--gray-text);
  --ui-text-muted: var(--gray-muted);
  --ui-text-dimmed: var(--gray-muted);
}

.job,
.gear {
  width: 100%;
  padding: 0;
  border: 0;
  /* 和导航同色，在导航里看不出底；没有导航的首页靠它衬出图标 */
  background: color-mix(in srgb, var(--gray-bg) 97%, var(--gray-text));
  font-family: inherit;
  cursor: pointer;
}

.job {
  margin-bottom: 6px;
  font-size: 13px;
}

.job:disabled {
  cursor: default;
}

.job:hover:enabled,
.job[aria-expanded='true'],
.gear:hover {
  background: color-mix(in srgb, var(--gray-bg) 91%, var(--gray-text));
  color: var(--gray-text);
}

.job-icon {
  position: relative;
  display: grid;
  place-items: center;
}

.gear-cog {
  transition: transform 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.gear:hover .gear-cog {
  transform: rotate(60deg);
}

.menu {
  position: absolute;
  /* 从按钮右边展开，底边对齐 */
  bottom: 0;
  left: calc(100% + 6px);
  width: 290px;
  box-sizing: border-box;
  max-height: calc(100dvh - 24px);
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 8px 4px 4px;
  border-radius: 10px;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.92);
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
}

.menu:has(.task-hold) {
  width: min(380px, calc(100vw - var(--nav-w) - 16px));
}

.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateX(-4px);
}

:global(html[data-motion='low'] .settings .menu-pop-enter-active),
:global(html[data-motion='low'] .settings .menu-pop-leave-active) {
  transition: none;
}

:global(html[data-motion='low'] .settings .menu) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  background: var(--ui-bg);
}

/* 低动效：无任何动画 */
:global(html[data-motion='low'] .settings .gear-cog) {
  transition: none;
}

:global(html[data-motion='low'] .settings .gear:hover .gear-cog) {
  transform: none;
}

/* 进度环从 12 点方向开始 */
.job .gr {
  width: 30px;
  height: 30px;
  overflow: visible;
  transform: rotate(-90deg);
}

.gr circle {
  fill: none;
  stroke-width: 3;
}

.gr-track {
  stroke: var(--ui-text-dimmed);
  opacity: 0.4;
}

.gr-arc {
  stroke: var(--ui-text-highlighted);
  stroke-linecap: round;
  transition: stroke-dasharray 0.4s ease;
}

.gr-arc.gr-ok {
  stroke: #4a9a78;
}

:global(html.dark .settings .gr-arc.gr-ok) {
  stroke: #5bb38e;
}

/* 排队或总数未知：一段弧线绕圈 */
.gr-arc.gr-wait {
  transform-box: fill-box;
  transform-origin: center;
  animation: ring-spin 1.1s linear infinite;
}

@keyframes ring-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 低动效：进度环不旋转，只显示进度；不定进度时是一段静止的弧线 */
:global(html[data-motion='low'] .settings .gr-arc),
:global(html[data-motion='low'] .settings .gr-arc.gr-wait) {
  transition: none;
  animation: none;
}

.job .job-check {
  position: absolute;
  width: 22px;
  height: 22px;
  stroke-width: 2.2;
  color: #4a9a78;
}

:global(html.dark .settings .job .job-check) {
  color: #5bb38e;
}

/* 失败：圆环右上角的小红点，在任务列表里看过后消失 */
.fail-dot {
  position: absolute;
  top: -3px;
  right: -3px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #e5484d;
  pointer-events: none;
}

/* 与左侧导航的留白一致 */
@media (max-width: 800px) {
  .settings {
    bottom: 8px;
    padding: 0 3px;
  }
}

/* 任务列表：靠留白和字体层级分组，不加分隔线 */
.task-head {
  margin: 0 0 4px;
  padding: 0 8px;
  color: var(--ui-text-muted);
  font-family: var(--font-kaiti);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.07em;
}

.task-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 4px 6px 8px;
  border-radius: 7px;
  cursor: pointer;
}

.task-row:hover,
.task-row:focus-visible {
  background: var(--ui-bg-accented);
  outline: none;
}

.task-row:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.task-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.task-title {
  overflow: hidden;
  color: var(--ui-text-highlighted);
  font-family: var(--font-kaiti);
  font-size: 15px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.task-sub {
  overflow: hidden;
  color: var(--ui-text-muted);
  font-family: var(--font-kaiti);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 失败原因要读全，换行显示 */
.task-row.failed .task-sub {
  color: #e5484d;
  white-space: normal;
}

.task-bar {
  display: block;
  position: relative;
  height: 3px;
  margin-top: 4px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--ui-border-accented);
}

.task-bar-fill {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: var(--ui-text-highlighted);
  transition: width 0.4s ease;
}

/* 排队或总数未知：窄条左右来回 */
.task-bar-fill.wait {
  width: 30%;
  animation: task-bar-wait 1.4s ease-in-out infinite alternate;
}

@keyframes task-bar-wait {
  from {
    transform: translateX(0);
  }

  to {
    transform: translateX(230%);
  }
}

:global(html[data-motion='low'] .settings .task-bar-fill) {
  transition: none;
}

:global(html[data-motion='low'] .settings .task-bar-fill.wait) {
  width: 100%;
  opacity: 0.3;
  animation: none;
}

.task-x {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.task-x:hover:not(:disabled),
.task-x:focus-visible {
  background: var(--ui-border-accented);
  color: var(--ui-text-highlighted);
  outline: none;
}

.task-x:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.task-x:disabled {
  opacity: 0.4;
  cursor: default;
}

.task-hold {
  flex-shrink: 0;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 8px;
  background: none;
  color: var(--ui-text-highlighted);
  font-family: inherit;
  font-size: 13px;
  cursor: pointer;
}

.task-hold:hover {
  background: var(--ui-border-accented);
}

.task-hold:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}
</style>

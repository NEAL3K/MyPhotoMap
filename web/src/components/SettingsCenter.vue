<template>
  <div ref="rootRef" class="settings" :class="{ 'on-map': onMap }">
    <div class="gear-wrap">
      <button class="gear" :class="{ 'is-open': menuOpen, busy: ringState !== 'none' }" type="button"
        :aria-label="gearLabel" v-tooltip.bottom="menuLabel" aria-haspopup="menu" :aria-expanded="menuOpen"
        @click="toggleMenu">
        <svg v-if="ringState === 'check'" class="gear-check" viewBox="0 0 24 24" width="20" height="20" fill="none"
          stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h0a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h0a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v0a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>

      <!-- 进度环：有任务时绕在齿轮外面；多个任务显示整体进度；不定进度时转圈（低动效下不转） -->
      <svg v-if="ringState !== 'none'" class="gr" :class="[`gr-${ringState}`]" viewBox="0 0 46 46" aria-hidden="true">
        <circle class="gr-track" cx="23" cy="23" r="21" />
        <circle v-if="ringState === 'progress'" class="gr-arc" cx="23" cy="23" r="21" :stroke-dasharray="ringDash" />
        <circle v-else-if="ringState === 'wait'" class="gr-arc gr-wait" cx="23" cy="23" r="21"
          :stroke-dasharray="`${RING_C * 0.25} ${RING_C}`" />
        <circle v-else class="gr-arc gr-ok" cx="23" cy="23" r="21" />
      </svg>
      <span v-if="failedUnseen.length && ringState !== 'check'" class="fail-dot" aria-hidden="true"></span>
    </div>

    <Transition name="menu-pop">
      <div v-if="menuOpen" class="menu" :class="{ wide: menuTasks.length }" role="menu" :aria-label="menuLabel">
        <div v-if="menuTasks.length" class="task-list">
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
        </div>
        <button type="button" class="menu-item" role="menuitem" @click="pick('settings')">{{ ui('设置') }}</button>
        <button type="button" class="menu-item" role="menuitem" @click="pick('library')">{{ ui('图库') }}</button>
        <button type="button" class="menu-item" role="menuitem" @click="pick('places')">{{ ui('地点') }}</button>
        <button type="button" class="menu-item" role="menuitem" @click="pick('people')">{{ ui('人物') }}</button>
        <button type="button" class="menu-item" role="menuitem" @click="pick('picks')">{{ ui('选片夹') }}</button>
        <button type="button" class="menu-item" role="menuitem" @click="pick('ai')">{{ ui('AI 分析') }}</button>
        <button type="button" class="menu-item" role="menuitem" @click="pick('compare')">{{ ui('重复与相似') }}</button>
      </div>
    </Transition>

    <SettingsDialog v-model:show="settingsOpen" />
    <LibraryDialog v-model:show="libraryOpen" :initial-root="libraryRoot" :start-add="libraryStartAdd" />
    <PlaceEditDialog v-model:show="placesOpen" />
    <PicksWindow v-if="picksWindow" :start-settings="picksWindow === 'settings'" @close="picksWindow = null" />
    <Teleport to="body">
      <Transition name="compare-fade">
        <CompareDialog v-if="compareTarget" :initial="compareTarget" @close="compareTarget = null" />
      </Transition>
      <AiDialog v-if="aiSettingsTask" v-model:task="aiSettingsTask" @close="aiSettingsTask = null" />
      <Transition name="people-fade">
        <PeopleDialog v-if="peopleOpen" @close="peopleOpen = false" />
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
import LibraryDialog from './library/LibraryDialog.vue'
import CompareDialog from './compare/CompareDialog.vue'
import { compareFromLink } from './compare/compareNavigation'
import PicksWindow from './gallery/PicksWindow.vue'
import PlaceEditDialog from './gallery/PlaceEditDialog.vue'
import AiDialog from './ai/AiDialog.vue'
import PeopleDialog from './people/PeopleDialog.vue'
import { results } from '../composables/useNotice'
import AlbumToast from './album/AlbumToast.vue'
import TaskCancelConfirm from './tasks/TaskCancelConfirm.vue'
import { usePhotosStore } from '../stores/photos'
import { compareTarget, openCompare, openCompareTask, aiSettingsTask, openAiSettings, libraryOpen, libraryRoot, libraryStartAdd, openLibrary, openPeople, openSettings, peopleOpen, picksWindow, settingsOpen } from '../composables/settingsControl'
import {
  askCancel, markFailedSeen, onTaskFinished, percentOf, progressText, startTaskSync, taskTitle, taskTitleShort, useTasks,
  type TaskInfo,
} from '../composables/tasks'

const route = useRoute()
const photos = usePhotosStore()
const placesOpen = ref(false)
const menuOpen = ref(false)
const rootRef = ref<HTMLElement>()
const menuKeys = dialogKeys(() => rootRef.value, () => { menuOpen.value = false })

const { activeTasks, compareTask, overall, etaSec, showCheck, failedUnseen, tasks } = useTasks()

// 进度环：none 无任务；progress 有进度；wait 排队或总数未知；check 刚完成
const RING_C = 2 * Math.PI * 21
const ringState = computed<'none' | 'progress' | 'wait' | 'check'>(() => {
  if (activeTasks.value.length) return overall.value === null ? 'wait' : 'progress'
  return showCheck.value ? 'check' : 'none'
})
const ringDash = computed(() => `${RING_C * (overall.value ?? 0)} ${RING_C}`)
const menuLabel = computed(() => ui('设置、图库、地点、人物、选片夹、AI 分析、重复与相似'))
const gearLabel = computed(() => {
  const n = activeTasks.value.length
  if (!n) return menuLabel.value
  if (isEnglish.value) {
    const pct = overall.value === null ? '' : `, ${Math.floor(overall.value * 100)}% overall`
    return `${menuLabel.value} (${n} background ${n === 1 ? 'task' : 'tasks'} running${pct})`
  }
  const pct = overall.value === null ? '' : `，整体 ${Math.floor(overall.value * 100)}%`
  return `${menuLabel.value}（${n} 个后台任务进行中${pct}）`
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
  menuKeys.open()
  failedShown.value = failedUnseen.value.map((t) => t.id)
  markFailedSeen()
})

function pick(which: 'settings' | 'library' | 'places' | 'people' | 'picks' | 'ai' | 'compare') {
  menuOpen.value = false
  if (which === 'settings') openSettings()
  else if (which === 'places') placesOpen.value = true
  else if (which === 'compare') openCompareTask(compareTask.value?.id)
  else if (which === 'ai') openAiSettings()
  else if (which === 'people') openPeople()
  else if (which === 'picks') picksWindow.value = 'photos'
  else openLibrary()
}

// 点任务这一行：打开图库管理，定位到任务对应的图库；识别人物的打开人物
function openTask(t: TaskInfo) {
  menuOpen.value = false
  if (t.kind === 'compare') return openCompareTask(t.id)
  if (t.kind === 'faces') openPeople()
  else openLibrary({ root: t.target ?? undefined })
}

watch(libraryOpen, (v) => {
  if (!v) libraryStartAdd.value = false
})

// 点菜单外或按 Esc 关闭菜单
function onDocPointer(e: PointerEvent) {
  if (menuOpen.value && !rootRef.value?.contains(e.target as Node)) menuOpen.value = false
}
function onDocKey(e: KeyboardEvent) {
  if (menuOpen.value && e.key === 'Escape') menuKeys.onKey(e)
}

// 其他功能可选接入。未安装此入口时，调用方仍能给出自己的提示。
function onAiSettings(event: Event) {
  const task = (event as CustomEvent).detail?.task
  if (task !== 'clip' && task !== 'ocr' && task !== 'facial-recognition') return
  event.preventDefault()
  menuOpen.value = false
  openAiSettings(task)
}

let offFinished: (() => void) | null = null
onMounted(() => {
  document.addEventListener('pointerdown', onDocPointer)
  document.addEventListener('keydown', onDocKey)
  window.addEventListener('mpm-open-ai-settings', onAiSettings)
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
  window.removeEventListener('mpm-open-ai-settings', onAiSettings)
  offFinished?.()
})

// 浏览器后退、切到别的页面时，盖在上面的窗口跟着关掉（和查看器一样）
watch(() => route.path, () => {
  placesOpen.value = peopleOpen.value = false
  aiSettingsTask.value = null
  compareTarget.value = null
  if (route.redirectedFrom?.name === 'compare') openCompare(compareFromLink(route.redirectedFrom.query))
// 保留旧书签；从菜单打开时不改地址，切换页面则关闭覆盖在上面的窗口。
watch(() => route.path, () => {
  placesOpen.value = peopleOpen.value = false
  aiSettingsTask.value = null
  const from = route.redirectedFrom
  picksWindow.value = from?.path === '/gallery/picks' ? (from.query.settings === '1' ? 'settings' : 'photos') : null
}, { immediate: true })

// 地图页左下角被 Mapbox 标志占用，设置按钮需要上移
const onMap = computed(() => route.path === '/map')
</script>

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
  left: 16px;
  bottom: 16px;
  /* 高于页面内容（时间轴 100），低于模态框（1000） */
  z-index: 500;
}

/* 地图页：避开左下角 Mapbox 标志 */
.settings.on-map {
  bottom: 44px;
}

.gear-wrap {
  position: relative;
  width: 38px;
  height: 38px;
}

.gear {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.72);
  color: var(--ui-text-toned);
  cursor: pointer;
  opacity: 0.6;
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  transition: opacity 0.25s ease, background-color 0.25s ease, color 0.25s ease;
}

.gear:hover,
.gear.is-open,
.gear:focus-visible {
  opacity: 1;
  background: rgb(from var(--ui-bg) r g b / 0.92);
  color: var(--ui-text-highlighted);
}

.gear svg {
  transition: transform 0.6s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.gear:hover svg {
  transform: rotate(60deg);
}

.menu {
  position: absolute;
  left: 0;
  bottom: 46px;
  min-width: 112px;
  max-height: calc(100dvh - 100px);
  overflow-y: auto;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.92);
  backdrop-filter: blur(10px) saturate(140%);
  -webkit-backdrop-filter: blur(10px) saturate(140%);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
}

.menu-item {
  white-space: nowrap;
  display: block;
  width: 100%;
  padding: 7px 12px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ui-text-toned);
  font-family: var(--font-kaiti);
  font-size: 16px;
  text-align: left;
  cursor: pointer;
}

.menu-item:hover,
.menu-item:focus-visible {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
  outline: none;
}

.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 0.15s ease, transform 0.15s ease;
}

.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(4px);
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
:global(html[data-motion='low'] .settings .gear),
:global(html[data-motion='low'] .settings .gear svg) {
  transition: none;
}

:global(html[data-motion='low'] .settings .gear:hover svg) {
  transform: none;
}

/* 低动效下关闭毛玻璃，改用更不透明的背景 */
:global(html[data-motion='low'] .settings .gear) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  background: var(--ui-bg);
}
/* 焦点样式：只在键盘聚焦时出现 2px 描边，画在进度环外面一圈；鼠标点击不出现 */
.gear:focus:not(:focus-visible) {
  outline: none;
}

.gear:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 5px;
}

/* 有任务时齿轮不再淡出，进度环才看得清 */
.gear.busy {
  opacity: 0.92;
}

/* 进度环：绕在齿轮外面，从 12 点方向开始 */
.gr {
  position: absolute;
  left: -4px;
  top: -4px;
  width: 46px;
  height: 46px;
  overflow: visible;
  pointer-events: none;
  transform: rotate(-90deg);
}

.gr circle {
  fill: none;
  stroke-width: 2.5;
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

.gear-check {
  color: #4a9a78;
}

:global(html.dark .settings .gear-check) {
  color: #5bb38e;
}

/* 失败：齿轮右上角的小红点，在菜单里看过后消失 */
.fail-dot {
  position: absolute;
  top: -2px;
  right: -2px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  border: 2px solid var(--ui-bg);
  background: #e5484d;
  pointer-events: none;
}

/* 菜单里的任务列表：靠留白和字体层级分组，不加分隔线 */
.menu.wide {
  width: 290px;
  padding-top: 8px;
}

.task-head {
  margin: 0 0 4px;
  padding: 0 8px;
  color: var(--ui-text-muted);
  font-family: var(--font-kaiti);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.07em;
}

.task-list {
  margin-bottom: 10px;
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
</style>

<template>
  <div class="lav">
    <div v-if="step === 'pick'" key="pick" class="lav-step">
      <button type="button" class="lav-back" @click="emit('cancel')">← 返回图库</button>
      <h3 class="lav-title">添加图库</h3>
      <div class="lav-steps" aria-label="添加步骤">
        <span class="lav-step-dot on" data-n="1">选择文件夹</span>
        <span class="lav-step-dot" data-n="2">确认</span>
      </div>

      <div class="lav-pathbar">
        <input
          ref="pathInputRef"
          v-model="pathInput"
          class="lav-path"
          :class="{ 'is-error': !!browseError }"
          type="text"
          placeholder="输入或粘贴路径，按回车跳转"
          spellcheck="false"
          aria-label="文件夹路径"
          @keydown.enter.prevent="jumpToInput"
          @input="browseError = ''"
        />
        <button type="button" class="act-btn lav-up" :disabled="!canGoUp || loading" @click="goUp">
          上一级
        </button>
      </div>
      <p class="lav-err-slot" :role="browseError ? 'alert' : undefined">{{ browseError }}</p>

      <!-- 切换目录时保留旧列表并调暗，避免闪烁；仅首次加载时显示「加载中…」 -->
      <div ref="listRef" class="lav-list" :class="{ busy: loading && listing }" role="region" aria-label="文件夹列表">
        <div v-if="!listing" class="lav-empty">{{ loading ? '加载中…' : '' }}</div>

        <template v-else>
          <template v-if="listing.shortcuts?.length">
            <div class="lav-grp">快捷位置</div>
            <button
              v-for="s in listing.shortcuts"
              :key="'s:' + s.path"
              type="button"
              class="lav-row"
              v-tooltip="s.path"
              @click="openDir(s.path)"
            >
              <svg class="lav-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
                stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 11l9-8 9 8" />
                <path d="M5 10v10h14V10" />
              </svg>
              <span class="lav-name">{{ s.name }}</span>
              <svg class="lav-chev" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor"
                stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          </template>

          <div v-if="listing.shortcuts?.length && listing.entries.length" class="lav-grp">
            {{ listing.path === null ? '磁盘' : '文件夹' }}
          </div>

          <button
            v-for="e in listing.entries"
            :key="e.path"
            type="button"
            class="lav-row"
            @click="openDir(e.path)"
          >
            <svg v-if="listing.path === null" class="lav-ico" viewBox="0 0 24 24" width="16" height="16" fill="none"
              stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <rect x="3" y="7" width="18" height="10" rx="2" />
              <circle cx="17" cy="12" r="1" />
            </svg>
            <svg v-else class="lav-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
            <span class="lav-name" v-tooltip.overflow="e.name">{{ e.name }}</span>
            <svg class="lav-chev" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor"
              stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>

          <div v-if="!listing.entries.length && listing.path !== null" class="lav-empty">
            这里没有子文件夹
          </div>
        </template>
      </div>

      <div class="lav-foot">
        <span class="lav-sel" v-tooltip.overflow="canNext ? `将扫描：${selectedPath}` : ''">
          <template v-if="canNext">将扫描：<b>{{ selectedPath }}</b></template>
          <template v-else>进入一个文件夹，扫描的就是它和里面所有子文件夹</template>
        </span>
        <button type="button" class="act-btn quiet" @click="emit('cancel')">取消</button>
        <button type="button" class="act-btn primary" :disabled="!canNext" @click="goConfirm">下一步</button>
      </div>
    </div>

    <div v-else key="confirm" class="lav-step">
      <button type="button" class="lav-back" @click="goPick">← 重新选择文件夹</button>
      <h3 class="lav-title">添加图库</h3>
      <div class="lav-steps" aria-label="添加步骤">
        <span class="lav-step-dot ok" data-n="1">选择文件夹</span>
        <span class="lav-step-dot on" data-n="2">确认</span>
      </div>

      <div class="lav-card">
        <div class="lav-kv">文件夹</div>
        <div class="lav-kv-v">{{ selectedPath }}</div>
        <div class="lav-does">
          <span>读取照片和拍摄信息</span>
          <span>生成缩略图</span>
          <span>不复制、不改动原图</span>
        </div>
      </div>

      <div class="lav-card">
        <ScanThreadSlider
          v-model="draftThreads"
          :physical-cores="physicalCores"
          :logical-cores="logicalCores"
          :default-threads="defaultThreads"
          :max-threads="maxThreads"
          :disabled="starting"
        />
      </div>

      <p class="lav-err-slot" :role="scanError ? 'alert' : undefined">{{ scanError }}</p>

      <div class="lav-foot">
        <span class="lav-sel"></span>
        <button type="button" class="act-btn quiet" :disabled="starting" @click="emit('cancel')">取消</button>
        <button type="button" class="act-btn primary" :disabled="starting" @click="startScan">
          {{ starting ? '启动中…' : '开始扫描' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import ScanThreadSlider from './ScanThreadSlider.vue'
import { useScanThreads } from '../../composables/scanThreads'
import { adoptTask, type TaskInfo } from '../../composables/tasks'
import type { FsDirsResponse } from './types'

export type AddStep = 'pick' | 'confirm'

const emit = defineEmits<{
  (e: 'cancel'): void
  (e: 'started', task: TaskInfo, folderPath: string): void
  (e: 'update:step', value: AddStep): void
  (e: 'update:folder', value: string): void
}>()

const step = ref<AddStep>('pick')
const listing = ref<FsDirsResponse | null>(null)
const loading = ref(true)
const browseError = ref('')
const pathInput = ref('')
const selectedPath = ref('')
const listRef = ref<HTMLDivElement>()
const pathInputRef = ref<HTMLInputElement>()

const {
  threadCount,
  defaultThreads,
  physicalCores,
  logicalCores,
  maxThreads,
  loadScanThreads,
  saveScanThreads,
} = useScanThreads()

const draftThreads = ref(threadCount.value)
const starting = ref(false)
const scanError = ref('')

// 请求序号：连续快速点击时只采用最后一次请求的结果
let requestSeq = 0
let unmounted = false

type LoadResult = 'ok' | 'fail' | 'stale'

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json() as any
    return String(data?.message || data?.error || fallback)
  } catch {
    return fallback
  }
}

async function loadDir(target: string | null): Promise<LoadResult> {
  const seq = ++requestSeq
  loading.value = true
  browseError.value = ''

  let result: LoadResult = 'fail'
  let message = ''
  try {
    const url = '/api/fs/dirs' + (target ? `?path=${encodeURIComponent(target)}` : '')
    const res = await fetch(url)
    if (seq !== requestSeq || unmounted) return 'stale'

    if (res.ok) {
      const data = (await res.json()) as FsDirsResponse
      if (seq !== requestSeq || unmounted) return 'stale'
      listing.value = data
      const nextPath = data.path ?? ''
      selectedPath.value = nextPath
      pathInput.value = nextPath
      emit('update:folder', nextPath)
      result = 'ok'
    } else {
      message = await parseErrorMessage(res, '读取文件夹失败')
      if (seq !== requestSeq || unmounted) return 'stale'
    }
  } catch {
    if (seq !== requestSeq || unmounted) return 'stale'
    message = '读取文件夹失败：无法连接到服务器'
  }

  loading.value = false
  if (result === 'ok') {
    await nextTick()
    if (listRef.value) listRef.value.scrollTop = 0
  } else {
    browseError.value = message
  }
  return result
}

// 是否在 Windows 盘符根目录（如 C:\），其「上一级」是磁盘列表
const isDriveRoot = (p: string) => /^[a-zA-Z]:[\\/]?$/.test(p)

const upTarget = computed<string | null | undefined>(() => {
  const l = listing.value
  if (!l || l.path === null) return undefined
  if (l.parent !== null) return l.parent
  return isDriveRoot(l.path) ? null : undefined
})

const canGoUp = computed(() => upTarget.value !== undefined)
const canNext = computed(() => !loading.value && !!listing.value && listing.value.path !== null && !!selectedPath.value)

function openDir(target: string) {
  void loadDir(target)
}

function goUp() {
  const t = upTarget.value
  if (t !== undefined) void loadDir(t)
}

function jumpToInput() {
  const v = pathInput.value.trim()
  if (!v) {
    void loadDir(null)
    return
  }
  void loadDir(v)
}

function goConfirm() {
  if (!canNext.value) return
  scanError.value = ''
  draftThreads.value = threadCount.value
  step.value = 'confirm'
  emit('update:step', 'confirm')
}

function goPick() {
  scanError.value = ''
  step.value = 'pick'
  emit('update:step', 'pick')
}

async function startScan() {
  if (starting.value || !selectedPath.value) return
  starting.value = true
  scanError.value = ''
  try {
    // 保存用户选择的扫描线程数，之后扫描、重新扫描和批量重新扫描都会默认用它
    await saveScanThreads(draftThreads.value).catch(() => { /* 保存失败不阻断扫描 */ })
    const res = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        folderPath: selectedPath.value,
        threadCount: draftThreads.value,
      }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      // 409 且带回了正在运行的扫描任务：直接接管并切到该图库显示进度条
      if (res.status === 409 && data?.task) {
        adoptTask(data.task as TaskInfo)
        emit('started', data.task as TaskInfo, selectedPath.value)
        return
      }
      scanError.value = String(data?.message || data?.error || '扫描失败')
      return
    }
    if (data?.task) {
      adoptTask(data.task as TaskInfo)
      emit('started', data.task as TaskInfo, selectedPath.value)
    }
  } catch (e: any) {
    scanError.value = `扫描失败：${e?.message || '无法连接到服务器'}`
  } finally {
    starting.value = false
  }
}

watch(threadCount, (v) => {
  if (step.value === 'pick') draftThreads.value = v
})

onMounted(() => {
  emit('update:step', 'pick')
  emit('update:folder', '')
  void loadDir(null)
  void loadScanThreads().then(() => {
    draftThreads.value = threadCount.value
  })
})

onUnmounted(() => {
  unmounted = true
})

defineExpose({
  handleEscape(): boolean {
    if (step.value === 'confirm') {
      goPick()
      return true
    }
    return false
  },
})
</script>

<style scoped>
.lav {
  height: 100%;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  padding: 22px 36px 28px;
  box-sizing: border-box;
}

.lav-step {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  animation: lav-in 0.2s ease;
}

@keyframes lav-in {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.lav-back {
  align-self: flex-start;
  margin-bottom: 10px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  cursor: pointer;
  transition: color 0.15s ease;
}

.lav-back:hover {
  color: var(--ui-text-highlighted);
}

.lav-back:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 2px;
  border-radius: 4px;
}

.lav-title {
  margin: 0 0 6px;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-title);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

.lav-steps {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 16px;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  color: var(--ui-text-muted);
}

.lav-step-dot {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lav-step-dot::before {
  content: attr(data-n);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 50%;
  font-size: 11px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.lav-step-dot.on {
  color: var(--ui-text-highlighted);
}

.lav-step-dot.on::before {
  background: var(--ui-text-highlighted);
  border-color: var(--ui-text-highlighted);
  color: var(--ui-bg);
}

.lav-step-dot.ok::before {
  content: '✓';
  color: var(--sd-ok);
  border-color: var(--sd-ok);
}

.lav-pathbar {
  display: flex;
  align-items: center;
  gap: 8px;
}

.lav-path {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  height: var(--sd-ctl-h);
  padding: 0 10px;
  border: 1px solid var(--ui-border-accented);
  border-radius: var(--sd-r-ctl);
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  font-family: ui-monospace, Consolas, monospace;
  font-size: var(--sd-fs-body);
  outline: none;
  transition: border-color 0.15s ease;
}

.lav-path::placeholder {
  font-family: var(--sd-font);
  color: var(--ui-text-muted);
}

.lav-path:focus {
  border-color: var(--ui-text-muted);
}

.lav-path.is-error {
  border-color: var(--ui-error, #e5484d);
}

.lav-up {
  flex-shrink: 0;
  white-space: nowrap;
}

/* 预留一行错误提示高度，报错出现或消失时不挤压下方列表和底部按钮 */
.lav-err-slot {
  min-height: 20px;
  margin: 4px 0 6px;
  font-size: var(--sd-fs-cap);
  line-height: 1.4;
  color: var(--ui-error, #e5484d);
}

.lav-list {
  flex: 1;
  min-height: 220px;
  max-height: 460px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  padding: 6px;
  border: 1px solid var(--ui-border);
  border-radius: var(--sd-r-card);
  background: var(--sd-base);
  box-sizing: border-box;
  transition: opacity 0.15s ease;
}

.lav-list.busy {
  opacity: 0.5;
  pointer-events: none;
}

.lav-grp {
  padding: 8px 10px 4px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lav-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.lav-row:hover {
  background: var(--sd-chrome-hover);
}

.lav-row:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.lav-ico {
  flex-shrink: 0;
  color: var(--ui-text-muted);
}

.lav-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lav-chev {
  flex-shrink: 0;
  color: var(--ui-text-muted);
  opacity: 0.55;
}

.lav-empty {
  padding: 36px 12px;
  text-align: center;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-muted);
}

.lav-card {
  margin-bottom: 12px;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--sd-base);
}

.lav-kv {
  margin-bottom: 4px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lav-kv-v {
  font-family: ui-monospace, Consolas, monospace;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-highlighted);
  word-break: break-all;
}

.lav-does {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin-top: 10px;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-muted);
}

.lav-does span::before {
  content: '✓ ';
  color: var(--sd-ok);
}

.lav-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
}

.lav-sel {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lav-sel b {
  font-weight: 400;
  font-family: ui-monospace, Consolas, monospace;
  color: var(--ui-text-highlighted);
}

@media (max-width: 640px) {
  .lav {
    padding: 16px 16px 20px;
  }

  .lav-foot {
    flex-wrap: wrap;
  }

  .lav-sel {
    flex-basis: 100%;
  }
}

html[data-motion='low'] .lav-step,
html[data-motion='low'] .lav-list,
html[data-motion='low'] .lav-row,
html[data-motion='low'] .lav-back,
html[data-motion='low'] .lav-path {
  animation: none;
  transition: none;
}
</style>

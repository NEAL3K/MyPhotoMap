<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">屏幕预览</span><HelpTip :text="['像素很多的大图（约 1250 万像素以上）在查看器里先显示预先缩好的屏幕尺寸预览，放大到比预览更清晰时才读原图，翻看更流畅', '新扫描的照片扫描时就会生成；这里给已有的照片补生成。会读取全部原图，要花一阵，随时可以停止，下次接着做。进度在左下角的设置按钮里']" />
      <p class="desc" :class="{ 'is-error': !!error }">{{ descText }}</p>
    </div>
    <div class="btn-group">
      <button v-if="task" type="button" class="act-btn quiet pv-stop" :aria-label="task.status === 'queued' ? '取消排队的预览生成' : '停止生成预览'"
        :disabled="task.cancelling" @click="askCancel(task)">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
      <button v-else-if="status && status.pending > 0" type="button" class="act-btn" :disabled="busy" @click="start">
        {{ status.done > 0 ? '继续生成' : '生成预览' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import HelpTip from '../HelpTip.vue'
import { getToken } from '../../../utils/albumsApi'
import { adoptTask, askCancel, onTaskFinished, progressText, useTasks, type TaskInfo } from '../../../composables/tasks'

type PreviewStatus = { eligible: number; done: number; pending: number; bytes: number }

const { activeTasks, etaSec } = useTasks()
const status = ref<PreviewStatus | null>(null)
const busy = ref(false)
const error = ref('')

// 全库只有一个预览任务
const task = computed<TaskInfo | null>(() => activeTasks.value.find((t) => t.kind === 'preview') ?? null)

function formatSize(bytes: number) {
  const mb = bytes / 1024 / 1024
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(1)} MB`
}

const descText = computed(() => {
  if (error.value) return error.value
  const s = status.value
  if (!s) return ''
  const have = s.done > 0 ? `已有 ${s.done} 张，占用 ${formatSize(s.bytes)}` : ''
  if (task.value) {
    const t = task.value
    const p = progressText(t, etaSec.value[t.id])
    // 运行中：已处理 12 / 340 张 · 3% · 约 5 分钟
    return t.status === 'running' && t.total > 0 && !t.cancelling ? `已处理 ${Math.min(t.processed, t.total)} / ${t.total} 张 · ${p}` : p
  }
  if (s.eligible === 0) return '图库里没有需要预览的大图'
  if (s.pending === 0) return `${s.eligible} 张大图都有预览，占用 ${formatSize(s.bytes)}`
  return `${s.pending} 张大图还没有预览${have ? `（${have}）` : ''}`
})

async function load() {
  try {
    const res = await fetch('/api/previews/status')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    status.value = (await res.json()) as PreviewStatus
    error.value = ''
  } catch (e: any) {
    error.value = `读取失败：${e?.message || e}`
  }
}

async function start() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    // 开始补生成是修改类接口，要带本次启动的令牌；被拒绝（软件重启过）时重取一次
    let res: Response
    for (let attempt = 0; ; attempt++) {
      res = await fetch('/api/previews/backfill', { method: 'POST', headers: { 'X-PhotoMap-Token': await getToken(attempt > 0) } })
      if (res.status !== 401 || attempt > 0) break
    }
    const data = await res.json().catch(() => ({}))
    // 409：已经有一个在跑或排队，直接接上它
    if (data?.task) adoptTask(data.task as TaskInfo)
    else if (!res.ok) throw new Error(data?.message || data?.error || `HTTP ${res.status}`)
    await load()
  } catch (e: any) {
    error.value = `启动失败：${e?.message || e}`
  } finally {
    busy.value = false
  }
}

// 预览任务结束（含取消、失败）后刷新已有张数和占用空间
const off = onTaskFinished((t) => {
  if (t.kind === 'preview') void load()
})
onMounted(load)
onBeforeUnmount(off)
</script>

<style scoped>
.pv-stop {
  padding: 0 8px;
}
</style>

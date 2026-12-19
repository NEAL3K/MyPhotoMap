import { computed, onBeforeUnmount, ref } from 'vue'
import { getToken } from '../utils/albumsApi'
import { adoptTask, onTaskFinished, useTasks, type TaskInfo } from './tasks'

export type PreviewStatus = { eligible: number; done: number; pending: number; bytes: number }

/**
 * 屏幕尺寸预览补生成：状态（还差多少张、已占空间）+ 开始。
 * 补生成是后台任务（kind=preview），进度和取消走统一的任务列表；这里只管状态读取和「开始」。
 */
export function usePreviewBackfill() {
  const { tasks, activeTasks } = useTasks()
  const status = ref<PreviewStatus | null>(null)
  const busy = ref(false)
  const error = ref('')

  // 全库只有一个预览任务
  const task = computed<TaskInfo | null>(() => activeTasks.value.find((t) => t.kind === 'preview') ?? null)
  // 最近一次结束的预览任务失败了：留着原因，直到再开始
  const failed = computed<TaskInfo | null>(() => {
    if (task.value) return null
    const last = [...tasks.value].reverse().find((t) => t.kind === 'preview' && t.status !== 'queued' && t.status !== 'running')
    return last && last.status === 'failed' ? last : null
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
  onBeforeUnmount(off)

  return { status, busy, error, task, failed, load, start }
}

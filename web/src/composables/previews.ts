import { ui } from './uiText'
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { getToken } from '../utils/albumsApi'
import { pathCompareKey, samePath } from '../utils/folderPath'
import { adoptTask, isActive, onTaskFinished, useTasks, type TaskInfo } from './tasks'

export type PreviewStatus = { eligible: number; done: number; pending: number; bytes: number }

const keyOf = (root: string | null) => (root === null ? '' : pathCompareKey(root))

/**
 * 按图库管理屏幕尺寸预览补生成：状态（还差多少张、已占空间）+ 开始。
 * 补生成是后台任务（kind=preview，target=root），进度和取消走统一的任务列表；这里只管状态读取和「开始」。
 */
export function usePreviewBackfill(currentRoot: Ref<string | null | undefined>) {
  const { tasks, activeTasks } = useTasks()
  const statuses = ref<Record<string, PreviewStatus>>({})
  const busyKeys = ref<Record<string, boolean>>({})
  const errorKeys = ref<Record<string, string>>({})

  const status = computed<PreviewStatus | null>(() => {
    const r = currentRoot.value
    return r === undefined ? null : (statuses.value[keyOf(r)] ?? null)
  })
  const busy = computed(() => {
    const r = currentRoot.value
    return r === undefined ? false : !!busyKeys.value[keyOf(r)]
  })
  const error = computed(() => {
    const r = currentRoot.value
    return r === undefined ? '' : (errorKeys.value[keyOf(r)] ?? '')
  })

  // 当前图库进行中或排队的预览任务
  const task = computed<TaskInfo | null>(() => {
    const r = currentRoot.value
    if (r === undefined) return null
    return activeTasks.value.find((t) => t.kind === 'preview' && samePath(t.target, r)) ?? null
  })
  // 当前图库最近一次结束的预览任务失败了：留着原因，直到再开始
  const failed = computed<TaskInfo | null>(() => {
    const r = currentRoot.value
    if (r === undefined || task.value) return null
    const last = tasks.value.find((t) => t.kind === 'preview' && samePath(t.target, r) && !isActive(t))
    return last && last.status === 'failed' ? last : null
  })

  async function load(root: string | null | undefined = currentRoot.value) {
    if (root === undefined) return
    const k = keyOf(root)
    try {
      const res = await fetch(`/api/previews/status?root=${encodeURIComponent(root ?? '')}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as PreviewStatus
      statuses.value = { ...statuses.value, [k]: data }
      if (errorKeys.value[k]) {
        const nextErr = { ...errorKeys.value }
        delete nextErr[k]
        errorKeys.value = nextErr
      }
    } catch (e: any) {
      errorKeys.value = { ...errorKeys.value, [k]: ui('读取失败：{0}', e?.message || e) }
    }
  }

  async function start(root: string | null | undefined = currentRoot.value) {
    if (root === undefined) return
    const k = keyOf(root)
    if (busyKeys.value[k]) return
    busyKeys.value = { ...busyKeys.value, [k]: true }
    if (errorKeys.value[k]) {
      const nextErr = { ...errorKeys.value }
      delete nextErr[k]
      errorKeys.value = nextErr
    }
    try {
      // 开始补生成是修改类接口，要带本次启动的令牌；被拒绝（软件重启过）时重取一次
      let res: Response
      for (let attempt = 0; ; attempt++) {
        res = await fetch('/api/previews/backfill', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-PhotoMap-Token': await getToken(attempt > 0),
          },
          body: JSON.stringify({ root }),
        })
        if (res.status !== 401 || attempt > 0) break
      }
      const data = await res.json().catch(() => ({}))
      // 409：该图库已经有一个在跑或排队，直接接上它
      if (data?.task) adoptTask(data.task as TaskInfo)
      else if (!res.ok) throw new Error(data?.message || data?.error || `HTTP ${res.status}`)
      await load(root)
    } catch (e: any) {
      errorKeys.value = { ...errorKeys.value, [k]: ui('启动失败：{0}', e?.message || e) }
    } finally {
      busyKeys.value = { ...busyKeys.value, [k]: false }
    }
  }

  watch(
    currentRoot,
    (r) => {
      if (r !== undefined) void load(r)
    },
    { immediate: true },
  )

  // 预览或扫描任务结束（含取消、失败）后刷新对应图库的统计（扫描也会生成/清理预览）
  const off = onTaskFinished((t) => {
    if (t.kind !== 'preview' && t.kind !== 'scan') return
    const r = currentRoot.value
    if (r !== undefined && (t.target === null || samePath(t.target, r))) {
      void load(r)
    } else if (t.target !== null && statuses.value[keyOf(t.target)]) {
      const next = { ...statuses.value }
      delete next[keyOf(t.target)]
      statuses.value = next
    }
  })
  onBeforeUnmount(off)

  return { status, busy, error, task, failed, load, start }
}

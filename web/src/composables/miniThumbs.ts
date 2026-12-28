import { ui } from './uiText'
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { getToken } from '../utils/albumsApi'
import { pathCompareKey, samePath } from '../utils/folderPath'
import { adoptTask, isActive, onTaskFinished, useTasks, type TaskInfo } from './tasks'

export type MiniThumbStatus = { total: number; done: number; pending: number; missing: number; bytes: number }

const keyOf = (root: string | null) => (root === null ? '' : pathCompareKey(root))

/**
 * 按图库管理旧照片迷你缩略图补生成：状态（待补生成 / 已有 / 缺少缩略图文件 / 占用空间）+ 开始。
 * 补生成是后台任务（kind=mini-thumb，target=root），进度和取消走统一的任务列表。
 */
export function useMiniThumbBackfill(currentRoot: Ref<string | null | undefined>) {
  const { tasks, activeTasks } = useTasks()
  const statuses = ref<Record<string, MiniThumbStatus>>({})
  const busyKeys = ref<Record<string, boolean>>({})
  const errorKeys = ref<Record<string, string>>({})

  const status = computed<MiniThumbStatus | null>(() => {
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

  const task = computed<TaskInfo | null>(() => {
    const r = currentRoot.value
    if (r === undefined) return null
    return activeTasks.value.find((t) => t.kind === 'mini-thumb' && samePath(t.target, r)) ?? null
  })
  const failed = computed<TaskInfo | null>(() => {
    const r = currentRoot.value
    if (r === undefined || task.value) return null
    const last = tasks.value.find((t) => t.kind === 'mini-thumb' && samePath(t.target, r) && !isActive(t))
    return last && last.status === 'failed' ? last : null
  })

  async function load(root: string | null | undefined = currentRoot.value) {
    if (root === undefined) return
    const k = keyOf(root)
    try {
      const res = await fetch(`/api/mini-thumbs/status?root=${encodeURIComponent(root ?? '')}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as MiniThumbStatus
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
      let res: Response
      for (let attempt = 0; ; attempt++) {
        res = await fetch('/api/mini-thumbs/backfill', {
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

  const off = onTaskFinished((t) => {
    if (t.kind !== 'mini-thumb' && t.kind !== 'scan') return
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

import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { getToken } from '../utils/albumsApi'
import { pathCompareKey, samePath } from '../utils/folderPath'
import { adoptTask, isActive, onTaskFinished, useTasks, type TaskInfo, type TaskKind } from './tasks'

export type MaintMode = 'fill' | 'rebuild'

export type CacheMaintStatus = {
  total?: number
  eligible?: number
  done: number
  pending: number
  missing?: number
  missingSource?: number
  bytes?: number
}

const keyOf = (root: string | null) => (root === null ? '' : pathCompareKey(root))

/** 带鉴权令牌的 JSON 请求；401 时刷新令牌重试一次 */
export async function authJson(url: string, method: string, body?: unknown): Promise<any> {
  let res: Response
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-PhotoMap-Token': await getToken(attempt > 0),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    if (res.status !== 401 || attempt > 0) break
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `HTTP ${res.status}`) as Error & { status?: number; data?: any }
    err.status = res.status
    err.data = data
    throw err
  }
  return data
}

/**
 * 通用图库缓存维护 hook：统一管理状态读取、补齐 / 重新生成后台任务、以及删除。
 */
export function useCacheMaint<T extends CacheMaintStatus>(
  currentRoot: Ref<string | null | undefined>,
  opts: {
    kind: TaskKind
    baseUrl: string
    canDelete?: boolean
    /** 哪些任务结束后需要重新读取统计（默认自身和 scan） */
    refreshOn?: TaskKind[]
  },
) {
  const { tasks, activeTasks } = useTasks()
  const statuses = ref<Record<string, T>>({})
  const busyKeys = ref<Record<string, boolean>>({})
  const errorKeys = ref<Record<string, string>>({})

  const status = computed<T | null>(() => {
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
    return activeTasks.value.find((t) => t.kind === opts.kind && samePath(t.target, r)) ?? null
  })
  const failed = computed<TaskInfo | null>(() => {
    const r = currentRoot.value
    if (r === undefined || task.value) return null
    const last = tasks.value.find((t) => t.kind === opts.kind && samePath(t.target, r) && !isActive(t))
    return last && last.status === 'failed' ? last : null
  })

  function clearErr(k: string) {
    if (!errorKeys.value[k]) return
    const next = { ...errorKeys.value }
    delete next[k]
    errorKeys.value = next
  }

  async function load(root: string | null | undefined = currentRoot.value) {
    if (root === undefined) return
    const k = keyOf(root)
    try {
      const res = await fetch(`${opts.baseUrl}/status?root=${encodeURIComponent(root ?? '')}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as T
      statuses.value = { ...statuses.value, [k]: data }
      clearErr(k)
    } catch (e: any) {
      errorKeys.value = { ...errorKeys.value, [k]: `读取失败：${e?.message || e}` }
    }
  }

  async function start(root: string | null | undefined = currentRoot.value, mode: MaintMode = 'fill') {
    if (root === undefined) return
    const k = keyOf(root)
    if (busyKeys.value[k]) return
    busyKeys.value = { ...busyKeys.value, [k]: true }
    clearErr(k)
    try {
      const data = await authJson(`${opts.baseUrl}/backfill`, 'POST', { root, mode })
      if (data?.task) adoptTask(data.task as TaskInfo)
      await load(root)
    } catch (e: any) {
      // 409：该图库已经有一个在跑或排队，直接接上它
      if (e?.data?.task) adoptTask(e.data.task as TaskInfo)
      else errorKeys.value = { ...errorKeys.value, [k]: `启动失败：${e?.message || e}` }
      await load(root)
    } finally {
      busyKeys.value = { ...busyKeys.value, [k]: false }
    }
  }

  async function remove(root: string | null | undefined = currentRoot.value): Promise<{ deletedFiles?: number; clearedPhotos?: number; freedBytes?: number }> {
    if (!opts.canDelete || root === undefined) throw new Error('不支持删除')
    const k = keyOf(root)
    busyKeys.value = { ...busyKeys.value, [k]: true }
    clearErr(k)
    try {
      const data = await authJson(opts.baseUrl, 'DELETE', { root })
      if (data?.status) statuses.value = { ...statuses.value, [k]: data.status as T }
      else await load(root)
      return data
    } catch (e: any) {
      errorKeys.value = { ...errorKeys.value, [k]: `删除失败：${e?.message || e}` }
      throw e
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

  const refreshKinds = new Set<TaskKind>(opts.refreshOn ?? [opts.kind, 'scan'])
  const off = onTaskFinished((t) => {
    if (!refreshKinds.has(t.kind)) return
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

  return { status, busy, error, task, failed, load, start, remove }
}

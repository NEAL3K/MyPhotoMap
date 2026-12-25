import { computed, ref, type Ref } from 'vue'
import { getToken } from '../utils/albumsApi'
import { pathCompareKey, samePath } from '../utils/folderPath'
import { adoptTask, isActive, useTasks, type TaskInfo, type TaskKind } from './tasks'

export type MaintMode = 'fill' | 'rebuild'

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
 * 通用图库缓存维护 hook：补齐 / 重新生成后台任务，以及删除。
 * 「已有几张」不在这里读：各处统一取图库汇总（maint-summary），服务器统计完推送后重读。
 */
export function useCacheMaint(
  currentRoot: Ref<string | null | undefined>,
  opts: {
    kind: TaskKind
    baseUrl: string
    canDelete?: boolean
    /** 「进行中」记录：点下去、拿到任务、请求失败、删除完成 */
    onBegin?: (root: string | null, action: 'build' | 'delete') => void
    onTask?: (root: string | null, task: TaskInfo) => void
    onFail?: (root: string | null) => void
    onDeleted?: (root: string | null, finishedAt: string) => void
  },
) {
  const { tasks, activeTasks } = useTasks()
  const busyKeys = ref<Record<string, boolean>>({})
  const errorKeys = ref<Record<string, string>>({})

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

  async function start(root: string | null | undefined = currentRoot.value, mode: MaintMode = 'fill') {
    if (root === undefined) return
    const k = keyOf(root)
    if (busyKeys.value[k]) return
    busyKeys.value = { ...busyKeys.value, [k]: true }
    clearErr(k)
    opts.onBegin?.(root, 'build')
    const follow = (t: TaskInfo) => {
      adoptTask(t)
      opts.onTask?.(root, t)
    }
    try {
      const data = await authJson(`${opts.baseUrl}/backfill`, 'POST', { root, mode })
      if (data?.task) {
        follow(data.task as TaskInfo)
        return data.task as TaskInfo
      }
      opts.onFail?.(root)
    } catch (e: any) {
      // 409：该图库已经有一个在跑或排队，直接接上它
      if (e?.data?.task) follow(e.data.task as TaskInfo)
      else {
        opts.onFail?.(root)
        if (mode === 'rebuild') throw e
        errorKeys.value = { ...errorKeys.value, [k]: `启动失败：${e?.message || e}` }
      }
    } finally {
      busyKeys.value = { ...busyKeys.value, [k]: false }
    }
  }

  async function remove(root: string | null | undefined = currentRoot.value): Promise<{ deletedFiles?: number; clearedPhotos?: number; freedBytes?: number }> {
    if (!opts.canDelete || root === undefined) throw new Error('不支持删除')
    const k = keyOf(root)
    busyKeys.value = { ...busyKeys.value, [k]: true }
    clearErr(k)
    opts.onBegin?.(root, 'delete')
    try {
      const data = await authJson(opts.baseUrl, 'DELETE', { root })
      opts.onDeleted?.(root, data?.finishedAt ?? new Date().toISOString())
      return data
    } catch (e: any) {
      opts.onFail?.(root)
      throw e
    } finally {
      busyKeys.value = { ...busyKeys.value, [k]: false }
    }
  }

  return { busy, error, task, failed, start, remove }
}

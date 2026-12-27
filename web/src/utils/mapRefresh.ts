import type { AppEvent, TaskEvent } from '../composables/appEvents'
import type { TaskInfo } from '../composables/tasks'
import type { PhotoMarker } from './clustering'
import { coalesce, isFullChange } from './photoSync'

/** 只在足迹页读过位置后工作。扫描进度限频，结束、取消、失败和重连都补读最终状态。 */
export function createMapRefresh(refresh: () => Promise<void>, moving: () => boolean) {
  let stopped = false
  let deferred = false
  let nextProgress = 0
  const schedule = coalesce(async () => {
    if (stopped) return
    if (moving()) {
      deferred = true
      return
    }
    await refresh()
  }, 200)

  function notify(event: TaskEvent | AppEvent) {
    if (stopped) return
    if (event.type === 'task') {
      const task = event.task as TaskInfo
      if (task.kind !== 'scan' && task.kind !== 'geocode') return
      if (task.status === 'queued') return
      if (task.status === 'running') {
        const now = Date.now()
        if (!task.processed || now < nextProgress) return
        nextProgress = now + 3000
      }
    } else if (!isFullChange(event)) return
    schedule()
  }

  return {
    notify,
    defer() { deferred = true },
    settled() {
      if (deferred && !stopped) schedule()
      deferred = false
    },
    stop() { stopped = true },
  }
}

/** 用位置接口的原始响应去重，没变化时连解析、重建标记也省掉。 */
export function readLocationChanges(response: string, previous: string): PhotoMarker[] | null {
  return response === previous ? null : JSON.parse(response)
}

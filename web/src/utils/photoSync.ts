/**
 * 照片 store 收到改动后怎样更新已读进来的照片。纯函数，由 stores/photos.ts 使用
 */

type SyncPhoto = { id: string; previewUrl?: string | null }

// 只有网络中断和可重试的服务错误能保留同一范围的上次结果。权限、无效请求和损坏的响应不能回退。
export function transientReadError(error: unknown): boolean {
  const status = (error as { status?: number })?.status
  return status === 408 || status === 429 || (status != null && status >= 500 && status < 600)
    || (status == null && error instanceof TypeError)
}

/**
 * 这条通知是不是要把照片整体重新读取：断线重连，或不带单张内容的 photos-changed
 * （移除图库、更改位置、重置、改成片文件夹、改预览方式等）
 */
export function isFullChange(e: { type: string; rev?: string; photos?: unknown }): boolean {
  return e.type === 'reconnected' || (e.type === 'photos-changed' && !(e.rev && e.photos))
}

/**
 * 重新读取的结果并进原来的列表：同一张照片沿用原对象（看图器、卡片不会被整个换掉），顺序和增删按新结果
 */
export function mergePhotos<T extends SyncPhoto>(current: T[], fresh: T[]): T[] {
  const byId = new Map(current.map((p) => [p.id, p]))
  return fresh.map((next) => {
    const old = byId.get(next.id)
    if (!old) return next
    // 页面手里是现场生成地址、服务端已经给出文件地址：两者是同一张预览（前者会跳转到后者），
    // 不换，免得看图器里正在显示的这张重新读一遍
    const keep = old.previewUrl?.startsWith('/api/') && next.previewUrl?.startsWith('/screen/') ? old.previewUrl : next.previewUrl
    return Object.assign(old, next, { previewUrl: keep })
  })
}

const sameValue = (a: unknown, b: unknown) => a === b || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]))

/** 把几个字段写到对应的照片上；返回是否真的有变化（列表按内容比，同一次改动的回执和通知不算两次） */
export function patchPhotos<T extends { id: string }>(items: T[] | Map<string, T>, patches: ({ id: string } & Partial<T>)[], onChange?: (key: string) => void): boolean {
  const byId = items instanceof Map ? items : new Map(items.map((p) => [p.id, p]))
  let changed = false
  for (const patch of patches) {
    const photo = byId.get(String(patch.id))
    if (!photo) continue
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'id' || sameValue(photo[key as keyof T], value)) continue
      photo[key as keyof T] = value as T[keyof T]
      onChange?.(key)
      changed = true
    }
  }
  return changed
}

/**
 * 把短时间里的多次触发合并成一次执行；执行期间又被触发，结束后再执行一次
 */
export function coalesce(run: () => Promise<unknown>, delay: number): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let again = false
  const trigger = () => {
    if (running) {
      again = true
      return
    }
    if (timer !== null) return
    timer = setTimeout(async () => {
      timer = null
      running = true
      try {
        await run()
      } finally {
        running = false
        if (again) {
          again = false
          trigger()
        }
      }
    }, delay)
  }
  return trigger
}

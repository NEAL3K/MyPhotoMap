import { onBeforeUnmount, ref, type Ref } from 'vue'
import { subscribeStorageEvents } from './appEvents'

export type StorageBucket = { files: number; bytes: number }
export type StorageParts = { thumbs: StorageBucket; miniThumbs: StorageBucket; previews: StorageBucket; screenPreviews: StorageBucket }
export type LibraryStorageItem = StorageParts & { root: string | null }
export type StorageSnapshot = {
  startedAt: string
  missingVersion?: number
  computedAt: string
  libraries: LibraryStorageItem[]
  /** 不属于任何图库的残留文件 */
  other: StorageParts
  /** 各图库加残留文件的合计（等于四个缓存目录第一层文件的实际大小） */
  total: StorageParts
}

export const emptyParts = (): StorageParts => ({
  thumbs: { files: 0, bytes: 0 },
  miniThumbs: { files: 0, bytes: 0 },
  previews: { files: 0, bytes: 0 },
  screenPreviews: { files: 0, bytes: 0 },
})

/**
 * 各图库的缩略图 / HEIC 预览 / 屏幕尺寸预览占用空间。
 * 服务器在后台统计并缓存：还没有结果时 snapshot 为 null（界面显示「统计中」），
 * 统计更新后服务器推送 storage-changed，这里据此重新读取。active 为假（对话框关着）时不读也不订阅。
 */
export function useLibraryStorage(active: Ref<boolean>) {
  const snapshot = ref<StorageSnapshot | null>(null)
  const computing = ref(false)
  const failed = ref(false)
  let off: (() => void) | null = null

  async function load() {
    try {
      const res = await fetch('/api/libraries/storage')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const d = (await res.json()) as { computing: boolean; snapshot: StorageSnapshot | null }
      // 几个请求同时在路上时，旧的回来得晚，不能盖掉新的
      if (!d.snapshot || !snapshot.value || d.snapshot.startedAt >= snapshot.value.startedAt) snapshot.value = d.snapshot
      computing.value = d.computing
      failed.value = false
      // 服务器说还在算：稍后再来确认一次（推送丢了也不会一直显示「统计中」）
      if (d.computing) scheduleRecheck()
      else if (recheck) {
        clearTimeout(recheck)
        recheck = null
      }
    } catch {
      failed.value = true
    }
  }

  let recheck: ReturnType<typeof setTimeout> | null = null
  function scheduleRecheck() {
    if (recheck || !active.value) return
    recheck = setTimeout(() => {
      recheck = null
      if (active.value) void load()
    }, 4000)
  }

  function start() {
    if (off) return
    off = subscribeStorageEvents(() => {
      if (active.value) void load()
    })
    void load()
  }

  function stop() {
    off?.()
    off = null
    if (recheck) clearTimeout(recheck)
    recheck = null
  }

  onBeforeUnmount(stop)
  return { snapshot, computing, failed, load, start, stop }
}

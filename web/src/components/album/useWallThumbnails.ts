import { nextTick, onBeforeUnmount, shallowReactive, type ObjectDirective } from 'vue'
import { fetchWallThumbnails } from '../../utils/albumsApi'

/** 相册墙与建议抽屉都只解析视口附近卡片的相纸地址，每批共用一次查询。 */
export function useWallThumbnails() {
  const urls = shallowReactive(new Map<string, string>())
  const ids = new WeakMap<Element, string[]>()
  const visible = new Set<Element>()
  const controller = new AbortController()
  const checked = new Set<string>()
  const attempts = new Map<string, number>()
  const waiting = new Set<string>()
  let retryTimer: number | undefined
  function resetRetries() {
    clearTimeout(retryTimer)
    retryTimer = undefined
    waiting.clear()
    attempts.clear()
  }
  function retry(batch: string[]) {
    // 同一批失败不挡住其他卡片。重试时重新取当前可见的编号，每张最多补读两次。
    for (const id of batch) {
      const count = (attempts.get(id) ?? 0) + 1
      attempts.set(id, count)
      if (count <= 2) waiting.add(id)
      else checked.add(id)
    }
    if (!waiting.size || retryTimer != null) return
    retryTimer = window.setTimeout(() => {
      retryTimer = undefined
      waiting.clear()
      schedule()
    }, 600)
  }
  let revision = 0
  let scheduled = false
  let loading = false
  function schedule() {
    if (scheduled) return
    scheduled = true
    // 等 Vue 更新卡片绑定后再收集编号，避免刷新时先查一次旧封面。
    void nextTick(flush)
  }
  async function flush() {
    if (loading) return
    loading = true
    try {
      while (scheduled) {
        scheduled = false
        const mine = revision
        const needed = new Set([...visible].flatMap(el => ids.get(el) ?? []))
        const missing = [...needed].filter(id => !checked.has(id) && !waiting.has(id))
        for (let i = 0; i < missing.length; i += 96) {
          const batch = missing.slice(i, i + 96)
          const rows = await fetchWallThumbnails(batch, controller.signal).catch(() => null)
          if (mine !== revision) break
          if (!rows) {
            retry(batch)
            continue
          }
          const fresh = new Map<string, string>()
          for (const row of rows) fresh.set(row.id, row.thumbnailUrl)
          for (const id of batch) {
            checked.add(id)
            const url = fresh.get(id)
            if (url) urls.set(id, url)
            else urls.delete(id)
          }
          if (scheduled) break
        }
      }
    } finally {
      loading = false
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting && ids.has(e.target)) visible.add(e.target)
      else visible.delete(e.target)
    }
    schedule()
  }, { rootMargin: '160px' })
  const vWallThumbs: ObjectDirective<HTMLElement, string[]> = {
    mounted(el, binding) {
      ids.set(el, binding.value)
      observer.observe(el)
    },
    updated(el, binding) {
      if (binding.value === binding.oldValue) return
      ids.set(el, binding.value)
      if (visible.has(el)) schedule()
    },
    unmounted(el) {
      observer.unobserve(el)
      visible.delete(el)
      ids.delete(el)
    },
  }
  onBeforeUnmount(() => {
    resetRetries()
    controller.abort()
    observer.disconnect()
    visible.clear()
    revision++
  })
  function invalidate() {
    revision++
    // 保留当前相纸直到新地址到达，避免改名等通知使所有封面闪白。
    resetRetries()
    checked.clear()
    schedule()
  }
  return { vWallThumbs, thumbById: urls, invalidate }
}

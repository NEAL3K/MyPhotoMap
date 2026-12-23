import { defineStore } from 'pinia'
import { subscribeAppEvents, subscribeTrashEvents } from '../composables/appEvents'
import { mutate } from '../utils/albumsApi'
import type { TrashFiles } from '../utils/trashFiles'

export type TrashItem = {
  id: string
  files: TrashFiles | null // 同名 JPG 和 RAW 都有时，删除哪个；其余为 null
  error: string | null // 上次没有删成的原因
}
export type TrashState = {
  items: TrashItem[]
  defaultFiles: TrashFiles
  counts: { jpg: number; raw: number; other: number }
  rev: string
}
export type TrashUndo = { ids: string[]; files?: Record<string, TrashFiles>; addedAt?: Record<string, string> }

let syncing = false
let seq = 0 // 只采用最后一次请求的结果

/** 垃圾桶的状态，全部由服务端算好（services/trash.ts），界面只显示 */
export const useTrashStore = defineStore('trash', {
  state: () => ({
    items: [] as TrashItem[],
    defaultFiles: 'both' as TrashFiles,
    counts: { jpg: 0, raw: 0, other: 0 },
    rev: '',
    loaded: false,
  }),
  getters: {
    byId: (s) => new Map(s.items.map((i) => [i.id, i])),
    count: (s) => s.items.length,
  },
  actions: {
    /** 整个应用只订阅一次（App.vue） */
    startSync() {
      if (syncing) return
      syncing = true
      const reload = () => void this.load().catch(() => {}) // 读不到时保持原样，重连后会再读
      subscribeTrashEvents(reload)
      // 照片整体变了（扫描、移除图库、重置数据库）：垃圾桶里的可能已经不在了。改地名（带 photos）不影响
      subscribeAppEvents((e) => {
        if (e.type === 'photos-changed' && !e.photos) reload()
      })
      reload()
    },
    has(id: string): boolean {
      return this.byId.has(id)
    },
    async run(request: () => Promise<TrashState>): Promise<TrashState> {
      const mine = ++seq
      const s = await request()
      if (mine === seq) {
        this.items = s.items
        this.defaultFiles = s.defaultFiles
        this.counts = s.counts
        this.rev = s.rev
        this.loaded = true
      }
      return s
    },
    load() {
      return this.run(async () => {
        const res = await fetch('/api/trash')
        if (!res.ok) throw new Error(`读取失败（${res.status}）`)
        return res.json()
      })
    },
    /** 先改界面再请求，图标和下一张不用等；失败时重新读取，回到原样 */
    async optimistic<T extends TrashState>(change: () => void, request: () => Promise<T>): Promise<T> {
      change()
      try {
        return (await this.run(request)) as T
      } catch (e) {
        void this.load().catch(() => {})
        throw e
      }
    },
    add(input: TrashUndo) {
      return this.optimistic(
        () => (this.items = [...this.items, ...input.ids.filter((id) => !this.has(id)).map((id) => ({ id, files: input.files?.[id] ?? null, error: null }))]),
        () => mutate<TrashState>('POST', '/api/trash', input),
      )
    },
    async putBack(ids: string[]): Promise<TrashUndo> {
      const gone = new Set(ids)
      const r = await this.optimistic(
        () => (this.items = this.items.filter((i) => !gone.has(i.id))),
        () => mutate<TrashState & { undo: TrashUndo }>('POST', '/api/trash/restore', { ids }),
      )
      return r.undo
    },
    choose(ids: string[], files: TrashFiles) {
      return this.run(() => mutate<TrashState>('PUT', '/api/trash/files', { ids, files }))
    },
    setDefault(files: TrashFiles) {
      return this.run(() => mutate<TrashState>('PUT', '/api/trash/default-files', { files }))
    },
    /** 把 rev 对应的那份清单放进 Windows 回收站；后台任务，删完由通知刷新 */
    deleteAll(rev: string) {
      return mutate<{ task: { id: string } }>('POST', '/api/trash/delete', { rev })
    },
  },
})

import { ui } from '../composables/uiText'
import { defineStore } from 'pinia'
import { subscribeAppEvents, subscribeTrashEvents } from '../composables/appEvents'
import { mutate } from '../utils/albumsApi'
import type { TrashFiles, FileKind, FileCounts } from '../utils/trashFiles'

export type TrashItem = {
  id: string
  kinds: FileKind[]
  /** 这张记下的要删的文件 */
  files: TrashFiles
  /** 按记下的内容真正会删的文件，由服务端给出 */
  remove: FileKind[]
  uncertain?: boolean
  error: string | null // 上次没有删成的原因
}
export type TrashState = {
  items: TrashItem[]
  defaultFiles: TrashFiles
  rev: string
}
/** files 是要删的文件；撤销恢复时按编号给出原来记下的 */
export type TrashAdded = TrashState & { added: string[]; skipped: string[]; addedAt: Record<string, string> }
export type TrashInput = { ids: string[]; files: TrashFiles | Record<string, TrashFiles>; addedAt?: Record<string, string> }

let syncing = false
let reading: { seq: number; promise: Promise<TrashState> } | undefined
let seq = 0 // 只采用最后一次请求的结果

/** 垃圾桶内的文件类型与版本由 services/trash.ts 提供 */
const trashStore = defineStore('trash', {
  state: () => ({
    items: [] as TrashItem[],
    defaultFiles: 'both' as TrashFiles,
    rev: '',
    loaded: false,
    filesReady: false,
  }),
  getters: {
    byId: (s) => new Map(s.items.map((i) => [i.id, i])),
    count: (s) => s.items.length,
  },
  actions: {
    /** 第一次使用垃圾桶的页面订阅，后续页面共用 */
    startSync() {
      if (syncing) return
      syncing = true
      const reload = () => void this.load(true).catch(() => {}) // 读不到时保持原样，重连后会再读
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
    async run<T extends TrashState>(request: () => Promise<T>): Promise<T> {
      const mine = ++seq
      const s = await request()
      if (mine === seq) {
        this.items = s.items
        this.defaultFiles = s.defaultFiles
        this.rev = s.rev
        this.loaded = true
        this.filesReady = ['jpg', 'raw', 'both'].includes(s.defaultFiles)
      }
      return s
    },
    load(changed = false) {
      if (!changed && reading?.seq === seq) return reading.promise
      this.filesReady = false
      const promise: Promise<TrashState> = this.run(async () => {
        const res = await fetch('/api/trash')
        if (!res.ok) throw new Error(ui('读取失败（{0}）', res.status))
        return (await res.json()) as TrashState
      }).finally(() => { if (reading?.promise === promise) reading = undefined })
      reading = { seq, promise }
      return promise
    },
    /** 未读到服务端选项时，界面初值不能用于制定删除计划。 */
    async requireFiles(): Promise<TrashFiles> {
      if (!this.filesReady) await this.load()
      if (!this.filesReady) throw new Error(ui('读取失败'))
      return this.defaultFiles
    },
    /** 先改界面再请求，图标和下一张不用等；失败时重新读取，回到原样 */
    async optimistic<T extends TrashState>(change: () => void, request: () => Promise<T>): Promise<T> {
      change()
      try {
        return await this.run(request)
      } catch (e) {
        void this.load().catch(() => {})
        throw e
      }
    },
    /** added 是真正放进去的，skipped 是只有一种文件、没有放进去的 */
    add(input: TrashInput): Promise<TrashAdded> {
      const of = (id: string) => typeof input.files === 'string' ? input.files : input.files[id]
      return this.optimistic(
        () => (this.items = [...this.items, ...input.ids.filter((id) => !this.has(id)).map((id) => ({ id, kinds: [], files: of(id), remove: [], error: null }))]),
        () => mutate<TrashAdded>('POST', '/api/trash', input),
      )
    },
    /** 改已经在垃圾桶里的照片要删的文件。skipped 是只有一种文件、没有变的 */
    setFiles(ids: string[], files: TrashFiles) {
      return this.run(() => mutate<TrashState & { changed: string[]; skipped: string[] }>('PUT', '/api/trash/files', { ids, files }))
    },
    async putBack(ids: string[], expected?: { addedAt: string; files: TrashFiles }): Promise<TrashInput> {
      const gone = new Set(ids)
      const r = await this.optimistic(
        () => (this.items = this.items.filter((i) => !gone.has(i.id))),
        () => mutate<TrashState & { undo: TrashInput }>('POST', '/api/trash/restore', { ids, expected }),
      )
      return r.undo
    },
    setDefault(files: TrashFiles) {
      return this.optimistic(() => (this.defaultFiles = files), () => mutate<TrashState>('PUT', '/api/trash/default-files', { files }))
    },
    /** 把 rev 对应的那份清单放进 Windows 回收站，counts 是确认框里写的个数，对不上就不删；后台任务，删完由通知刷新 */
    deleteFiles(input: { rev: string; ids: string[]; counts: FileCounts }) {
      return mutate<{ task: { id: string } }>('POST', '/api/trash/delete', input)
    },
  },
})

export function useTrashStore() {
  const store = trashStore()
  if (typeof window !== 'undefined' && !syncing) store.startSync()
  return store
}

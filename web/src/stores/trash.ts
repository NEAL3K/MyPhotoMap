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
let saving: Promise<TrashState> | undefined
let firstFiles: {
  promise: Promise<void>
  resolve: () => void
  reject: (error: unknown) => void
  switches: ((files: TrashFiles) => void)[]
} | undefined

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
      // 保存期间发出的请求即使晚于保存返回，也可能仍带着旧选项。
      const acceptFiles = !saving
      try {
        const s = await request()
        if (mine === seq) {
          this.items = s.items
          this.rev = s.rev
          this.loaded = true
          if (acceptFiles) {
            if (!['jpg', 'raw', 'both'].includes(s.defaultFiles)) throw new Error(ui('读取失败'))
            this.defaultFiles = s.defaultFiles
            this.filesReady = true
            const waiting = firstFiles
            firstFiles = undefined
            // 先按顺序应用等待读取的快捷键，再放行同一轮的放入请求。
            if (waiting) {
              for (const apply of waiting.switches) apply(this.defaultFiles)
              waiting.resolve()
            }
          }
        }
        return s
      } catch (e) {
        if (mine === seq) {
          firstFiles?.reject(e)
          firstFiles = undefined
        }
        throw e
      }
    },
    load(changed = false) {
      if (!changed && reading?.seq === seq) return reading.promise
      const promise: Promise<TrashState> = this.run(async () => {
        const res = await fetch('/api/trash')
        if (!res.ok) throw new Error(ui('读取失败（{0}）', res.status))
        return (await res.json()) as TrashState
      }).finally(() => { if (reading?.promise === promise) reading = undefined })
      reading = { seq, promise }
      return promise
    },
    /** 第一次等的是选项就绪。通知替换读取请求后，由最新请求接手。 */
    async requireFiles(applySwitch?: (files: TrashFiles) => void): Promise<TrashFiles> {
      if (this.filesReady) {
        applySwitch?.(this.defaultFiles)
        return this.defaultFiles
      }
      if (!firstFiles) {
        let resolve!: () => void
        let reject!: (error: unknown) => void
        const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no })
        firstFiles = { promise, resolve, reject, switches: [] }
        void this.load().catch(() => {})
      }
      if (applySwitch) firstFiles.switches.push(applySwitch)
      await firstFiles.promise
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
    async setDefault(files: TrashFiles) {
      this.defaultFiles = files
      this.filesReady = true
      // 面板直接选定的值优先于更早、尚未执行的快捷键。
      firstFiles?.resolve()
      firstFiles = undefined
      const save = () => mutate<TrashState>('PUT', '/api/trash/default-files', { files })
      const job = saving ? saving.then(save, save) : save()
      saving = job
      try {
        return await this.run(() => job)
      } catch (e) {
        if (saving === job) {
          saving = undefined
          void this.load(true).catch(() => {})
        }
        throw e
      } finally {
        if (saving === job) saving = undefined
      }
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

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, ref } from 'vue'
import { noticeButton, useNotice } from '../../web/src/composables/useNotice'
import { awaitingReconnect } from '../../web/src/composables/appEvents'
import { addToAlbum, albumPhotoGuard, createAlbum } from '../../web/src/utils/albumsApi'
import { placeWriteSignal, viewerPlaceEditor } from '../../web/src/components/gallery/place/placeWrites'
import { fillPlaces, restoreFill, restoreName } from '../../web/src/utils/placesApi'
import { SCOPES, RATING_KEYS, getAction, ignoreViewerKey, useShortcuts } from '../../web/src/composables/shortcuts'
import { englishLabel } from '../../web/src/composables/uiText'
import { usePhotosStore, type Photo } from '../../web/src/stores/photos'
import { groupPhotosByDate } from '../../web/src/utils/groupPhotosByDate'
import { galleryReturn, galleryViewerOrder, restoreSearchView, resultPhotoId, switchedGalleryScope } from '../../web/src/utils/galleryViewer'
import { transientReadError } from '../../web/src/utils/photoSync'
import { queryPhotoIds } from '../../web/src/utils/suggestionsApi'

function photo(id: string, dateTaken?: string, seqIndex?: number) {
  return {
    id, dateTaken, tzOffset: '+00:00',
    ...(seqIndex && { seqGroupId: 'series', seqKind: 'burst', seqIndex }),
  } as Photo
}

describe('从找相似返回', () => {
  it('只在返回大图时截取旧画面，恢复完成就能操作，不等动画结束', async () => {
    const events: string[] = []
    const doc = {
      startViewTransition(update: () => Promise<void>) {
        events.push('capture')
        const updateCallbackDone = update()
        return { updateCallbackDone, ready: updateCallbackDone, finished: new Promise(() => {}) }
      },
      documentElement: { animate: () => events.push('fade') },
    } as unknown as Document
    const update = async () => { events.push('update') }
    await restoreSearchView(null, false, update, doc)
    await restoreSearchView('a', true, update, doc)
    await restoreSearchView('a', false, update, {} as Document)
    assert.deepEqual(events, ['update', 'update', 'update'])
    events.length = 0
    for (const id of ['b', 'a']) await restoreSearchView(id, false, update, doc)
    assert.deepEqual(events, ['capture', 'update', 'fade', 'capture', 'update', 'fade'])
  })

  it('浏览器跳过过渡或拒绝启动时，大图仍只恢复一次', async () => {
    let calls = 0
    const update = async () => { calls++ }
    const skipped = {
      startViewTransition(run: () => Promise<void>) {
        const updateCallbackDone = Promise.resolve().then(run)
        return { ready: Promise.reject(new Error('skipped')), finished: updateCallbackDone, updateCallbackDone }
      },
    } as unknown as Document
    await restoreSearchView('a', false, update, skipped)
    assert.equal(calls, 1)
    await restoreSearchView('a', false, update, {
      startViewTransition() { throw new Error('unavailable') },
    } as unknown as Document)
    assert.equal(calls, 2)
  })
})

describe('画廊大图的翻看范围', () => {
  it('只在大图已打开且切换了范围时提示底栏，恢复范围或重新打开不提示', () => {
    assert.ok(switchedGalleryScope(['all', true], ['results', true]))
    assert.ok(switchedGalleryScope(['results', true], ['all', true]))
    assert.ok(!switchedGalleryScope([undefined, true], ['results', true]))
    assert.ok(!switchedGalleryScope([undefined, false], ['results', true]))
    assert.ok(!switchedGalleryScope(['all', false], ['results', true]))
    assert.ok(!switchedGalleryScope(['all', true], ['results', false]))
    assert.ok(!switchedGalleryScope(['results', true], ['results', true]))
  })

  it('两侧箭头翻页，空白处与 H 同步切换两栏，双击照片缩放', () => {
    const rows = SCOPES.find(scope => scope.id === 'viewer')!.rows
    const mouse = new Map(rows.filter(row => row.type === 'mouse').map(row => [row.keys, row.label]))
    assert.equal(mouse.get('点击两侧箭头'), '上一张 / 下一张')
    assert.equal(mouse.get('点击空白处'), getAction('viewer.full').label)
    assert.match(mouse.get('双击图片')!, /100%/)
    for (const key of mouse.keys()) assert.notEqual(englishLabel(key), key)
  })

  it('范围快捷键的名称、适用条件和冲突提示都能在英文界面显示', () => {
    const action = getAction('viewer.scope')
    assert.equal(englishLabel(action.label), 'Switch between filtered results and the entire gallery')
    assert.equal(englishLabel(action.hint!), 'Only when opened from filtered gallery results')
    const keys = useShortcuts()
    const clash = keys.rebind('viewer.scope', keys.keyOf('viewer.portfolio'))
    assert.equal(clash.reason, 'conflict')
    assert.equal(englishLabel(clash.by!), 'Toggle edited status')
    assert.equal(keys.keyOf('viewer.scope'), 'g')
  })

  it('旧改键占用 G 时保留它，范围键改用空闲键，另一操作可重新绑定', (t) => {
    const keys = useShortcuts()
    t.after(() => keys.resetAll())
    assert.ok(keys.rebind('viewer.scope', 'x').ok)
    assert.ok(keys.rebind('viewer.info', 'g').ok)
    keys.reset('viewer.scope')
    assert.equal(keys.keyOf('viewer.info'), 'g')
    assert.equal(keys.keyOf('viewer.scope'), 'a')
    assert.equal(keys.matches({ key: 'G' } as KeyboardEvent, 'viewer.scope'), false)
    assert.ok(keys.rebind('viewer.scope', 'x').ok)
    assert.ok(keys.matches({ key: 'X' } as KeyboardEvent, 'viewer.scope'))
  })

  it('旧改键占用 J、W 时保留它，换要删的文件改用空闲键', (t) => {
    const keys = useShortcuts()
    t.after(() => keys.resetAll())
    assert.deepEqual([keys.keyOf('viewer.trashJpg'), keys.keyOf('viewer.trashRaw')], ['j', 'w'])
    for (const id of ['viewer.trashJpg', 'viewer.trashRaw'] as const) assert.ok(keys.rebind(id, id === 'viewer.trashJpg' ? ',' : '.').ok)
    assert.ok(keys.rebind('viewer.info', 'j').ok)
    assert.ok(keys.rebind('viewer.pick', 'w').ok)
    keys.reset('viewer.trashJpg')
    keys.reset('viewer.trashRaw')
    assert.deepEqual([keys.keyOf('viewer.info'), keys.keyOf('viewer.pick')], ['j', 'w'])
    const used = ['viewer.trashJpg', 'viewer.trashRaw', 'viewer.info', 'viewer.pick'].map((id) => keys.keyOf(id as 'viewer.info'))
    assert.equal(new Set(used).size, 4)
  })

  it('打星默认用数字键；旧改键占用数字时保留它', (t) => {
    const keys = useShortcuts()
    t.after(() => keys.resetAll())
    assert.deepEqual(RATING_KEYS.map(keys.keyOf), ['0', '1', '2', '3', '4', '5'])
    assert.ok(keys.rebind('viewer.star3', 'x').ok)
    assert.ok(keys.rebind('viewer.pick', '3').ok)
    keys.reset('viewer.star3')
    assert.equal(keys.keyOf('viewer.pick'), '3')
    assert.match(keys.keyOf('viewer.star3'), /^[a-z]$/)
  })

  it('旧改键占用 C 时保留它，查看重复与相似改用空闲键', (t) => {
    const keys = useShortcuts()
    t.after(() => keys.resetAll())
    assert.equal(keys.keyOf('viewer.compare'), 'c')
    assert.equal(keys.rebind('viewer.compare', '1').reason, 'conflict')
    assert.ok(keys.rebind('viewer.compare', 'x').ok)
    assert.ok(keys.rebind('viewer.info', 'c').ok)
    keys.reset('viewer.compare')
    assert.equal(keys.keyOf('viewer.info'), 'c')
    assert.equal(keys.matches({ key: 'c' } as KeyboardEvent, 'viewer.compare'), false)
  })

  it('所有入口共用 Esc 保护，输入、组合输入及上层已处理的按键不会落到大图，方向键可连按', () => {
    const ignore = (extra: object) => ignoreViewerKey({ key: 'Escape', ...extra } as KeyboardEvent)
    assert.equal(ignore({}), false)
    assert.equal(ignore({ repeat: true }), true)
    assert.equal(ignore({ isComposing: true }), true)
    assert.equal(ignore({ defaultPrevented: true }), true)
    assert.equal(ignore({ target: { tagName: 'INPUT' } }), true)
    assert.equal(ignore({ target: { isContentEditable: true } }), true)
    assert.equal(ignore({ key: 'ArrowRight', repeat: true }), false)
  })

  const photos = [
    photo('unknown'), photo('end', '2025-05-01T00:00:01', 3),
    photo('middle', '2025-04-30T23:59:59', 2), photo('later', '2025-05-01T00:10:00'),
    photo('cover', '2025-04-30T23:59:57', 1), photo('single', '2025-04-30T23:59:58'),
    { ...photo('pair', '2025-04-30T16:30:00'), fileKind: 'jpg+raw' as const },
  ]
  function order(items: Photo[], asc: boolean) {
    return galleryViewerOrder(groupPhotosByDate(items, asc), asc).map((p) => p.id)
  }

  it('逐张保留原有画廊次序，跨日连拍只在封面处展开，JPG + RAW 只占一张', () => {
    const desc = ['later', 'single', 'end', 'middle', 'cover', 'pair', 'unknown']
    assert.deepEqual(order(photos, false), desc)
    assert.deepEqual(order(photos, true), ['later', 'pair', 'cover', 'middle', 'end', 'single', 'unknown'])
    assert.deepEqual(order(photos, false), desc)
  })

  it('部分成员命中时按结果自身重新分组', () => {
    const subset = photos.filter((p) => ['end', 'middle', 'single'].includes(p.id))
    assert.deepEqual(order(subset, true), ['single', 'middle', 'end'])
    assert.deepEqual(order(subset.slice(0, 1), false), ['end'])
  })
})

describe('提示里的撤销快捷键', () => {
  const key = () => Object.assign(new Event('keydown', { cancelable: true }), { key: 'z', ctrlKey: true }) as KeyboardEvent

  it('按一次只执行一次，撤销结束前再按或点击都不重复提交', async t => {
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelector: () => null } })
    const scope = effectScope()
    t.after(() => { scope.stop(); Reflect.deleteProperty(globalThis, 'document') })
    const { notice, notify } = scope.run(() => useNotice())!
    let finish!: () => void
    const undo = t.mock.fn(() => new Promise<void>(resolve => { finish = resolve }))
    notify('已保存', false, { label: '撤销', run: undo })
    const button = noticeButton({ action: notice.value!.action! })
    const e = key()
    button.onKey(e)
    assert.ok(e.defaultPrevented)
    await Promise.resolve()
    button.onKey(key())
    void button.run()
    assert.equal(undo.mock.callCount(), 1)
    finish()
  })

  it('大图或整页对照打开时，底下的提示不接管撤销键；重做也不接管', t => {
    let layer = ''
    const querySelector = (selector: string) => layer && selector.includes(layer)
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { querySelector } })
    t.after(() => { Reflect.deleteProperty(globalThis, 'document') })
    const run = t.mock.fn()
    for (const [open, label] of [['[role=dialog]', '撤销'], ['.cv.tool-page', '撤销'], ['', '重做']]) {
      layer = open
      const e = key()
      noticeButton({ action: { label, run } }).onKey(e)
      assert.equal(e.defaultPrevented, false)
    }
    assert.equal(run.mock.callCount(), 0)
  })
})

describe('大图地点写入与撤销', () => {
  it('同库重试保留地点编辑，拒绝旧撤销，失去照片或换库才关闭', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const scope = effectScope()
    t.after(() => scope.stop())
    let reply: Response
    t.mock.method(globalThis, 'fetch', async () => reply)
    const filterFailed = ref(false)
    const { open, signal } = scope.run(() => viewerPlaceEditor(
      () => store.writesInvalid || filterFailed.value,
      () => store.items.find(p => p.id === 'a')?.id,
      () => store.refreshing || store.writesInvalid || filterFailed.value,
    ))!

    for (const reason of ['删除', '权限', '换库']) {
      reply = Response.json([photo('a')])
      await store.fetchAll()
      open.value = true
      const saved = signal()
      reply = new Response('busy', { status: 503 })
      await store.fetchAll()
      assert.ok(open.value && saved.aborted && signal().aborted)
      filterFailed.value = true
      reply = Response.json([photo('a')])
      await store.fetchAll()
      assert.ok(open.value && signal().aborted)
      filterFailed.value = false
      assert.ok(open.value && !signal().aborted && saved.aborted)

      if (reason === '换库') store.invalidateLibrary()
      reply = reason === '权限' ? new Response(null, { status: 403 })
        : Response.json([photo(reason === '删除' ? 'b' : 'a')])
      await store.fetchAll()
      assert.equal(open.value, false, reason)
    }
  })

  it('重读仅暂停新写入，切图、退出、筛选失败和断线重验作废旧回执', async t => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const scope = effectScope()
    t.after(() => scope.stop())
    const photoId = ref<string | undefined>('a')
    const filterFailed = ref(false)
    const editor = scope.run(() => viewerPlaceEditor(
      () => store.writesInvalid || filterFailed.value, () => photoId.value, () => store.refreshing,
    ))!
    const saved = editor.start()
    store.refreshing = true
    await assert.rejects(restoreFill([], editor.start()), { name: 'AbortError' })
    store.refreshing = false
    assert.equal(editor.start(), saved)
    assert.equal(saved.aborted, false)
    for (const id of ['b', undefined, 'a']) {
      const previous = editor.start()
      photoId.value = id
      assert.ok(previous.aborted)
    }
    const previous = editor.start()
    filterFailed.value = true
    filterFailed.value = false
    assert.ok(previous.aborted)
    const current = editor.start()
    t.mock.method(globalThis, 'fetch', async () => Response.json([photo('a')]))
    const verifying = store.load(true)
    assert.ok(current.aborted && editor.start().aborted)
    await verifying
    assert.ok(current.aborted && !editor.start().aborted)
  })

  it('隐藏撤销时暂停倒计时，恢复后只剩原来的时间，过期或被替换的按钮不能执行', t => {
    const scope = effectScope()
    t.after(() => scope.stop())
    t.mock.timers.enable({ apis: ['setTimeout'] })
    let now = 0
    t.mock.method(performance, 'now', () => now)
    const blocked = ref(false)
    const { notice, notify } = scope.run(() => useNotice(100, 10000, () => blocked.value))!
    let clicks = 0
    const show = () => {
      notify('已保存', false, { label: '撤销', run: () => { clicks++ } })
      return notice.value!.action!.run
    }
    const first = show()
    now = 8000
    t.mock.timers.tick(8000)
    blocked.value = true
    t.mock.timers.tick(20000)
    first()
    assert.equal(clicks, 0)
    blocked.value = false
    t.mock.timers.tick(1999)
    assert.ok(notice.value)
    t.mock.timers.tick(1)
    assert.equal(notice.value, null)
    first()
    blocked.value = true
    const old = show()
    t.mock.timers.tick(20000)
    blocked.value = false
    const latest = show()
    old()
    latest()
    assert.equal(clicks, 1)
  })

  it('只读时不发写请求，重试成功也不能重新使用旧撤销；独立地点窗口不受影响', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const scope = effectScope()
    t.after(() => scope.stop())
    const blocked = ref(false)
    const signal = scope.run(() => placeWriteSignal(() => blocked.value))!
    const saved = signal()
    const requests: string[] = []
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      requests.push(url)
      return Response.json({ rev: String(requests.length), updated: [] })
    })
    blocked.value = true
    await assert.rejects(restoreName({}, saved), { name: 'AbortError' })
    await assert.rejects(restoreFill([], signal()), { name: 'AbortError' })
    await assert.rejects(fillPlaces([{ photoIds: ['a'], place: null }], signal()), { name: 'AbortError' })
    await assert.rejects(store.setPlace('a', 'photo', null, ['a'], signal()), { name: 'AbortError' })
    assert.deepEqual(requests, [])
    await restoreName({})
    blocked.value = false
    await assert.rejects(restoreName({}, saved), { name: 'AbortError' })
    await restoreFill([], signal())
    assert.deepEqual(requests, ['/api/places/rename/restore', '/api/places/fill/restore'])
  })

  it('进入只读前已发出的保存、填位置和撤销，迟到后不写回照片', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    store.items = [{ ...photo('a'), locationName: '原名' }]
    const scope = effectScope()
    t.after(() => scope.stop())
    const blocked = ref(false)
    const signal = scope.run(() => placeWriteSignal(() => blocked.value))!
    t.mock.method(globalThis, 'fetch', async (url: string) => Response.json({
      rev: url, updated: [{ id: 'a', locationName: '迟到的地点' }],
    }))
    const pending = [
      store.setPlace('a', 'photo', '新名', ['a'], signal()),
      fillPlaces([{ photoIds: ['a'], place: null }], signal()),
      restoreFill([], signal()), restoreName({}, signal()),
    ]
    blocked.value = true
    blocked.value = false
    for (const request of pending) await assert.rejects(request, { name: 'AbortError' })
    assert.equal(store.items[0].locationName, '原名')
    assert.equal(store.version, 0)
  })
})

describe('新建相册后加入照片', () => {
  it('普通刷新继续加入，换库、断线、重新获取令牌或分批时作废旧编号', async t => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const sent: string[][] = []
    let mode = ''
    t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
      if (url === '/api/session') return Response.json({ token: 'test' })
      if (url === '/api/albums') return Response.json({ id: 1, name: '相册' })
      sent.push(JSON.parse(String(opts.body)).ids)
      if (mode === '分批' || mode === '重取令牌') store.invalidateLibrary()
      return mode === '重取令牌' ? new Response(null, { status: 401 }) : Response.json({ changed: 1 })
    })
    for (mode of ['刷新', '换库', '断线', '重取令牌', '分批']) {
      store.loadFailed = false
      const guard = albumPhotoGuard(store)
      const creating = createAlbum('相册', guard.check)
      const album = await creating
      sent.length = 0
      if (mode === '换库') store.invalidateLibrary()
      if (mode === '断线') awaitingReconnect.value = true
      awaitingReconnect.value = false
      store.loadFailed = false
      store.refreshing = true
      const joining = addToAlbum(album.id, mode === '分批' ? Array(5001).fill('a') : ['a'], guard.check)
      if (mode === '刷新') assert.equal(await joining, 1)
      else await assert.rejects(joining, /无法确认照片仍在当前图库/)
      assert.equal(sent.length, ['换库', '断线'].includes(mode) ? 0 : 1)
      guard.stop()
      store.refreshing = false
    }
  })
})

describe('画廊筛选与整库刷新', () => {
  it('筛选接口保留响应状态，只有临时读取失败才能继续浏览同条件结果', async (t) => {
    let status = 500
    t.mock.method(globalThis, 'fetch', async () => new Response('error', { status }))
    for (status of [500, 503, 429, 408, 401, 403, 400, 404]) {
      await assert.rejects(queryPhotoIds({ edited: true }), (err: any) => {
        assert.equal(err.status, status)
        assert.equal(transientReadError(err), [500, 503, 429, 408].includes(status))
        return true
      })
    }
  })

  it('图库换过以后，旧的标记回执不能写到同编号的新照片', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    store.items = [photo('a')]
    t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'a', portfolioPick: 1, isFinal: 1 }))
    const response = store.setPortfolioPick('a', 'add')
    store.invalidateLibrary()
    store.items = [{ ...photo('a'), isFinal: 0 }]
    await response
    assert.equal(store.items[0].isFinal, 0)
  })

  it('同库 503 保留卡片，迟到的旧成功不能解除失败状态，重试成功后才更新', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    store.items = [photo('seen')]
    const cards = store.items
    const replies: ((r: Response) => void)[] = []
    t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => replies.push(resolve)))
    const older = store.fetchAll()
    const latest = store.fetchAll()
    replies[1](new Response('busy', { status: 503 }))
    await latest
    replies[0](Response.json([photo('stale')]))
    await older
    assert.equal(store.items, cards)
    assert.ok(store.loadFailed)
    assert.equal(store.refreshing, false)
    const retry = store.fetchAll()
    assert.ok(store.loadFailed && store.refreshing)
    replies[2](Response.json([photo('current')]))
    await retry
    assert.deepEqual(store.items.map((p) => p.id), ['current'])
    assert.equal(store.loadFailed, false)
  })

  it('换库后旧成功不能覆盖新失败，权限被撤回、断线重验失败和明确清库都不保留旧画面', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    let resolve!: (r: Response) => void
    t.mock.method(globalThis, 'fetch', () => new Promise<Response>((next) => { resolve = next }))
    store.items = [photo('old')]
    const older = store.fetchAll()
    const late = resolve
    store.invalidateLibrary()
    const fresh = store.fetchAll()
    resolve(new Response('busy', { status: 503 }))
    await fresh
    late(Response.json([photo('old')]))
    await older
    assert.deepEqual(store.items, [])
    assert.ok(store.loadFailed)
    for (const status of [401, 403, 503, 200]) {
      store.items = [photo('seen')]
      const before = store.libraryRevision
      const request = store.fetchAll(status === 503)
      resolve(status === 200 ? Response.json([]) : new Response('error', { status }))
      await request
      assert.deepEqual(store.items, [])
      assert.ok(store.libraryRevision > before)
      assert.equal(store.loadFailed, status !== 200)
    }
  })

  it('最新请求失败后，旧请求迟到、标记变化或刚开始重试都不能让画廊重新使用旧库', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const replies: ((r: Response) => void)[] = []
    t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => replies.push(resolve)))
    const older = store.load()
    const latest = store.load()
    replies[1](new Response('failed', { status: 503 }))
    await assert.rejects(latest)
    replies[0](Response.json([photo('old')]))
    await older
    store.applyMarks([{ id: 'old', isFinal: 1, portfolioPick: 1 }])
    assert.equal(store.loadFailed, true)
    const retry = store.load()
    assert.equal(store.loadFailed, true)
    replies[2](Response.json([photo('fresh')]))
    await retry
    assert.equal(store.loadFailed, false)
    assert.deepEqual(store.items.map((p) => p.id), ['fresh'])
  })

  it('旧请求迟到的错误不影响新库，成功读到空库也不是失败', async (t) => {
    setActivePinia(createPinia())
    const store = usePhotosStore()
    const replies: ((r: Response) => void)[] = []
    t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => replies.push(resolve)))
    const older = store.load()
    const latest = store.load()
    replies[1](Response.json([]))
    await latest
    replies[0](new Response('failed', { status: 503 }))
    await assert.rejects(older)
    assert.equal(store.loadFailed, false)
    assert.deepEqual(store.items, [])
  })
})

describe('退出大图等待最新筛选', () => {
  it('旧请求先结束或后结束都由新请求定位一次，手动滚走、换图、失败后不补跳', async () => {
    const pending = galleryReturn()
    const seen: string[] = []
    const locate = async (id: string) => { seen.push(id) }
    for (const late of [false, true]) {
      pending.remember('13')
      let first!: (ok: boolean) => void
      let second!: (ok: boolean) => void
      const a = pending.settle(new Promise((r) => { first = r }), locate)
      const b = pending.settle(new Promise((r) => { second = r }), locate)
      if (late) { second(true); await b; first(true) }
      else { first(false); await a; second(true) }
      await Promise.all([a, b])
      await pending.settle(Promise.resolve(true), locate)
    }
    pending.remember('cancelled')
    const old = pending.settle(Promise.resolve(true), locate)
    pending.cancel()
    await old
    pending.remember('failed')
    await pending.settle(Promise.resolve(false), locate)
    await pending.settle(Promise.resolve(true), locate)
    assert.deepEqual(seen, ['13', '13'])
  })
})

describe('切回筛选结果按照片身份定位', () => {
  const list = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id }))
  const back = (matches: string, current: string, visited = '', gallery = list) =>
    resultPhotoId(gallery, new Map([...matches].map((id) => [id, true])), current, 'c', new Set(visited))

  it('优先原图，再回出发照片，其次找最近看过且仍命中的一张', () => {
    assert.equal(back('ac', 'a'), 'a')
    assert.equal(back('c', 'e'), 'c')
    assert.equal(back('acd', 'e', 'da'), 'c')
    assert.equal(back('abd', 'e', 'dacf'), 'a')
  })

  it('出发照片不再符合时按画廊次序就近返回，等距向后；出发照片移走后从当前张找', () => {
    assert.equal(back('bd', 'a'), 'd')
    assert.equal(back('be', 'f'), 'b')
    assert.equal(back('ad', 'e', '', list.filter((p) => p.id !== 'c')), 'd')
  })

  it('无结果、清库或换库后当前照片失效，不跳到同一下标的其他照片', () => {
    assert.equal(back('', 'd'), null)
    assert.equal(back('', 'd', '', []), null)
    assert.equal(back('abc', 'd', 'c', list.slice(0, 3)), null)
  })
})

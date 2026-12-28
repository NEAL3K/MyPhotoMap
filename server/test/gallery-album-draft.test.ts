import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createRenderer, h } from 'vue'
import { createMemoryHistory, createRouter, onBeforeRouteUpdate, RouterView } from 'vue-router'
import { useAlbumDraftGuard } from '../../web/src/components/album/albumDraftGuard'
import { cleanFilter } from '../../web/src/utils/filterSummary'
import { encodeFilterQuery } from '../../web/src/utils/galleryFilterUrl'

const initial = { placeGroupIds: [1, 2], placeGroupScopes: { 1: ['a'] } }
const valid = encodeFilterQuery(initial)
const broken = { ...valid, pgs: '{' }

function openDraft() {
  const draft = { name: '', description: '', filter: cleanFilter(initial), busy: false }
  const guard = useAlbumDraftGuard(initial, () => draft)
  return { draft, ...guard }
}

test('画廊带入的范围未改、输入后还原、恢复相同范围均不确认，保存中不关闭', () => {
  const { draft, beforeUpdate, confirmOpen } = openDraft()
  assert.equal(beforeUpdate(broken), true)
  draft.name = '试收纳'
  draft.description = '说明'
  draft.filter = {}
  draft.name = draft.description = ''
  draft.filter = { ...initial, placeGroupIds: [2, 1] }
  assert.equal(beforeUpdate(broken), true)
  draft.busy = true
  assert.equal(beforeUpdate(broken), false)
  assert.equal(confirmOpen.value, false)
})

test('名称、说明、清空范围或只改组内成员都需确认，正常网址之间切换维持原行为', async () => {
  for (const change of [{ name: '名称' }, { description: '说明' }, { filter: {} }, { filter: { placeGroupIds: [1, 2] } }]) {
    const { draft, beforeUpdate, confirmOpen, decide } = openDraft()
    Object.assign(draft, change)
    for (const query of [valid, { ...valid, other: '1' }, { pg: '2' }, {}]) {
      assert.equal(beforeUpdate(query), true)
      assert.equal(confirmOpen.value, false)
    }
    const pending = beforeUpdate(broken)
    assert.equal(confirmOpen.value, true)
    decide(false)
    assert.equal(await pending, false)
    assert.equal(confirmOpen.value, false)
    const again = beforeUpdate(broken)
    assert.equal(confirmOpen.value, true)
    decide(true)
    assert.equal(await again, true)
  }
})

test('后退到损坏的焦距链接前也能选择继续编辑，保留相册名和地点组名单', async () => {
  const { draft, beforeUpdate, confirmOpen, decide } = openDraft()
  draft.name = '保留'
  assert.equal(beforeUpdate({ ...valid, frange: ['200..250', '600..'] }), true)
  const pending = beforeUpdate({ frange: '200..x' })
  assert.equal(confirmOpen.value, true)
  decide(false)
  assert.equal(await pending, false)
  assert.equal(draft.name, '保留')
  assert.deepEqual(draft.filter, initial)
})

test('浏览器后退至损坏网址：继续编辑保留来源与草稿，放弃才进入；主动取消后不再拦截', async () => {
  const history = createMemoryHistory()
  const router = createRouter({ history, routes: [{ path: '/gallery', component: {} }] })
  await router.push({ path: '/gallery', query: broken })
  const damagedUrl = router.currentRoute.value.fullPath
  await router.push({ path: '/gallery', query: valid })
  const source = router.currentRoute.value.fullPath
  const { draft, beforeUpdate, confirmOpen, decide } = openDraft()
  draft.name = '保留'
  draft.description = '仍可编辑'
  const unregister = router.beforeEach(to => beforeUpdate(to.query))
  router.back()
  await setImmediate()
  assert.equal(confirmOpen.value, true)
  assert.equal(router.currentRoute.value.fullPath, source)
  decide(false)
  await setImmediate()
  assert.equal(history.location, source)
  assert.equal(draft.name, '保留')
  assert.equal(draft.description, '仍可编辑')
  assert.deepEqual(draft.filter, initial)
  router.back()
  await setImmediate()
  assert.equal(confirmOpen.value, true)
  decide(true)
  await setImmediate()
  assert.equal(history.location, damagedUrl)
  assert.equal(router.currentRoute.value.fullPath, damagedUrl)
  assert.equal(confirmOpen.value, false)
  router.forward()
  await setImmediate()
  assert.equal(history.location, source)
  unregister()
  router.back()
  await setImmediate()
  assert.equal(router.currentRoute.value.fullPath, damagedUrl)
  assert.equal(confirmOpen.value, false)
  history.destroy()
})

test('等待期间再导航只保留最新确认，已回到合法来源时不留下确认', async () => {
  const { draft, beforeUpdate, confirmOpen, decide } = openDraft()
  draft.name = '保留'
  const first = beforeUpdate(broken)
  const second = beforeUpdate({ ...broken, pgs: '' })
  assert.equal(await first, true) // 由路由取消被取代的旧导航
  assert.equal(confirmOpen.value, true)
  decide(false)
  assert.equal(await second, false)
  const third = beforeUpdate(broken)
  assert.equal(beforeUpdate(valid), true)
  assert.equal(await third, true)
  assert.equal(confirmOpen.value, false)
})

// 挂在真实 RouterView 下，分别核对已经移动的历史、路由接受的网址和建册草稿。
for (const { moves, middle = '/gallery' } of [
  { moves: [-1, -1, -1] }, { moves: [-2, -1] }, { moves: [-3, 1] }, { moves: [-2, -1, 1] },
  { moves: [-1, -1], middle: '/gallery?pg=2&pgs=[]' },
]) {
  test(`确认未决时连续移动 ${moves}，继续编辑回到建册来源，放弃才进入最后一个损坏地址`, async () => {
    const history = createMemoryHistory()
    const draft = { name: '保留', description: '说明', filter: { edited: false }, busy: false }
    let guard!: ReturnType<typeof useAlbumDraftGuard>
    const page = {
      setup() {
        guard = useAlbumDraftGuard(draft.filter, () => draft, router)
        onBeforeRouteUpdate(to => guard.beforeUpdate(to.query))
        return () => null
      },
    }
    const router = createRouter({ history, routes: [{ path: '/gallery', component: page }] })
    const urls = ['/gallery?pg=2&pgs=%7B', '/gallery?pg=2&pgs=%7B#x', middle, '/gallery?edited=0']
    for (const url of urls) await router.push(url)
    const { createApp } = createRenderer<object, object>({
      createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
      insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
      parentNode: () => null, nextSibling: () => null,
    })
    const app = createApp({ render: () => h(RouterView) }).use(router)
    app.mount({})
    const travel = async () => {
      for (const step of moves) {
        router.go(step)
        if (history.location.includes('pgs=')) assert.equal(guard.blocked.value, true)
        await setImmediate()
      }
      assert.equal(guard.confirmOpen.value, true)
    }
    await travel()
    guard.decide(false)
    guard.decide(false)
    guard.decide(true) // 恢复未完成时，重复操作不能再次导航或放弃草稿
    await setImmediate()
    assert.equal(history.location, urls[3])
    assert.equal(router.currentRoute.value.fullPath, urls[3])
    assert.equal(guard.confirmOpen.value, false)
    assert.equal(guard.blocked.value, false)
    assert.deepEqual(draft, { name: '保留', description: '说明', filter: { edited: false }, busy: false })
    await travel()
    guard.decide(true)
    assert.equal(guard.blocked.value, true)
    await setImmediate()
    assert.equal(history.location, urls[3 + moves.reduce((a, b) => a + b)])
    assert.equal(router.currentRoute.value.fullPath, history.location)
    assert.equal(guard.blocked.value, true)
    assert.equal(guard.confirmOpen.value, false)
    app.unmount()
    history.destroy()
  })
}

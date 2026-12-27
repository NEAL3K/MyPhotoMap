import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createMemoryHistory, createRouter } from 'vue-router'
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

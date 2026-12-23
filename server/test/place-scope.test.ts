import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultScopeState, PLACE_SCOPE_OPTIONS, saveBlockedReason } from '../../web/src/components/gallery/placeScope'

const current = { id: 'p1', groupId: 1, placeOverride: null }

test('从查看器打开：默认「选择照片」，只勾当前这张', () => {
  assert.deepEqual(defaultScopeState(current, 1), { scope: 'photos', picked: ['p1'] })
  assert.deepEqual(defaultScopeState({ ...current, placeOverride: '单张名' }, 1), { scope: 'photos', picked: ['p1'] })
})

test('从菜单打开：默认「选择照片」，一张都不勾', () => {
  assert.deepEqual(defaultScopeState(null, 1), { scope: 'photos', picked: [] })
})

test('换到别的地点组没有当前照片；换回来重新只勾当前这张', () => {
  assert.deepEqual(defaultScopeState(current, 2), { scope: 'photos', picked: [] })
  assert.deepEqual(defaultScopeState(current, 1), { scope: 'photos', picked: ['p1'] })
})

test('每次取默认值都是新的勾选列表，上一次的改动不会带过来', () => {
  const first = defaultScopeState(current, 1)
  first.picked.push('p2')
  first.scope = 'group'
  assert.deepEqual(defaultScopeState(current, 1), { scope: 'photos', picked: ['p1'] })
})

test('「选择照片」在左，「整组」在右', () => {
  assert.deepEqual(PLACE_SCOPE_OPTIONS.map((o) => o.value), ['photos', 'group'])
})

test('没勾照片时给出不能保存的原因；整组不受勾选影响', () => {
  assert.equal(saveBlockedReason('photos', []), '先勾选照片')
  assert.equal(saveBlockedReason('photos', ['p1']), '')
  assert.equal(saveBlockedReason('group', []), '')
})

test('整组都显示常用地点的名字时，不能改整组地名；单独改照片不受影响', () => {
  assert.match(saveBlockedReason('group', [], '家'), /常用地点「家」/)
  assert.equal(saveBlockedReason('photos', ['p1'], '家'), '')
  assert.equal(saveBlockedReason('group', [], null), '')
})

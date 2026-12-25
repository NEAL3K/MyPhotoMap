import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultPicked, findSegment, photoAfterSave, planRestore, planSave, visibleSegments } from '../../web/src/components/gallery/placeScope'

const p = (id: string, locationName: string | null, own = false) => ({ id, locationName, placeOverride: own ? locationName : null })
const ids = (...x: string[]) => new Set(x)

test('从查看器打开只勾那一张；从菜单打开、换到别的组时全部勾上', () => {
  const photos = [{ id: 'a' }, { id: 'b' }]
  assert.deepEqual(defaultPicked(photos, 'b'), ids('b'))
  assert.deepEqual(defaultPicked(photos, null), ids('a', 'b'))
  assert.deepEqual(defaultPicked(photos, 'z'), ids('a', 'b'))
})

test('手动命名筛选只改所选照片，浏览不会把显示名写给别的照片', () => {
  const photos = [p('a', '湖心', true), p('b', '别名'), p('c', '湖边')]
  assert.deepEqual(planSave(photos, ids('a', 'b'), null, null, true), { blocked: '先选择地点' })
  assert.deepEqual(planSave(photos, ids('a', 'b'), '新名', null, true), { scope: 'photos', ids: ['a', 'b'] })
  assert.deepEqual(planSave(photos.slice(0, 2), ids('a', 'b'), '新名', null, true), { scope: 'photos', ids: ['a', 'b'] })
})

test('全部勾选改整组，只勾一部分只改勾选的', () => {
  const photos = [p('a', '湖边'), p('b', '湖边')]
  assert.deepEqual(planSave(photos, ids('a', 'b'), '湖心', null), { scope: 'group' })
  assert.deepEqual(planSave(photos, ids('b'), '湖心', null), { scope: 'photos', ids: ['b'] })
})

test('不能保存的原因：没勾照片、没选地点、地名没有变化', () => {
  const photos = [p('a', '湖边'), p('b', '湖边')]
  assert.deepEqual(planSave(photos, ids(), '湖心', null), { blocked: '先勾选照片' })
  assert.deepEqual(planSave(photos, ids('a'), null, null), { blocked: '先选择地点' })
  assert.deepEqual(planSave(photos, ids('a', 'b'), '湖边', null), { blocked: '地名没有变化' })
})

test('组里有单独命名的照片：全部勾选时不改它们，单独勾它才改', () => {
  const photos = [p('a', '台阶', true), p('b', '湖边')]
  assert.deepEqual(planSave(photos, ids('a', 'b'), '湖心', null), { scope: 'group' })
  assert.deepEqual(planSave(photos, ids('a', 'b'), '湖边', null), { blocked: '地名没有变化' })
  assert.deepEqual(planSave(photos, ids('a'), '湖心', null), { scope: 'photos', ids: ['a'] })
})

test('照片都单独命名过：名字一样时一起改，不一样时要分别勾选', () => {
  assert.deepEqual(planSave([p('a', '台阶', true)], ids('a'), '湖心', null), { scope: 'photos', ids: ['a'] })
  assert.deepEqual(planSave([p('a', '台阶', true), p('b', '台阶', true)], ids('a', 'b'), '湖心', null), { scope: 'photos', ids: ['a', 'b'] })
  assert.ok('blocked' in planSave([p('a', '台阶', true), p('b', '小店', true)], ids('a', 'b'), '湖心', null))
})

test('整组显示常用地点的名字：写到照片上，单独命名的仍然不动', () => {
  assert.deepEqual(planSave([p('a', '家'), p('b', '家'), p('c', '楼下', true)], ids('a', 'b', 'c'), '新家', '家'), { scope: 'photos', ids: ['a', 'b'] })
})

test('恢复自动地名：没有手动改过的就没有这一项', () => {
  const mixed = [p('a', '台阶', true), p('b', '湖心')]
  assert.deepEqual(planRestore(mixed, ids('a', 'b'), '湖心'), { scope: 'group' })
  assert.equal(planRestore(mixed, ids('a', 'b'), null), null, '不一次清掉单独写的名字')
  assert.deepEqual(planRestore(mixed, ids('a'), null), { scope: 'photos', ids: ['a'] })
  assert.equal(planRestore(mixed, ids('b'), '湖心'), null)
  assert.deepEqual(planRestore([p('a', '台阶', true)], ids('a'), null), { scope: 'photos', ids: ['a'] })
  assert.equal(planRestore([], ids(), null), null)
})

const seg = (suggested: boolean, ...photoIds: string[]) => ({ photos: photoIds.map((id) => ({ id })), suggestions: suggested ? [1] : [] })
const list = [seg(true, 'a', 'b'), seg(false, 'c'), seg(true, 'd')]

test('只看有推荐的：指定照片所在的组始终列出来', () => {
  assert.deepEqual(visibleSegments(list, true, null), [list[0], list[2]])
  assert.deepEqual(visibleSegments(list, true, 'c'), list)
  assert.deepEqual(visibleSegments(list, false, null), list)
  assert.equal(findSegment(list, 'b'), list[0])
  assert.equal(findSegment(list, null), null)
})

test('保存后：没勾的还在就留在这一组，否则去下一组，最后一组去上一组', () => {
  assert.equal(photoAfterSave(list, list[0], ids('a')), 'b')
  assert.equal(photoAfterSave(list, list[0], ids('a', 'b')), 'c')
  assert.equal(photoAfterSave(list, list[2], ids('d')), 'c')
  assert.equal(photoAfterSave([list[0]], list[0], ids('a', 'b')), null)
})

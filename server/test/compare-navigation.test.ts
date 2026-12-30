import assert from 'node:assert/strict'
import test from 'node:test'
import { compareFromLink, useCompareNavigation } from '../../web/src/components/compare/compareNavigation'
import { compareTarget, openCompare, openCompareTask, rememberCompareTask } from '../../web/src/composables/settingsControl'
import { compareDetails } from '../../web/src/utils/compareApi'
import { selectPhoto, replaceSide } from '../../web/src/components/compare/compareSelection'
import type { Photo } from '../../web/src/stores/photos'

test('旧链接保留查找方式和当前照片，不能主动开始查找', () => {
  assert.deepEqual(compareFromLink({}), { mode: 'browse' })
  assert.deepEqual(compareFromLink({ view: 'single' }), { mode: 'single' })
  assert.deepEqual(compareFromLink({ photo: 'a' }), { mode: 'single', photo: 'a' })
  assert.deepEqual(compareFromLink({ view: 'ignored', photo: 'a' }), { mode: 'ignored' })
  assert.deepEqual(compareFromLink({ photo: ['a', 'b'] }), { mode: 'browse' })
})

test('从选图到连续查找和已忽略，逐层还原位置与焦点，最后才关闭', () => {
  let closed = 0
  let top = 0
  const nav = useCompareNavigation({ mode: 'browse' }, () => ({ top: ++top, focus: String(top) }), () => closed++)
  nav.switchMode('single')
  nav.enter({ mode: 'single', photo: 'a', search: true })
  nav.enter({ mode: 'single', photo: 'b', search: true })
  nav.enter({ mode: 'ignored' })
  nav.back()
  assert.deepEqual(nav.visit.value, { target: { mode: 'single', photo: 'b' }, restore: { top: 3, focus: '3' } })
  nav.back()
  assert.deepEqual(nav.visit.value, { target: { mode: 'single', photo: 'a' }, restore: { top: 2, focus: '2' } })
  nav.chooseAnother()
  assert.equal(nav.visit.value.target.mode, 'single')
  assert.equal(nav.visit.value.restore?.top, 1)
  assert.equal(closed, 0)
  nav.back()
  assert.equal(closed, 1)
})

test('大图主动查找，任务入口只接回对应的单张，其他任务不沿用旧照片', () => {
  openCompare({ mode: 'single', photo: 'a', search: true })
  assert.equal(compareTarget.value?.mode, 'single')
  rememberCompareTask('one', 'a')
  openCompareTask('one')
  assert.deepEqual(compareTarget.value, { mode: 'single', photo: 'a' })
  openCompareTask('other')
  assert.deepEqual(compareTarget.value, { mode: 'browse' })
  rememberCompareTask('two', null)
  openCompareTask('two')
  assert.deepEqual(compareTarget.value, { mode: 'browse' })
})

test('对照缩略图和双图共用大小标注，配套文件只标 JPG 的大小', () => {
  const photo = { width: 640, height: 480, fileSize: 1024 } as Photo
  assert.equal(compareDetails(photo).replace(/\s/g, ' '), '640 × 480 · 1.0 KB')
  assert.equal(compareDetails({ ...photo, fileKind: 'jpg+raw' }).replace(/\s/g, ' '), '640 × 480 · JPG 1.0 KB')
  assert.equal(compareDetails({ ...photo, fileKind: 'jpg+raw', fileSize: undefined }), '640 × 480')
})

test('选第二和第三张，自主替换左右，第三次点击和其它组不替换已选项', () => {
  const select = (picks: string[], id: string) => selectPhoto(picks, id, ['a', 'b', 'c'], () => false)
  const picks = select(select([], 'b'), 'c')
  assert.deepEqual(picks, ['b', 'c'])
  assert.deepEqual(select(picks, 'a'), picks)
  assert.deepEqual(select(['b'], 'outside'), ['b'])
  assert.deepEqual(selectPhoto(['b'], 'c', ['a', 'b', 'c'], () => true), ['b'])
  assert.deepEqual(replaceSide(['b', 'c'], 0, 'a'), ['a', 'c'])
  assert.deepEqual(replaceSide(['b', 'c'], 1, 'a'), ['b', 'a'])
})

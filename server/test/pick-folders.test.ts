import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Photo } from '../../web/src/stores/photos'
import { filterPickTree, folderRows, multipleLocations, pickTrail, pickTree, viewKey } from '../../web/src/utils/pickFolders'

const photos = new Map(['a', 'b', 'c'].map(id => [id, { id } as Photo]))
const group = (folder: string, ...ids: string[]) => ({
  folder, items: ids.map(id => ({ id, key: folder + '-' + id, jpg: '0724.jpg' })),
})

test('单目录用上级简称，缺少照片的记录不占目录和张数', () => {
  const tree = pickTree([group('D:/旅行/山里/picked', 'a', 'b'), group('D:/旅行/海边/picked', 'missing')], photos)
  assert.equal(tree.count, 2)
  assert.deepEqual(tree.children.map(n => n.label), ['山里'])
  assert.equal(tree.photos[0].pick.folder, 'D:/旅行/山里/picked')
  assert.equal(viewKey(photos.get('a')!), 'a')
})

test('跳过共同前缀，保留第一个分叉。折叠不丢选中项，搜索保留层级', () => {
  const tree = pickTree([
    group('D:/行程/旅行/2025/湖畔/picked', 'a'),
    group('d:/行程/旅行/2026/湖畔/picked', 'b'),
    group('D:/行程/旅行/2026/山里/picked', 'c'),
  ], photos)
  const year = tree.children[1]
  assert.deepEqual(tree.children.map(n => n.count), [1, 2])
  assert.deepEqual(tree.photos.map(p => p.pick.label), ['2025 › 湖畔', '2026 › 湖畔', '山里'])
  assert.equal(folderRows(tree, new Set([year.key])).length, 2)
  assert.deepEqual(pickTrail(tree, year.children[0].key).map(n => n.label), ['', '2026', '湖畔'])
  assert.deepEqual(pickTrail(tree, 'missing'), [tree])
  assert.equal(filterPickTree(tree, '湖畔').count, 2)
  assert.deepEqual(filterPickTree(tree, '旅行\\2026 湖畔').photos.map(p => p.id), ['b'])
  assert.equal(filterPickTree(tree, '不存在').count, 0)
  assert.equal(filterPickTree(tree, '  '), tree)
})

test('同张照片跨新旧位置逐级去重，保留各处的实际格式和大图回位键', () => {
  const tree = pickTree([
    { folder: 'D:/旅行/湖畔/picked', items: [{ id: 'a', key: 'old', raw: '0724.ARW' }] },
    group('D:/精选/旅行/湖畔', 'a', 'b'),
    { folder: 'E:/精选/旅行/湖畔', items: [{ id: 'c', key: 'both', raw: '0724.ARW', jpg: '0724.JPG' }] },
  ], photos)
  assert.equal(tree.count, 3)
  assert.equal(tree.photos.length, 4)
  assert.deepEqual(tree.children.map(n => n.count), [2, 1])
  const repeated = multipleLocations(tree)
  assert.deepEqual([...repeated], ['a'])
  const matches = filterPickTree(tree, '', repeated)
  assert.equal(matches.count, 1)
  assert.deepEqual(matches.photos.map(viewKey), ['old', 'D:/精选/旅行/湖畔-a'])
  assert.deepEqual(matches.photos.map(p => p.pick.raw), ['0724.ARW', undefined])
  assert.equal(new Set(tree.photos.map(p => p.pick.label)).size, 3)
  assert.equal(tree.photos.at(-1)?.pick.jpg, '0724.JPG')
  assert.equal(tree.photos.at(-1)?.pick.raw, '0724.ARW')
})

test('目录自身和下级都存有照片时保留父节点，目录名前缀相同不串组', () => {
  const tree = pickTree([
    group('D:/精选', 'a'), group('D:/精选/湖', 'a'), group('D:/精选/湖畔', 'b'),
  ], photos)
  assert.equal(tree.children[0].count, 2)
  assert.equal(tree.children[0].photos.length, 3)
  assert.equal(pickTrail(tree, 'd:/精选/湖畔').at(-1)?.photos[0].id, 'b')
  assert.equal(filterPickTree(tree, '湖畔').count, 1)
  assert.equal(pickTree([], photos).count, 0)
})

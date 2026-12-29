import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Photo } from '../../web/src/stores/photos'
import { filterPickTree, folderRows, multipleLocations, pickTrail, pickTree, showFolderSearch, viewKey } from '../../web/src/utils/pickFolders'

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
  assert.deepEqual(folderRows(tree, new Set([year.key])).map(r => [r.depth, r.node.label]),
    [[0, '2025'], [1, '湖畔'], [0, '2026']])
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

test('原图旁和指定位置各占一个父行，指定位置隐藏镜像单链，打开和搜索仍用真实路径', () => {
  const base = 'D:/归档/长途旅行/照片'
  const dest = 'D:/归档/长途旅行/精选'
  const mirror = dest + base.slice(2)
  const source = new Map(['峡谷', '海岛', '森林'].map(id => [id, { id, storageKey: base + '/' + id + '/0724.JPG' } as Photo]))
  const tree = pickTree([
    group(base + '/峡谷/picked', '峡谷'), group(mirror + '/海岛', '海岛'), group(mirror + '/森林', '森林'),
  ], source)
  assert.deepEqual(folderRows(tree, new Set()).map(r => [r.depth, r.node.label, r.node.count]), [
    [0, '照片', 1], [1, '峡谷', 1], [0, '精选', 2], [1, '海岛', 1], [1, '森林', 1],
  ])
  assert.equal(showFolderSearch(tree), false)
  const folder = mirror + '/海岛'
  assert.equal(filterPickTree(tree, folder).photos[0].pick.folder, folder)
  assert.deepEqual(pickTrail(tree, tree.children[1].children[0].key).map(n => n.label), ['', '精选', '海岛'])
  const one = pickTree([group(mirror + '/森林', '森林')], source)
  assert.deepEqual(one.children.map(n => n.label), ['森林'])
})

test('多盘同名、旧位置和分支都能定位，搜索不改变简称', () => {
  const roots = ['D:/旧稿', 'D:/新稿', 'E:/新稿']
  const groups = roots.flatMap(root => ['北岸', '南岸'].map(place => group(root + '/作品/2026/' + place, 'a')))
  const tree = pickTree(groups, photos)
  assert.equal(showFolderSearch(tree), true)
  assert.equal(showFolderSearch(pickTree(groups.slice(0, 5), photos)), false)
  assert.deepEqual(tree.children.map(n => n.label), ['D:', 'E:'])
  assert.deepEqual(tree.children[1].children.map(n => n.label), ['新稿'])
  assert.equal(tree.count, 1)
  assert.equal(new Set(tree.photos.map(p => p.pick.label)).size, 6)
  for (const row of folderRows(tree, new Set())) {
    assert.ok(!row.node.label.includes('›'))
    assert.equal(pickTrail(tree, row.node.key).at(-1), row.node)
  }
  const matches = filterPickTree(tree, 'D: 新稿 南岸')
  assert.equal(matches.photos.length, 1)
  assert.equal(matches.photos[0].pick.folder, 'D:/新稿/作品/2026/南岸')
})

test('新旧原图旁目录沿用上级简称，同一来源下两种目录仍可区分', () => {
  const current = group('D:/旅行/山里/MyPhotoMap_picked', 'a')
  assert.equal(pickTree([current], photos).photos[0].pick.label, '山里')
  const tree = pickTree([current, group('D:/旅行/山里/picked', 'b')], photos)
  assert.deepEqual(tree.photos.map(p => p.pick.label).sort(), ['山里 › MyPhotoMap_picked', '山里 › picked'])
})

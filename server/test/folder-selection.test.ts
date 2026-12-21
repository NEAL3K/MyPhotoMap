import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildFolderTree, folderDisplayName, folderStates, toggleFolderNode } from '../../web/src/utils/folderSelection'
import { formatFolderChip } from '../../web/src/utils/filterSummary'
import type { LibraryFolderTree } from '../../web/src/utils/suggestionsApi'

const libs: LibraryFolderTree[] = [
  {
    root: 'D:/Photos',
    name: 'Photos',
    count: 10,
    directCount: 1,
    children: [
      {
        path: 'D:/Photos/2025',
        name: '2025',
        count: 9,
        directCount: 0,
        children: [
          {
            path: 'D:/Photos/2025/京都',
            name: '京都',
            count: 6,
            directCount: 2,
            children: [
              { path: 'D:/Photos/2025/京都/成片', name: '成片', count: 4, directCount: 4, children: [] },
              { path: 'D:/Photos/2025/京都/空目录', name: '空目录', count: 0, directCount: 0, children: [] },
            ],
          },
          { path: 'D:/Photos/2025/东京', name: '东京', count: 3, directCount: 3, children: [] },
        ],
      },
    ],
  },
  {
    root: null,
    name: '未归属图库',
    count: 2,
    directCount: 0,
    children: [
      { path: 'E:/Legacy/A', name: 'E:/Legacy/A', count: 1, directCount: 1, children: [] },
      { path: 'E:/Legacy/B', name: 'E:/Legacy/B', count: 1, directCount: 1, children: [] },
    ],
  },
]

const tree = buildFolderTree(libs)
const keyOf = (label: string) => {
  for (const n of tree.byKey.values()) if (n.label === label) return n.key
  throw new Error(`no node ${label}`)
}

describe('文件夹树三态选择与收拢', () => {
  it('勾上级包含全部子项且只存上级；不能同时存上级和下级', () => {
    const f1 = toggleFolderNode(tree, {}, keyOf('2025'))
    assert.deepEqual(f1.folders, ['D:/Photos/2025'])
    const s1 = folderStates(tree, f1.folders)
    assert.equal(s1.get(keyOf('2025')), 'checked')
    assert.equal(s1.get(keyOf('京都')), 'checked')
    assert.equal(s1.get(keyOf('成片')), 'checked')
    assert.equal(s1.get(keyOf('东京')), 'checked')
    assert.equal(s1.get(keyOf('Photos')), 'mixed')

    // 取消下级「东京」，上级变半选，改存兄弟项「京都」
    const f2 = toggleFolderNode(tree, f1, keyOf('东京'))
    assert.deepEqual(f2.folders, ['D:/Photos/2025/京都'])
    const s2 = folderStates(tree, f2.folders)
    assert.equal(s2.get(keyOf('2025')), 'mixed')
    assert.equal(s2.get(keyOf('京都')), 'checked')
    assert.equal(s2.get(keyOf('东京')), 'none')

    // 重新勾上「东京」，可选子项全满自动收拢成上级「2025」（因 2025 无直属照片）
    const f3 = toggleFolderNode(tree, f2, keyOf('东京'))
    assert.deepEqual(f3.folders, ['D:/Photos/2025'])
    // 但「Photos」有 directCount=1，只勾了「2025」不会误收拢成「Photos」，显示半选
    assert.equal(folderStates(tree, f3.folders).get(keyOf('Photos')), 'mixed')

    // 若上级有直属照片（「京都」directCount=2），只勾满其下可选子项「成片」也不会误收拢成「京都」
    const f4 = toggleFolderNode(tree, {}, keyOf('成片'))
    assert.deepEqual(f4.folders, ['D:/Photos/2025/京都/成片'])
    assert.equal(folderStates(tree, f4.folders).get(keyOf('京都')), 'mixed')
  })

  it('未归属图库节点不存为路径，只展开收集子节点', () => {
    const f1 = toggleFolderNode(tree, {}, keyOf('未归属图库'))
    assert.deepEqual(f1.folders, ['E:/Legacy/A', 'E:/Legacy/B'])
    assert.equal(folderStates(tree, f1.folders).get(keyOf('未归属图库')), 'checked')
  })

  it('Windows 路径大小写与反斜杠自动对齐树节点，取消能正常工作', () => {
    const states = folderStates(tree, ['d:\\photos\\2025\\京都'])
    assert.equal(states.get(keyOf('京都')), 'checked')
    assert.equal(states.get(keyOf('2025')), 'mixed')
    const afterUncheck = toggleFolderNode(tree, { folders: ['d:\\photos\\2025\\京都'] }, keyOf('京都'))
    assert.equal(afterUncheck.folders, undefined)
  })

  it('folderDisplayName 与 formatFolderChip 展示简洁文件夹名', () => {
    assert.equal(folderDisplayName('D:/Photos/2025/京都'), '京都')
    assert.equal(folderDisplayName('C:\\'), 'C:/')
    assert.equal(folderDisplayName('/'), '/')
    assert.equal(formatFolderChip({ folders: ['D:/Photos/2025/京都'] }), '京都')
    assert.equal(formatFolderChip({ folders: ['D:/Photos/2025/京都', 'D:/Photos/2025/东京'] }), '京都、东京')
    assert.equal(formatFolderChip({ folders: ['D:/A', 'D:/B', 'D:/C'] }), 'A、B 等 3 个')
  })
})

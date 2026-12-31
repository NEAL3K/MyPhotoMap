import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { blockedText, deletion, fileCounts, filesText, isPairItem, switchFiles, type FileCounts } from '../../web/src/utils/trashFiles'

type Item = Parameters<typeof deletion>[0][number]
const some = (counts: Partial<FileCounts>) => fileCounts((k) => counts[k] ?? 0)
const item = (id: string, files: Item['files'], remove: Item['remove']): Item => ({ id, files, remove })

describe('JPG 和 RAW 删除哪个', () => {
  it('不会删任何文件的照片（去向不明、配对变了）可以恢复，但不计入单张、选中和全部的删除范围', () => {
    assert.deepEqual(deletion([item('a', 'raw', [])]).ids, [])
    assert.deepEqual(deletion([item('a', 'both', []), item('b', 'both', ['jpg'])]), {
      ids: ['b'], counts: some({ jpg: 1 }), groups: [{ files: 'both', n: 1, counts: some({ jpg: 1 }) }],
    })
  })

  it('完成提示只列实际进回收站的文件，格式与确认框相同', () => {
    assert.equal(filesText(some({ raw: 2 }), '已'), '2 个 RAW 已放入 Windows 回收站')
    assert.equal(filesText(some({ jpg: 1 }), '已'), '1 个 JPG 已放入 Windows 回收站')
    assert.equal(filesText(some({ jpg: 1, raw: 2, other: 3 }), '已'), '1 个 JPG、2 个 RAW、3 个其他格式文件已放入 Windows 回收站')
  })

  it('每张按自己记下的算，确认框按整张、只删 RAW、只删 JPG 分组，各组加起来等于总数', () => {
    const plan = deletion([item('a', 'jpg', ['other']), item('b', 'both', ['jpg', 'raw']), item('c', 'raw', ['raw']), item('d', 'raw', ['raw'])])
    assert.deepEqual(plan.counts, some({ jpg: 1, raw: 3, other: 1 }))
    assert.deepEqual(plan.groups, [
      { files: 'both', n: 1, counts: some({ jpg: 1, raw: 1 }) },
      { files: 'raw', n: 2, counts: some({ raw: 2 }) },
      { files: 'jpg', n: 1, counts: some({ other: 1 }) },
    ])
  })

  it('快捷键换成只删一种，再按一次回到整张删除', () => {
    assert.equal(switchFiles('both', 'jpg'), 'jpg')
    assert.equal(switchFiles('jpg', 'raw'), 'raw')
    assert.equal(switchFiles('raw', 'raw'), 'both')
  })

  it('这张没有可以单独删的文件时，说明原因', () => {
    assert.equal(blockedText({ fileKind: 'raw', storageKey: 'a.arw' }, 'raw'), '这张只有 RAW，没有放进垃圾桶')
    assert.equal(blockedText({ fileKind: 'raw', storageKey: 'a.arw' }, 'jpg'), '这张没有 JPG 可删，没有放进垃圾桶')
    assert.equal(blockedText({ fileKind: null, storageKey: 'a.JPG' }, 'jpg'), '这张只有 JPG，没有放进垃圾桶')
    assert.equal(blockedText({ fileKind: null, storageKey: 'a.heic' }, 'jpg'), '这张只有 HEIC，没有放进垃圾桶')
    assert.equal(blockedText({ fileKind: null, storageKey: 'a.png' }, 'raw'), '这张没有 RAW 可删，没有放进垃圾桶')
  })

  it('确认时的一句只列出有的种类', () => {
    assert.equal(filesText(some({ jpg: 8, raw: 2 })), '8 个 JPG、2 个 RAW 将放入 Windows 回收站')
    assert.equal(filesText(some({ jpg: 1, other: 1 })), '1 个 JPG、1 个其他格式文件将放入 Windows 回收站')
    assert.equal(filesText(some({ heic: 3, mov: 3 })), '3 个 HEIC、3 个实况视频将放入 Windows 回收站')
  })

  it('实况视频不算另一种文件：HEIC 加 MOV 不能只删其中一个', () => {
    assert.equal(isPairItem({ kinds: ['heic', 'mov'] }), false)
    assert.equal(isPairItem({ kinds: ['jpg', 'raw', 'mov'] }), true)
  })
})

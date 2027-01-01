import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, ref, watchEffect } from 'vue'
import { filmLayout, useFilmTrash } from '../../web/src/components/gallery/useFilmFrames'
import { filmIndices, filmTrack, reelTrack } from '../../web/src/components/gallery/useFilmWindow'
import { nextRange, type CardRange } from '../../web/src/components/gallery/cardWindow'
import { useTrashStore } from '../../web/src/stores/trash'
import { trashMark, blockedText, deletion, fileCounts, filesText, isPairItem, switchFiles, type FileCounts } from '../../web/src/utils/trashFiles'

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

describe('垃圾桶照片标记', () => {
  it('部分在桶里只写张数，整组都在才标封面，组内翻页跟随当前成员', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }))
    const members = list.slice(1, 4)
    const layout = filmLayout(list, [{ start: 1, end: 3, cover: 2 }])
    assert.equal(layout.count, 3)
    assert.deepEqual(list.map((_, i) => layout.position(i)), [0, 1, 1, 1, 2])
    const ids = new Set(['c'])
    const group = (index: number) => layout.frame(1, index, ids)
    assert.equal(trashMark([layout.frame(0, 0, ids).photo], ids), 0)
    assert.equal(trashMark(members, ids), 1)
    assert.equal(group(0).photo.id, 'c')
    assert.equal(group(0).count, 3)
    assert.equal(group(0).trashed, false)
    assert.equal(group(2).trashed, true)
    assert.equal(group(1).photo.id, 'b')
    assert.equal(group(1).trashed, false)
    ids.add('b').add('d')
    assert.equal(trashMark(members, ids), 'all')
    assert.equal(group(4).trashed, true)
    assert.equal(group(4).active, false)
  })

  it('保留两端留白、组内间距和相册换天分隔，首尾画格能居中', () => {
    assert.equal(filmTrack(3).width, 12 + 64 * 3 + 6 * 2 + 12)
    assert.equal(filmTrack(3, true).width, 56 * 3 + 6 * 2 + 12)
    const reel = reelTrack([{}, { divider: '1.2' }, {}], 1200)
    assert.equal(reel.left(0) + reel.size / 2, 600)
    assert.equal(reel.left(1) - reel.left(0), 93 + 10 + 26 + 10)
    assert.equal(reel.left(2) + reel.size / 2, reel.width - 600)
  })

  for (const total of [3140, 31400]) {
    it(`${total} 张时快速跳转只保留附近几屏、首尾、当前和键盘焦点`, () => {
      const width = 1440
      const items = Array.from({ length: total }, (_, i) => ({ divider: i % 20 ? undefined : '1.2' }))
      for (const track of [filmTrack(total), filmTrack(total, true), reelTrack(items, width)]) {
        let range: CardRange | null = null
        for (const left of [0, track.width / 2, track.width - width, 500, 0]) {
          range = nextRange(range, -left, width, track.width)
          const indices = filmIndices(track, range, 333, 700)
          assert.ok(indices.length <= Math.ceil(7 * width / track.size) + 7)
          for (const i of [0, total - 1, 333, 699, 700, 701]) assert.ok(indices.includes(i))
          for (let i = track.first(left); i < total && track.left(i) < left + width; i++) {
            assert.ok(indices.includes(i))
          }
        }
      }
    })

    it(`${total} 张时翻页和垃圾桶同步只读取附近小图，审核不显示标记`, async t => {
      setActivePinia(createPinia())
      const trash = useTrashStore()
      const scope = effectScope()
      t.after(() => scope.stop())
      const index = ref(0)
      const review = ref(false)
      const layout = filmLayout(Array.from({ length: total }, (_, i) => ({ id: String(i) })))
      const track = filmTrack(total)
      const range = nextRange(null, 0, 1440, track.width)
      const mounted = filmIndices(track, range, index.value, -1).length
      assert.ok(mounted <= 7 * 1440 / track.size + 7)
      let reads = 0
      const marks = scope.run(() => {
        const ids = useFilmTrash(() => !review.value)
        watchEffect(() => {
          for (const i of filmIndices(track, range, index.value, -1)) {
            layout.frame(i, index.value, ids)
            reads++
          }
        })
        return ids
      })!
      async function checkReads(visible: boolean) {
        await nextTick()
        assert.equal(reads, visible ? mounted : 0)
        reads = 0
      }
      await checkReads(true)
      index.value = 1
      await checkReads(true)
      trash.items = [{ id: '120', files: 'raw', kinds: [], remove: [], error: null }]
      await checkReads(false)
      assert.equal(marks.has('120'), true)
      trash.items = [{ ...trash.items[0], id: '1' }]
      await checkReads(true)
      trash.items = [{ ...trash.items[0], files: 'jpg' }]
      await checkReads(false)
      trash.items = []
      await checkReads(true)
      assert.equal(marks.size, 0)
      trash.items = [{ id: '1', files: 'both', kinds: [], remove: [], error: null }]
      await checkReads(true)
      review.value = true
      await checkReads(true)
      assert.equal(marks.size, 0)
      trash.items = [{ id: '2', files: 'both', kinds: [], remove: [], error: null }]
      await checkReads(false)
      assert.equal(marks.size, 0)
    })
  }
})

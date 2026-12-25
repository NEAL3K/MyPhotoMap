import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { filesText, toggleFile, deletion } from '../../web/src/utils/trashFiles'

/** 垃圾桶界面用的纯函数，以及确认弹窗的「以后不再显示」 */
const saved = new Map<string, string>([['skipped-confirms', '["trash.put","unknown"]']])
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  },
})
const { anySkipped, isSkipped, restoreConfirms, skipConfirm } = await import('../../web/src/composables/confirmSkip')

describe('JPG 和 RAW 删除哪个', () => {
  it('去向不明的照片可以恢复，但不计入单张、选中和全部的删除范围', () => {
    const locked = { id: 'a', kinds: ['jpg', 'raw'] as ('jpg' | 'raw')[], uncertain: true }
    for (const choice of ['both', 'jpg', 'raw'] as const) assert.deepEqual(deletion([locked], choice).ids, [])
    assert.deepEqual(deletion([locked, { id: 'b', kinds: ['jpg'] }], 'both'), {
      ids: ['b'], kinds: ['jpg'], counts: { jpg: 1, raw: 0, other: 0 },
    })
  })

  it('完成提示只列实际进回收站的文件，格式与确认框相同', () => {
    assert.equal(filesText({ jpg: 0, raw: 2, other: 0 }, '已'), '2 个 RAW 已放入 Windows 回收站')
    assert.equal(filesText({ jpg: 1, raw: 0, other: 0 }, '已'), '1 个 JPG 已放入 Windows 回收站')
    assert.equal(filesText({ jpg: 1, raw: 2, other: 3 }, '已'), '1 个 JPG、2 个 RAW、3 个其他格式文件已放入 Windows 回收站')
  })

  it('两项可以同时选中或同时取消，未命中的照片不计入确认范围', () => {
    assert.equal(toggleFile('both', 'jpg'), 'raw')
    assert.equal(toggleFile('raw', 'raw'), 'none')
    assert.equal(toggleFile('raw', 'jpg'), 'both')
    assert.deepEqual(deletion([{ id: 'a', kinds: ['raw'] }, { id: 'b', kinds: ['jpg', 'raw'] }], 'jpg'),
      { ids: ['b'], kinds: ['jpg'], counts: { jpg: 1, raw: 0, other: 0 } })
  })

  it('确认时的一句只列出有的种类', () => {
    assert.equal(filesText({ jpg: 8, raw: 2, other: 0 }), '8 个 JPG、2 个 RAW 将放入 Windows 回收站')
    assert.equal(filesText({ jpg: 1, raw: 0, other: 1 }), '1 个 JPG、1 个其他格式文件将放入 Windows 回收站')
  })
})

describe('以后不再显示', () => {
  it('两个弹窗分别记住；全部恢复一次打开所有', () => {
    assert.deepEqual([isSkipped('trash.put'), isSkipped('trash.delete')], [true, false])
    skipConfirm('trash.delete')
    assert.equal(saved.get('skipped-confirms'), '["trash.put","trash.delete"]')
    restoreConfirms()
    assert.equal(anySkipped.value, false)
    assert.equal(saved.has('skipped-confirms'), false)
  })
})

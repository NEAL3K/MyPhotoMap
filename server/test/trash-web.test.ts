import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { filesText, toggleFile, toggleFiles } from '../../web/src/utils/trashFiles'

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
  it('单张：至少删除一个', () => {
    assert.equal(toggleFile('both', 'jpg'), 'raw')
    assert.equal(toggleFile('raw', 'raw'), 'jpg')
    assert.equal(toggleFile('raw', 'jpg'), 'both')
  })

  it('整批：都删除它时改为只删另一个，否则补上没删除它的', () => {
    assert.deepEqual(toggleFiles(['both', 'jpg'], 'jpg'), { files: 'raw', at: [0, 1] })
    assert.deepEqual(toggleFiles(['both', 'raw'], 'jpg'), { files: 'both', at: [1] })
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

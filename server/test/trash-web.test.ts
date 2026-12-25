import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { filesText, toggleFile, deletion } from '../../web/src/utils/trashFiles'

describe('JPG 和 RAW 删除哪个', () => {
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

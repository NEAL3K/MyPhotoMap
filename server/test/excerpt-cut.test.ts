import assert from 'node:assert/strict'
import test from 'node:test'
import { excerptCut, type CharBox } from '../../web/src/utils/excerptCut'

// 简化的排版：汉字宽 2、其他宽 1，西文单词整个换行，行高 10。「… 全文」宽 6
const TAIL = 6
function layout(text: string, width: number) {
  const boxes: (CharBox | undefined)[] = []
  let x = 0
  let row = 0
  for (const token of text.match(/\n|[ \t]+|[A-Za-z0-9]+|[\s\S]/gu) ?? []) {
    if (token === '\n') {
      boxes.push(undefined)
      x = 0
      row++
      continue
    }
    const size = (c: string) => (/[\u4e00-\u9fff]/.test(c) ? 2 : 1)
    const total = token.split('').reduce((sum, c) => sum + size(c), 0)
    if (x && x + total > width && token.trim()) { x = 0; row++ }
    for (let i = 0; i < token.length; i++) {
      const w = size(token[i])
      if (x + w > width && token.trim()) { x = 0; row++ }
      boxes.push(token.trim() ? { left: x, right: x + w, top: row * 10, bottom: row * 10 + 10 } : undefined)
      x += w
    }
  }
  return { boxes, rows: row + 1 }
}

/** 截断后连同「… 全文」重新排一遍，返回留下的文字和行数 */
function cut(text: string, width = 20) {
  const { boxes, rows } = layout(text, width)
  assert.ok(rows > 3, '样例要超过三行')
  const end = excerptCut(text, i => boxes[i], row => row * 10, 3, width - TAIL)
  const kept = text.slice(0, end)
  const after = layout(kept, width)
  const last = after.boxes.filter(Boolean).at(-1)
  const room = last ? last.right + TAIL <= width : true
  return { kept, rows: after.rows + (room ? 0 : 1) }
}

test('说明超过三行时，全文紧接在第三行文字后面，不多占一行', () => {
  const { kept, rows } = cut('湖'.repeat(60))
  assert.equal(kept.length, 10 + 10 + 7)
  assert.equal(rows, 3)
})

test('第三行很短或是空行时，全文接在最后一段文字后面', () => {
  assert.deepEqual(cut('一\n二\n三\n四'), { kept: '一\n二\n三', rows: 3 })
  assert.deepEqual(cut('一\n二\n\n四\n五'), { kept: '一\n二', rows: 2 })
  // 第二行已排满：全文自己换到空着的第三行
  assert.deepEqual(cut(`一\n${'湖'.repeat(10)}\n\n四`), { kept: `一\n${'湖'.repeat(10)}`, rows: 3 })
})

test('不截断西文单词，长到占满整行的网址才从中间断开', () => {
  const words = cut('morning light over the quiet harbour before anyone else arrives')
  assert.match('morning light over the quiet harbour before anyone else arrives', new RegExp(`^${words.kept}( |$)`))
  assert.equal(words.rows, 3)
  const url = cut('a'.repeat(200))
  assert.equal(url.kept.length, 20 + 20 + 14)
  assert.equal(url.rows, 3)
})

test('不把表情和组合字拆成半个', () => {
  for (const unit of ['👩‍👩‍👧', '👍🏽', '🌊', 'e\u0301']) {
    const { kept } = cut(unit.repeat(80), 23)
    assert.equal(kept.length % unit.length, 0, unit)
    assert.ok(kept.length > 0)
  }
})

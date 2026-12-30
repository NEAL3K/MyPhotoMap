import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { rememberFocalFocus, repeatedRemoval } from '../../web/src/components/album/filter/focalEditor'

test('损坏的焦段链接不在条件行展示张数', async () => {
  const page = readFileSync(new URL('../../web/src/pages/Gallery.vue', import.meta.url), 'utf8')
  const row = readFileSync(new URL('../../web/src/components/gallery/GalleryConditions.vue', import.meta.url), 'utf8')
  // 张数取自 rowTotal，没有值时整块不出现
  const total = page.match(/const rowTotal = computed\(\(\) => (.*)\)/)?.[1]
  const template = row.match(/<span v-if="total !== undefined"[\s\S]*?<\/span>/)?.[0]
  assert.ok(total && template && /:total="rowTotal"/.test(page))
  const rowTotal = new Function('linkError', 'reviewing', 'counted', 'resultsReady', 'results', `return ${total}`)
  const render = async (linkError: string) => renderToString(createSSRApp({
    template,
    setup: () => ({ total: rowTotal({ value: linkError }, { value: null }, { value: false }, { value: true }, { value: [1, 2] }), isEnglish: false }),
  }))
  assert.match(await render(''), /共 2 张/)
  assert.equal((await render('无效')).replace(/<!--.*?-->/g, '').trim(), '')
})

test('快速移除不同位置的行可以连续生效，原位连点只移除一次，键盘不受限', () => {
  const fourth = { detail: 1, clientX: 240, clientY: 320, timeStamp: 100 }
  const next = { ...fourth, timeStamp: 300 }
  assert.equal(repeatedRemoval(undefined, fourth), false)
  assert.equal(repeatedRemoval(fourth, { ...next, clientY: 224 }), false)
  assert.equal(repeatedRemoval(fourth, { ...next, clientY: 322 }), true)
  assert.equal(repeatedRemoval(fourth, { ...next, timeStamp: 600 }), false)
  assert.equal(repeatedRemoval(fourth, { ...next, detail: 0 }), false)
})

test('从应用按钮回到首格，输入框回车保留原端，合并重复行或焦点已转移也能处理', () => {
  const button = {}
  const doc = { body: {}, activeElement: button }
  const field = () => ({ focus() { doc.activeElement = this } })
  let fields = Array.from({ length: 4 }, field)
  const editor = { ownerDocument: doc, querySelector: () => button, querySelectorAll: () => fields } as unknown as HTMLElement
  function apply(count: number, next = doc.body) {
    const restore = rememberFocalFocus(editor)
    fields = Array.from({ length: count }, field)
    doc.activeElement = next
    restore()
    return doc.activeElement
  }
  assert.equal(apply(4), fields[0])
  doc.activeElement = fields[3]
  assert.equal(apply(4), fields[3])
  assert.equal(apply(2), fields[1])
  const outside = {}
  assert.equal(apply(2, outside), outside)
  assert.equal(apply(2), doc.body)
})

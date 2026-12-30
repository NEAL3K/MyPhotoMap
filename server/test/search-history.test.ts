import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

let saved: string | null = null
let broken = false
const fail = () => { if (broken) throw new Error('不可用') }
Object.assign(globalThis, {
  localStorage: { getItem: () => { fail(); return saved }, setItem: (_: string, v: string) => { fail(); saved = v } },
})
const { clearHistory, forget, historyOf, reloadHistory, remember } = await import('../../web/src/components/nav/searchHistory')

beforeEach(() => { broken = false; saved = null; reloadHistory() })

test('综合搜索和它的两种共用一套，以文搜图单独一套，以图搜图不记', () => {
  remember('all', '甲')
  remember('name', '乙')
  remember('ocr', '丙')
  remember('clip', '海边')
  remember('image', '图片')
  for (const kind of ['all', 'name', 'ocr'] as const) assert.deepEqual(historyOf(kind), ['丙', '乙', '甲'])
  assert.deepEqual(historyOf('clip'), ['海边'])
  assert.deepEqual(historyOf('image'), [])
})

test('搜过的词移到最前面，不重复；只留最近 20 条', () => {
  for (let i = 1; i <= 22; i++) remember('all', `词${i}`)
  remember('all', '词10')
  remember('all', '')
  const words = historyOf('all')
  assert.equal(words.length, 20)
  assert.deepEqual([words[0], words[1], words.at(-1)], ['词10', '词22', '词3'])
  assert.equal(words.filter((w) => w === '词10').length, 1)
})

test('删除一条，清空只清当前这一套，重新打开后还是这样', () => {
  remember('all', '甲')
  remember('all', '乙')
  remember('clip', '海边')
  forget('ocr', '甲')
  assert.deepEqual(historyOf('all'), ['乙'])
  clearHistory('name')
  reloadHistory()
  assert.deepEqual([historyOf('all'), historyOf('clip')], [[], ['海边']])
})

test('存不进去、读不出来或内容不对时当作没有历史，不报错', () => {
  saved = '{"text":["甲",1,""],"clip":"x"}'
  reloadHistory()
  assert.deepEqual([historyOf('all'), historyOf('clip')], [['甲'], []])
  saved = '不是 JSON'
  reloadHistory()
  assert.deepEqual(historyOf('all'), [])
  broken = true
  remember('all', '甲')
  forget('all', '甲')
  assert.deepEqual(historyOf('all'), [])
})

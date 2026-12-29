import assert from 'node:assert/strict'
import { test } from 'node:test'
import { peopleBusy, peopleStatus, usePeopleActions } from '../../web/src/composables/people'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('连点撤销只撤一步：读到新状态并停顿之后，才能接着撤；提示里可以重做', async (t) => {
  t.after(() => { peopleStatus.value = null })
  let head = 17
  const sent: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: { body: string }) => {
    if (url === '/api/session') return Response.json({ token: 'test' })
    if (url.endsWith('/undo')) {
      const { opId } = JSON.parse(init!.body)
      sent.push(JSON.parse(init!.body))
      return Response.json({ opId: ++head, ops: [opId] })
    }
    if (url.endsWith('/redo')) {
      sent.push(JSON.parse(init!.body))
      return Response.json({ opId: ++head, ops: [16] })
    }
    return Response.json({ head })
  })
  const notices: { text: string; action?: { label: string; run: () => void } }[] = []
  const page = usePeopleActions((text, _error, action) => notices.push({ text, action }))
  const viewer = usePeopleActions(() => {})

  const first = page.undo(17)
  assert.equal(await viewer.undo(17), false, '另一处同时点，不再提交')
  assert.equal(await first, true)
  await wait(100)
  // 按钮此时已经指向上一步
  assert.equal(peopleStatus.value?.head, 18)
  assert.equal(await page.undo(16, 18), false, '连点的第二下不算')
  assert.deepEqual(sent, [{ opId: 17, head: 17 }])
  assert.equal(notices.length, 1)

  await wait(500)
  assert.equal(peopleBusy.value, false)
  assert.equal(await page.undo(16, 18), true, '停顿之后可以接着撤')
  assert.deepEqual(sent[1], { opId: 16, head: 18 })
  await wait(500)
  assert.deepEqual(notices.map((n) => n.action?.label), ['重做', '重做'])
  notices[1].action!.run()
  await wait(50)
  assert.deepEqual(sent[2], { opId: 19, head: 19 })
  assert.equal(notices[2].text, '已重做')
  await wait(500)
})

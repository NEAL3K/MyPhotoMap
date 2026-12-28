import assert from 'node:assert/strict'
import { test } from 'node:test'
import { peopleBusy, peopleStatus, usePeopleActions } from '../../web/src/composables/people'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('连点撤销只撤一笔：读到新状态并停顿之后，才能撤上一笔', async (t) => {
  t.after(() => { peopleStatus.value = null })
  let ops = [16, 17]
  const sent: number[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init?: { body: string }) => {
    if (url === '/api/session') return Response.json({ token: 'test' })
    if (url.endsWith('/undo')) {
      sent.push(JSON.parse(init!.body).opId)
      ops = ops.slice(0, -1)
      return Response.json({ kind: 'assign' })
    }
    return Response.json({ lastOp: { id: ops.at(-1), kind: 'assign' } })
  })
  const notices: string[] = []
  const page = usePeopleActions((text) => notices.push(text))
  const viewer = usePeopleActions(() => {})

  const first = page.undo(17)
  assert.equal(await viewer.undo(17), false, '另一处同时点，不再提交')
  assert.equal(await first, true)
  await wait(100)
  // 按钮此时已经指向上一笔
  assert.equal(peopleStatus.value?.lastOp?.id, 16)
  assert.equal(await page.undo(16), false, '连点的第二下不算')
  assert.deepEqual(sent, [17])
  assert.equal(notices.length, 1)

  await wait(500)
  assert.equal(peopleBusy.value, false)
  assert.equal(await page.undo(16), true, '停顿之后可以接着撤')
  assert.deepEqual(sent, [17, 16])
  await wait(500)
})

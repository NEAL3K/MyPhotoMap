import assert from 'node:assert/strict'
import test from 'node:test'
import { useTempHome } from './helpers'
import { anySkipped, invalidateConfirms, isSkipped, loadConfirms, repeatedClick, rememberConfirm, restoreConfirms, submittedId } from '../../web/src/composables/confirmSkip'
import { canSkipGeocode, libraryConfirmId } from '../../web/src/components/library/confirmPolicy'

test('确认成功才保存，重新读取、全部恢复与断线保护', async (t) => {
  const home = useTempHome()
  process.env.PHOTOMAP_HOME = home.dir
  process.env.PHOTOMAP_DATA_DIR = home.dir
  try {
    const { prepareDB, getSetting } = await import('../src/db')
    const { skippedConfirms, updateConfirms } = await import('../src/services/confirmSkip')
    prepareDB()
    const request = t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
      const ids = init?.body ? updateConfirms(JSON.parse(String(init.body)).id) : skippedConfirms()
      return Response.json(ids)
    })
    assert.equal(isSkipped('trash.put'), false)
    await rememberConfirm(submittedId('trash.put', true, false))
    await rememberConfirm(submittedId('trash.put', false, true))
    assert.equal(request.mock.callCount(), 0)
    await rememberConfirm(submittedId('trash.put', true, true))
    assert.deepEqual([isSkipped('trash.put'), isSkipped('trash.delete')], [true, false])
    await rememberConfirm('trash.delete')
    assert.equal(getSetting('skippedConfirms'), '["trash.put","trash.delete"]')
    const pendingRead = loadConfirms()
    invalidateConfirms()
    await pendingRead
    assert.equal(anySkipped.value, false)
    request.mock.mockImplementationOnce(async () => { throw new Error('offline') })
    await loadConfirms()
    assert.equal(anySkipped.value, false)
    await loadConfirms()
    assert.ok(isSkipped('trash.delete'))
    await restoreConfirms()
    assert.deepEqual(skippedConfirms(), [])
    assert.equal(anySkipped.value, false)

    const { useTasks, trackConfirmedTasks } = await import('../../web/src/composables/tasks')
    const { tasks } = useTasks()
    tasks.value = ['done', 'failed'].map((status, i) => ({
      id: String(i), kind: 'delete', target: null, status, error: '删除失败', result: { deleted: 1 },
    })) as typeof tasks.value
    trackConfirmedTasks(['0', '1'], 'trash.delete')
    await loadConfirms()
    assert.equal(anySkipped.value, false)
    trackConfirmedTasks(['0'], 'trash.delete')
    await loadConfirms()
    assert.equal(isSkipped('trash.delete'), true)
  } finally {
    await home.cleanup()
  }
})

test('批量表与关系图按操作共用选择，单个图库独立，特殊情形每次确认', () => {
  const lib = { root: 'demo', online: true, cacheSkip: { heic: 'disabled', preview: 'off', 'mini-thumb': null, thumbhash: null } } as const
  assert.equal(libraryConfirmId('batch-kind-delete', [lib]), libraryConfirmId('batch-del-cache', [lib]))
  assert.equal(libraryConfirmId('batch-kind-rebuild', [lib]), libraryConfirmId('batch-op', [lib]))
  assert.notEqual(libraryConfirmId('delete-cache', [lib]), libraryConfirmId('batch-del-cache', [lib]))
  assert.equal(libraryConfirmId('batch-kind-delete', [lib], ['heic']), undefined)
  assert.equal(libraryConfirmId('delete-cache', [lib], ['preview']), undefined)
  assert.equal(libraryConfirmId('batch-op', [lib, { ...lib, online: false }]), undefined)
  assert.equal(canSkipGeocode('fill', [{ calls: 2, remaining: 1 }]), false)
  assert.equal(canSkipGeocode('refresh', []), false)
  assert.equal(canSkipGeocode('fill', [{ calls: 2, remaining: 2 }]), true)
})

test('双击时只执行一次，其他操作不受影响', () => {
  assert.equal(repeatedClick('trash.put', 1000), false)
  assert.equal(repeatedClick('trash.put', 1100), true)
  assert.equal(repeatedClick('delete-cache', 1100), false)
  assert.equal(repeatedClick('trash.put', 1600), false)
})

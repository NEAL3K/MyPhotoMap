import assert from 'node:assert/strict'
import test from 'node:test'
import { useTempHome } from './helpers'
import { anySkipped, clickGuard, invalidateConfirms, isSkipped, loadConfirms, repeatedClick, rememberConfirm, restoreConfirms, submittedId } from '../../web/src/composables/confirmSkip'
import { canSkipGeocode, libraryConfirmId, recheckLibraries } from '../../web/src/components/library/confirmPolicy'

test('确认成功才保存，重新读取、全部恢复与断线保护', async (t) => {
  const home = useTempHome()
  process.env.PHOTOMAP_HOME = home.dir
  process.env.PHOTOMAP_DATA_DIR = home.dir
  try {
    const { prepareDB, getSetting } = await import('../src/db')
    const { confirmGeneration, resetConfirmGeneration, skippedConfirms, updateConfirms } = await import('../src/services/confirmSkip')
    prepareDB()
    const request = t.mock.method(globalThis, 'fetch', async (_url: string, init?: RequestInit) => {
      const body = init?.body && JSON.parse(String(init.body))
      const ids = body ? updateConfirms(body.id, body.generation) : skippedConfirms()
      return Response.json(ids, { headers: { 'X-Confirm-Generation': confirmGeneration() } })
    })
    assert.equal(isSkipped('trash.put'), false)
    await rememberConfirm(submittedId('trash.put', true, false))
    await rememberConfirm(submittedId('trash.put', false, true))
    assert.equal(request.mock.callCount(), 0)
    await loadConfirms()
    await rememberConfirm(submittedId('trash.put', true, true))
    assert.deepEqual([isSkipped('trash.put'), isSkipped('trash.delete')], [true, false])
    await rememberConfirm(submittedId('trash.delete', true, true))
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
    trackConfirmedTasks(['0', '1'], submittedId('trash.delete', true, true))
    await loadConfirms()
    assert.equal(anySkipped.value, false)
    trackConfirmedTasks(['0'], submittedId('trash.delete', true, true))
    await loadConfirms()
    assert.equal(isSkipped('trash.delete'), true)
    const old = submittedId('mode', true, true)!
    // 一个窗口的请求尚未到达服务器，另一窗口先全部恢复。
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    request.mock.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      await gate
      const body = JSON.parse(String(init?.body))
      return Response.json(updateConfirms(body.id, body.generation), { headers: { 'X-Confirm-Generation': confirmGeneration() } })
    })
    const late = rememberConfirm(old)
    await restoreConfirms()
    release()
    await late
    assert.deepEqual(skippedConfirms(), [])
    assert.equal(anySkipped.value, false)
    await rememberConfirm(old)
    assert.deepEqual(updateConfirms(old.id, old.generation), [])
    const pending = submittedId('geocode', true, true)!
    resetConfirmGeneration()
    assert.deepEqual(updateConfirms(pending.id, pending.generation), [])
    await loadConfirms()
    const one = submittedId('mode', true, true)!
    const two = submittedId('geocode', true, true)!
    await rememberConfirm(one)
    await loadConfirms()
    await rememberConfirm(two)
    assert.deepEqual(skippedConfirms(), ['mode', 'geocode'])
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

test('连续按 Delete 每次独立计时，鼠标连点要停下，对照两侧互不影响', () => {
  const left = clickGuard()
  const right = clickGuard()
  for (let i = 0; i < 5; i++) {
    const now = 1000 + i * 350
    assert.equal(left('trash.put', now, true), false)
    assert.equal(left('trash.put', now + 100, true), true)
    assert.equal(right('trash.put', now), i > 0)
  }
  assert.equal(left('trash.put', 2560, true), false)
  assert.equal(right('trash.put', 2800), false)
  assert.equal(repeatedClick('delete-cache', 1100), false)
})

test('执行前按操作复核目标，扫描增加张数只拦截移除', () => {
  const lib = {
    root: 'demo', online: true, photoCount: 5, previewMode: 'eager',
    disabledFeatures: { heic: false, 'mini-thumb': false, thumbhash: false, geocode: false },
    cacheSkip: { heic: null, preview: null, 'mini-thumb': null, thumbhash: null },
  } as const
  const more = { ...lib, photoCount: 6 }
  for (const kind of ['rebuild-cache', 'delete-cache', 'batch-op', 'batch-del-cache', 'batch-kind-delete', 'batch-kind-rebuild', 'mode', 'wire-branch', 'geocode'] as const) {
    assert.equal(recheckLibraries(kind, [lib], [more], ['mini-thumb']).action, 'execute')
    assert.equal(recheckLibraries(kind, [lib], [], []).action, 'reject')
  }
  for (const kind of ['remove', 'batch-remove'] as const) {
    assert.equal(recheckLibraries(kind, [lib], [more], []).action, 'reject')
  }
  const offline = { ...lib, online: false }
  const disabled = { ...lib, cacheSkip: { ...lib.cacheSkip, heic: 'disabled' as const } }
  for (const target of [offline, disabled]) {
    const result = recheckLibraries('delete-cache', [lib], [target], ['heic'])
    assert.equal(result.action, 'reopen')
    assert.equal(libraryConfirmId('delete-cache', result.targets, ['heic']), undefined)
    assert.equal(recheckLibraries('rebuild-cache', [lib], [target], ['heic']).action, 'reject')
  }
  const switched = { ...lib, previewMode: 'on-demand' as const }
  assert.equal(recheckLibraries('mode', [lib], [switched], []).action, 'reject')
  assert.equal(recheckLibraries('delete-cache', [lib], [switched], ['mini-thumb']).action, 'execute')
})

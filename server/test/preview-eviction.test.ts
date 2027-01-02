import assert from 'node:assert/strict'
import fs from 'node:fs'
import { after, describe, it } from 'node:test'
import express from 'express'
import { useTempHome } from './helpers'
import { evictionCopy, mayEvict, orderForExecution } from '../../web/src/components/library/previewEviction'
import type { SettingChange } from '../../web/src/components/library/graphWires'

const home = useTempHome()
const { getDB, prepareDB, getSetting } = await import('../src/db')
const { getPreviewMode, setPreviewModesBatch, setPreviewCacheLimitBytes } = await import('../src/services/librarySettings')
const { screenPreviewPath, writeScreenPreview } = await import('../src/services/screenPreview')
const { librariesRouter } = await import('../src/routes/libraries')
const { getToken } = await import('../src/services/runtime')

prepareDB()

const MB = 1024 * 1024
const A = 'C:/Photos/Old-A'
const B = 'C:/Photos/Old-B'

const app = express()
app.use(express.json())
app.use('/api/libraries', librariesRouter)
const server = app.listen(0, '127.0.0.1')
const base = () => `http://127.0.0.1:${(server.address() as { port: number }).port}/api/libraries`
const call = async (path: string, method: string, body: unknown) => {
  const res = await fetch(base() + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-photomap-token': getToken() },
    body: JSON.stringify(body),
  })
  assert.equal(res.status, 200)
  return res.json() as Promise<{ evicted: number; freedBytes: number; limitBytes: number }>
}

after(async () => {
  server.close()
  await home.cleanup()
})

/** 每个图库放 n 张、每张 10 MB 的预览；缓存上限 25 MB */
async function seed(modes: { a: 'eager' | 'on-demand'; b: 'eager' | 'on-demand' }, n = 3) {
  const db = getDB()
  db.exec('DELETE FROM photos')
  setPreviewCacheLimitBytes(25 * MB)
  const ins = db.prepare('INSERT INTO photos (id, storageKey, scanRoot, previewKey, previewSize, previewLastViewedAt) VALUES (?, ?, ?, ?, ?, ?)')
  let day = 0
  for (const [prefix, root] of [['a', A], ['b', B]]) {
    for (let i = 0; i < n; i++) {
      const id = `${prefix}${i}`
      await writeScreenPreview(`${id}.jpg`, Buffer.from('x'))
      ins.run(id, `${root}/${id}.jpg`, root, `${id}.jpg`, 10 * MB, `2025-01-${String(++day).padStart(2, '0')}`)
    }
  }
  setPreviewModesBatch([A], modes.a)
  setPreviewModesBatch([B], modes.b)
}
const kept = () =>
  (getDB().prepare('SELECT id FROM photos WHERE previewKey IS NOT NULL ORDER BY id').all() as { id: string }[]).map((r) => r.id)
const files = () => ['a0', 'a1', 'a2', 'b0', 'b1', 'b2'].filter((id) => fs.existsSync(screenPreviewPath(`${id}.jpg`)))

describe('改成按需前的清理预估', () => {
  it('不超出上限：不清理，界面不弹框', async () => {
    await seed({ a: 'eager', b: 'eager' }, 1)
    const est = await call('/preview-mode/eviction-estimate', 'POST', { changes: [{ mode: 'on-demand', roots: [A, B] }] })
    assert.equal(est.evicted, 0)
    assert.equal(evictionCopy(est), null)
  })

  it('超出上限：只预估时设置和文件都不变，确认后实际清理与预估一致', async () => {
    await seed({ a: 'eager', b: 'on-demand' })
    const settings = getSetting('libraryPreviewModes')
    const all = kept()
    // 已是按需的 B 也算在占用里，先清的可能就是它的
    const est = await call('/preview-mode/eviction-estimate', 'POST', { changes: [{ mode: 'on-demand', roots: [A.toUpperCase()] }] })
    assert.equal(est.evicted, 4)
    assert.equal(est.freedBytes, 40 * MB)
    assert.match(evictionCopy(est)!.title, /40\.0 MB/)
    // 取消就是到此为止
    assert.equal(getSetting('libraryPreviewModes'), settings)
    assert.equal(getPreviewMode(A), 'eager')
    assert.deepEqual(kept(), all)
    assert.deepEqual(files(), all)

    const done = await call('/preview-mode', 'PUT', { mode: 'on-demand', roots: [A] })
    assert.deepEqual({ evicted: done.evicted, freedBytes: done.freedBytes }, { evicted: est.evicted, freedBytes: est.freedBytes })
    assert.deepEqual(kept(), ['b1', 'b2'])
    assert.deepEqual(files(), ['b1', 'b2'])
  })

  it('同一批里有图库离开按需时，先执行离开的，实际清理与预估一致', async () => {
    await seed({ a: 'eager', b: 'on-demand' })
    const changes: SettingChange[] = [
      { kind: 'preview-mode', mode: 'on-demand', roots: [A] },
      { kind: 'preview-mode', mode: 'eager', roots: [B] },
    ]
    assert.ok(mayEvict(changes))
    const est = await call('/preview-mode/eviction-estimate', 'POST', { changes })
    assert.equal(est.evicted, 1)
    let evicted = 0
    for (const ch of orderForExecution(changes)) {
      if (ch.kind !== 'preview-mode') continue
      evicted += (await call('/preview-mode', 'PUT', { mode: ch.mode, roots: ch.roots })).evicted ?? 0
    }
    assert.equal(evicted, est.evicted)
  })

  it('不改成按需的改动不用问', () => {
    assert.ok(!mayEvict([{ kind: 'preview-mode', mode: 'eager', roots: [A] }]))
    assert.ok(!mayEvict([{ kind: 'feature', feature: 'heic', disabled: true, roots: [A] }]))
  })
})

it('淘汰只按索引读取按需图库，最久未看的先删，保留预先生成的预览', async t => {
  const { evictOnDemandPreviews } = await import('../src/services/screenPreview')
  await seed({ a: 'eager', b: 'on-demand' })
  const db = getDB()
  db.exec("UPDATE photos SET previewLastViewedAt='2025-01-01' WHERE id='b2'")
  const prepare = t.mock.method(db, 'prepare')
  assert.deepEqual(await evictOnDemandPreviews(), { evicted: 1, freedBytes: 10 * MB })
  const queries = prepare.mock.calls.map(c => String(c.arguments[0])).filter(sql => /^SELECT .* FROM photos.*previewKey IS NOT NULL/s.test(sql))
  prepare.mock.restore()
  assert.equal(queries.length, 2)
  for (const sql of queries) {
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...(sql.includes('?') ? [B] : []))
    assert.match(JSON.stringify(plan), /USING COVERING INDEX idx_photos_preview/)
  }
  assert.deepEqual(kept(), ['a0', 'a1', 'a2', 'b0', 'b1'])
  assert.deepEqual(files(), kept())
})

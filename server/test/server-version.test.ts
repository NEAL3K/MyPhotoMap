import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchServerVersion } from '../../web/src/utils/serverVersion'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

const respond = (body: string, status = 200) => {
  globalThis.fetch = async () => new Response(body, { status })
}

test('界面版本号取后端返回值', async () => {
  respond('{"version":"0.2.0","buildId":"abc"}')
  assert.equal(await fetchServerVersion(), '0.2.0')
})

test('后端没连上或旧版后端不返回版本号时不显示', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('fetch failed')
  }
  assert.equal(await fetchServerVersion(), null)
  // 旧版后端没有这个接口：404，或打包版把网页当兜底返回
  respond('Not Found', 404)
  assert.equal(await fetchServerVersion(), null)
  respond('<!doctype html>')
  assert.equal(await fetchServerVersion(), null)
  for (const body of ['{}', '{"version":""}', '{"version":2}', 'null']) {
    respond(body)
    assert.equal(await fetchServerVersion(), null, body)
  }
})

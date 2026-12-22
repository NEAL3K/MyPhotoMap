import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import { resolveRuntimeConfig } from '../src/config'
import { isSpaFallbackPath, mountStaticWeb } from '../src/services/staticWeb'

describe('打包运行配置 resolveRuntimeConfig', () => {
  it('开发模式保持原有默认值，设了 PHOTOMAP_HOME 仍读取工作目录 data', () => {
    const cwd = path.resolve('/tmp/mpm-dev/server')
    const cfg = resolveRuntimeConfig({ PHOTOMAP_HOME: '/tmp/mpm-runtime-only' }, cwd)
    assert.equal(cfg.packaged, false)
    assert.equal(cfg.port, 5175)
    assert.equal(cfg.dataDir, path.resolve(cwd, 'data'))
    assert.equal(cfg.dbPath, path.resolve(cwd, 'data', 'app.sqlite3'))
    assert.equal(cfg.apiUsageDbPath, path.resolve(cwd, 'data', 'api-usage.sqlite3'))
    assert.equal(cfg.exifWorkdir, path.resolve(cwd, 'data', '.exif_workdir'))
    assert.equal(cfg.photosBasePath, path.resolve(cwd, '../test_photos'))
    assert.equal(cfg.webDistDir, '')
  })

  it('开发版版本号取代码旁的 server/package.json，与启动目录无关', () => {
    const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.equal(resolveRuntimeConfig({}, path.resolve('/unrelated/cwd')).version, version)
  })

  it('版本号读不到时留空，不用写死的号顶替', (t) => {
    t.mock.method(fs, 'readFileSync', () => {
      throw new Error('ENOENT')
    })
    assert.equal(resolveRuntimeConfig({}, path.resolve('/unrelated/cwd')).version, '')
  })

  it('打包模式使用独立默认端口、统一数据目录且不默认 ../test_photos', () => {
    const dataDir = path.resolve('/tmp/mpm-custom-data')
    const webDir = path.resolve('/tmp/mpm-app/web')
    const cfg = resolveRuntimeConfig(
      {
        PHOTOMAP_PACKAGED: '1',
        PHOTOMAP_DATA_DIR: dataDir,
        PHOTOMAP_WEB_DIR: webDir,
        PHOTOMAP_APP_VERSION: '0.2.3',
      },
      path.resolve('/unrelated/cwd'),
    )
    assert.equal(cfg.packaged, true)
    assert.equal(cfg.port, 5280)
    assert.equal(cfg.version, '0.2.3')
    assert.equal(cfg.dataDir, dataDir)
    assert.equal(cfg.dbPath, path.join(dataDir, 'app.sqlite3'))
    assert.equal(cfg.apiUsageDbPath, path.join(dataDir, 'api-usage.sqlite3'))
    assert.equal(cfg.thumbsBasePath, path.join(dataDir, 'thumbs'))
    assert.equal(cfg.miniThumbsBasePath, path.join(dataDir, 'mini-thumbs'))
    assert.equal(cfg.previewsBasePath, path.join(dataDir, 'previews'))
    assert.equal(cfg.screenPreviewsBasePath, path.join(dataDir, 'screen-previews'))
    assert.equal(cfg.exifWorkdir, path.join(dataDir, '.exif_workdir'))
    assert.equal(cfg.photosBasePath, '')
    assert.equal(cfg.webDistDir, webDir)
  })

  it('支持 PORT=0（由系统分配空闲端口）与非法端口回退', () => {
    const cwd = path.resolve('/tmp/mpm-dev/server')
    assert.equal(resolveRuntimeConfig({ PHOTOMAP_PACKAGED: '1', PORT: '0' }, cwd).port, 0)
    assert.equal(resolveRuntimeConfig({ PHOTOMAP_PACKAGED: '1', PORT: '99999' }, cwd).port, 5280)
    assert.equal(resolveRuntimeConfig({ PORT: 'abc' }, cwd).port, 5175)
  })
})

describe('静态网页托管与前端路由回退', () => {
  it('区分前端路由与保留的后端前缀', () => {
    assert.equal(isSpaFallbackPath('/'), true)
    assert.equal(isSpaFallbackPath('/gallery'), true)
    assert.equal(isSpaFallbackPath('/albums/12'), true)
    assert.equal(isSpaFallbackPath('/api/photos'), false)
    assert.equal(isSpaFallbackPath('/ws/events'), false)
    assert.equal(isSpaFallbackPath('/thumb/a.webp'), false)
    assert.equal(isSpaFallbackPath('/mini-thumb/a.webp'), false)
    assert.equal(isSpaFallbackPath('/screen/a.jpg'), false)
    assert.equal(isSpaFallbackPath('/preview/a.jpg'), false)
    assert.equal(isSpaFallbackPath('/local-image/C:/a.jpg'), false)
    assert.equal(isSpaFallbackPath('/health'), false)
  })

  it('正确提供静态文件、SPA 回退并让缺失静态资源返回 404', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mpm-static-'))
    try {
      fs.writeFileSync(path.join(tmp, 'index.html'), '<!doctype html><title>MPM</title>', 'utf8')
      fs.mkdirSync(path.join(tmp, 'assets'))
      fs.writeFileSync(path.join(tmp, 'assets', 'app.js'), 'console.log(1)', 'utf8')

      const app = express()
      assert.equal(mountStaticWeb(app, tmp), true)

      const srv = await new Promise<import('node:http').Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s))
      })
      try {
        const port = (srv.address() as import('node:net').AddressInfo).port
        const base = `http://127.0.0.1:${port}`

        const rSpa = await fetch(`${base}/albums/123`)
        assert.equal(rSpa.status, 200)
        assert.equal(rSpa.headers.get('cache-control'), 'no-cache')
        assert.match(await rSpa.text(), /<title>MPM<\/title>/)

        const rJs = await fetch(`${base}/assets/app.js`)
        assert.equal(rJs.status, 200)
        assert.equal(await rJs.text(), 'console.log(1)')

        const rMissAsset = await fetch(`${base}/assets/missing.js`)
        assert.equal(rMissAsset.status, 404)

        const rMissApi = await fetch(`${base}/api/nope`)
        assert.equal(rMissApi.status, 404)
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()))
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'node:test'
import ts from 'typescript'

// 已核对的缓存、临时文件和运行状态清理。精确到调用和次数，不能只放行整个模块。
const internal: Record<string, string[]> = {
  cacheMigration: ['fs.unlinkSync(filePath)', 'tryUnlink(p)', 'fs.renameSync(oldAbs, newAbs)'],
  captureTimeUpgrade: ['fs.renameSync(part, file)', 'fs.rmSync(part, { force: true })'],
  exif: ['unlink(tmp)'],
  cacheFiles: ['fsp.unlink(file)'],
  heicBackfill: ['unlinkCache(previewAbsOf(r.id))'],
  libraries: [
    'unlinkCache(safeJoin(dir, key), 0)',
    'removeCacheFile(PATHS.THUMBS_BASE_PATH, r.thumbnailKey)',
    'removeCacheFile(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey || miniThumbFileName(r.id))',
    'removeCacheFile(PATHS.SCREEN_PREVIEWS_BASE_PATH, r.previewKey)',
    'removeCacheFile(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(r.id))',
  ],
  libraryStorage: ['fsp.unlink(f.absPath)'],
  miniThumbBackfill: ['unlinkCache(safeResolve(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey || miniThumbFileName(r.id)))'],
  raw: ['fsp.rm(tmp, { force: true })'],
  reset: [
    'fsp.unlink(PATHS.DB_PATH + suffix)', 'fsp.rm(thumbPath, { recursive: true, force: true })', 'fsp.unlink(thumbPath)',
    'fsp.rm(path.join(dir, item.name), { recursive: true, force: true })',
    'fsp.rm(itemPath, { recursive: true, force: true })', 'fsp.unlink(itemPath)',
    'fsp.rm(path.join(dir, item.name), { recursive: true, force: true })',
    "fsp.rm(path.join(dataDir, '.exif_workdir'), { recursive: true, force: true })",
  ],
  runtime: ['fs.unlinkSync(runtimeFile())'],
  scan: [
    'fs.rmSync(safeJoin(dir, key), { force: true })', 'fs.unlinkSync(file)',
    'unlink(PATHS.THUMBS_BASE_PATH, r.thumbnailKey)',
    'unlink(PATHS.MINI_THUMBS_BASE_PATH, r.miniThumbnailKey || miniThumbFileName(r.id))',
    'unlink(PATHS.PREVIEWS_BASE_PATH, heicPreviewFileName(r.id))',
  ],
  screenPreview: ['unlinkCache(screenPreviewPath(key), r.previewSize || undefined)', 'fsp.rename(tmp, file)', 'fs.unlinkSync(file)', 'fsp.rm(screenPreviewPath(name), { force: true })'],
  thumbBackfill: ['fsp.rename(tmpThumb, thumbDest)', 'fsp.rename(tmpMini, miniDest)', 'fsp.rename(tmpMini, miniDest)'],
}

it('删除原图只走 recycleBin，其他删除和移动调用仅限已核对的内部文件', () => {
  const repo = fileURLToPath(new URL('../../', import.meta.url))
  const calls: string[] = []
  const method = /^(?:(?:unlink|rm|rmdir|rename)(?:Sync)?|tryUnlink|unlinkCache|removeCacheFile|trashItem)$/
  for (const root of ['server/src', 'server/cli', 'web/src']) {
    for (const entry of readdirSync(path.join(repo, root), { recursive: true, encoding: 'utf8' })) {
      if (!/\.(?:[cm]?[jt]sx?|vue)$/.test(entry)) continue
      const name = root + '/' + entry.replaceAll('\\', '/')
      const text = readFileSync(path.join(repo, name), 'utf8')
      if (name !== 'server/src/services/recycleBin.ts') {
        assert.doesNotMatch(text, /\b(?:IFileOperation|DeleteItems?|DeleteFile[AW]?|SHFileOperation[AW]?|Remove-Item|File\.Delete)\b/i, name)
      }
      if (!/\b(?:(?:unlink|rm|rmdir|rename)(?:Sync)?|tryUnlink|unlinkCache|removeCacheFile|trashItem)\b/.test(text)) continue
      const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
      function visit(n: ts.Node) {
        if (ts.isCallExpression(n)) {
          const fn = n.expression
          const key = ts.isPropertyAccessExpression(fn) ? fn.name.text : ts.isElementAccessExpression(fn)
            ? fn.argumentExpression.getText(source).replace(/['"]/g, '') : fn.getText(source)
          if (method.test(key)) calls.push(name + ': ' + n.getText(source))
        }
        if (ts.isImportSpecifier(n) || ts.isBindingElement(n)) {
          const key = (n.propertyName ?? n.name).getText(source)
          if (key === 'unlinkCache') assert.equal(n.getText(), 'unlinkCache', name)
          else if (method.test(key)) assert.ok(name === 'server/src/services/exif.ts' && n.getText() === 'unlink', name)
        }
        ts.forEachChild(n, visit)
      }
      visit(source)
    }
  }
  const approved = Object.entries(internal).flatMap(([file, list]) => list.map((call) => 'server/src/services/' + file + '.ts: ' + call))
  assert.deepEqual(calls.sort(), approved.sort())
})

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { planRowMode, rowModeConfirm } from '../../web/src/components/library/batchSelection'
import { evictionCopy } from '../../web/src/components/library/previewEviction'
import { keyOf, type LibraryInfo, type PreviewMode } from '../../web/src/components/library/types'

const lib = (name: string, previewMode: PreviewMode = 'eager') =>
  ({ root: `C:/Photos/${name}`, name, previewMode }) as LibraryInfo
const libs = [lib('Alpha'), lib('Beta'), lib('Gamma', 'on-demand')]
const pick = (...i: number[]) => new Set(i.map((n) => keyOf(libs[n])))
const names = (p: ReturnType<typeof planRowMode>) => p?.targets.map((l) => l.name)

describe('批量表点某一行改高像素预览方式', () => {
  it('没有勾选时只改这一行，不确认', () => {
    const p = planRowMode(libs, new Set(), libs[0], 'on-demand')
    assert.deepEqual(names(p), ['Alpha'])
    assert.equal(p!.confirm, false)
  })

  it('这一行没勾选（别的行勾了）、或只勾了这一行，也只改这一行', () => {
    for (const picked of [pick(1, 2), pick(0)]) {
      const p = planRowMode(libs, picked, libs[0], 'on-demand')
      assert.deepEqual(names(p), ['Alpha'])
      assert.equal(p!.confirm, false)
    }
  })

  it('这一行在勾选里且勾了多个：先确认，只算方式会变的图库', () => {
    const p = planRowMode(libs, pick(0, 1, 2), libs[0], 'on-demand')!
    assert.equal(p.confirm, true)
    assert.deepEqual(names(p), ['Alpha', 'Beta'])
    const c = rowModeConfirm(p.targets, 'on-demand', null)
    assert.equal(c.title, '把 2 个图库改成按需？')
    assert.deepEqual(c.paragraphs, ['修改的图库：Alpha、Beta。'])
  })

  it('只做计划不改动任何数据（取消即到此为止）', () => {
    const before = structuredClone(libs)
    const picked = pick(0, 1)
    rowModeConfirm(planRowMode(libs, picked, libs[0], 'on-demand')!.targets, 'on-demand', null)
    assert.deepEqual(libs, before)
    assert.deepEqual(picked, pick(0, 1))
  })

  it('勾选的图库都已是这个方式：什么都不做', () => {
    assert.equal(planRowMode(libs, pick(0, 1), libs[0], 'eager'), null)
  })

  it('还会超出缓存上限时，清理多少并进同一个框', () => {
    const eviction = evictionCopy({ evicted: 4, freedBytes: 40 * 1024 * 1024, limitBytes: 16 * 1024 * 1024 })
    const c = rowModeConfirm([libs[0], libs[1]], 'on-demand', eviction)
    assert.equal(c.title, '把 2 个图库改成按需？')
    assert.equal(c.paragraphs.length, 2)
    assert.match(c.paragraphs[0], /清理约 40\.0 MB/)
    assert.equal(c.danger, true)
  })
})

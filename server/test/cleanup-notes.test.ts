import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cleanupNote, previewCleanupTitle } from '../../web/src/components/library/cleanupNotes'
import { cacheSkipOf } from '../src/services/cacheSkip'
import { isFullChange } from '../../web/src/utils/photoSync'

type Lib = Parameters<typeof cleanupNote>[1][number]

const lib = (previewMode: Lib['previewMode'], disabled: Partial<Lib['disabledFeatures']> = {}) => {
  const disabledFeatures = { 'mini-thumb': false, thumbhash: false, heic: false, geocode: false, ...disabled }
  return { previewMode, disabledFeatures, cacheSkip: cacheSkipOf(previewMode, disabledFeatures) } as Lib
}

describe('清理缓存的确认文字与图库当前的方式一致', () => {
  it('高像素预览：常驻、按需会重新生成；已关闭的不再生成', () => {
    assert.match(cleanupNote('preview', [lib('eager')]), /打开照片时重新生成/)
    assert.equal(cleanupNote('preview', [lib('on-demand')]), cleanupNote('preview', [lib('eager')]))
    const off = cleanupNote('preview', [lib('off')])
    assert.doesNotMatch(off, /重新生成/)
    assert.match(off, /不会再生成.*原图/)
  })

  it('高像素预览：两种图库混在一起，两件事都说', () => {
    const mixed = cleanupNote('preview', [lib('eager'), lib('off')])
    assert.match(mixed, /重新生成/)
    assert.match(mixed, /已关闭.*不再生成.*原图/)
  })

  it('迷你缩略图、占位图：已关闭的图库不说可以补齐', () => {
    for (const kind of ['mini-thumb', 'thumbhash'] as const) {
      const on = lib('eager')
      const off = lib('eager', { [kind]: true })
      assert.match(cleanupNote(kind, [on]), /可随时补齐/)
      assert.doesNotMatch(cleanupNote(kind, [off]), /补齐/)
      assert.match(cleanupNote(kind, [off]), /不会再生成/)
      assert.match(cleanupNote(kind, [on, off]), /可随时补齐.*已关闭的图库不再生成/)
    }
  })

  it('HEIC：已关闭的图库不说会重新转换', () => {
    const off = lib('eager', { heic: true })
    assert.match(cleanupNote('heic', [lib('eager')]), /重新转换或扫描前/)
    assert.doesNotMatch(cleanupNote('heic', [off]), /扫描前/)
    assert.match(cleanupNote('heic', [off]), /已关闭/)
    assert.match(cleanupNote('heic', [lib('eager'), off]), /扫描前.*已关闭的图库需先开启/)
  })

  it('确认框标题：只有用到常驻和按需时才这么说', () => {
    assert.match(previewCleanupTitle([lib('eager'), lib('on-demand')], 'all'), /常驻和按需都会清/)
    assert.equal(previewCleanupTitle([lib('off')], 'all'), '清理 1 个已关闭图库的高像素预览？')
    assert.equal(previewCleanupTitle([lib('eager'), lib('off')], 'all'), '清理全部 2 个图库的高像素预览？')
    assert.equal(previewCleanupTitle([lib('eager')], 'eager'), '清理 1 个常驻图库的高像素预览？')
  })
})

describe('哪些通知要把照片整体重新读取', () => {
  it('整体变化和断线重连要；只改几张地名、相册变化不用', () => {
    assert.equal(isFullChange({ type: 'photos-changed' }), true)
    assert.equal(isFullChange({ type: 'reconnected' }), true)
    assert.equal(isFullChange({ type: 'photos-changed', rev: '1', photos: [] }), false)
    assert.equal(isFullChange({ type: 'albums-changed' }), false)
  })
})

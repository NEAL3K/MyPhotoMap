import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
// 前端共用的计数函数是纯函数（只依赖类型），直接在这里测：关系图节点、卡片顶部、补齐按钮、批量表都从它取数
import {
  batchPlan,
  batchScanPlan,
  cacheBytesOf,
  generatedCount,
  isScannable,
  kindPlanOf,
  libKindStatus,
  ON_DEMAND_OTHER_COLOR,
  ON_DEMAND_SHADES,
  onDemandCachePlan,
  PREVIEW_MODE_COPY,
  previewSplitOf,
  skipNote,
  skipReasonOf,
} from '../../web/src/components/library/libraryCachePlan'
import { cacheSkipOf } from '../src/services/cacheSkip'

type Lib = Parameters<typeof batchPlan>[0][number]
type Sum = Parameters<typeof batchPlan>[1][string]

function lib(root: string, patch: Partial<Lib> = {}): Lib {
  const l = {
    root,
    name: root,
    online: true,
    photoCount: 100,
    totalSize: 0,
    dateFrom: null,
    dateTo: null,
    gpsCount: 0,
    namedCount: 0,
    editedCount: 0,
    placeGroups: 0,
    placeBuckets: [],
    pendingGroups: 0,
    namedGroups: 0,
    previewMode: 'eager',
    disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: false, geocode: false },
    lastScanAt: null,
    covers: [],
    ...patch,
  }
  // 跳过原因按后端同一个函数算，和接口给界面的一样
  return { ...l, cacheSkip: cacheSkipOf(l.previewMode!, l.disabledFeatures!) } as Lib
}

function sum(root: string, patch: Partial<Sum> = {}): Sum {
  return {
    root,
    photoCount: 100,
    thumbDone: 100,
    miniDone: 60,
    thumbhashDone: 40,
    thumbhashBytes: 0,
    heicEligible: 10,
    heicDone: 4,
    previewEligible: 50,
    previewDone: 20,
    previewBytes: 0,
    thumbBlocked: 0,
    miniBlocked: 0,
    thumbhashBlocked: 0,
    heicBlocked: 0,
    previewBlocked: 0,
    ...patch,
  } as Sum
}

describe('关系图节点 / 卡片 / 按钮共用的计数', () => {
  const summaries = { a: sum('a'), b: sum('b'), c: sum('c') }

  it('全部是常驻时，高像素预览按全部图库计数', () => {
    const libs = [lib('a'), lib('b'), lib('c')]
    const p = kindPlanOf('preview', libs, summaries)
    assert.equal(p.total, 150)
    assert.equal(p.done, 60)
    assert.equal(p.fill, 90)
    assert.equal(p.rebuild, 150)
    assert.equal(p.skipped.length, 0)
  })

  it('切换方式后计数立刻变化：按需 / 已关闭的图库不再计入，被跳过的会注明', () => {
    const libs = [lib('a'), lib('b'), lib('c')]
    const before = kindPlanOf('preview', libs, summaries)

    // 把 b 改成「按需」：总数、已有、缺口、重新生成都少掉 b 的那一份
    libs[1] = lib('b', { previewMode: 'on-demand' })
    const mid = kindPlanOf('preview', libs, summaries)
    assert.equal(mid.total, before.total - 50)
    assert.equal(mid.done, before.done - 20)
    assert.equal(mid.fill, before.fill - 30)
    assert.equal(mid.rebuild, before.rebuild - 50)
    assert.deepEqual(mid.skipped.map((s) => [s.reason, s.libs.length]), [['on-demand', 1]])

    // 再把 c 关闭：又少一份，原因分开记
    libs[2] = lib('c', { previewMode: 'off' })
    const after = kindPlanOf('preview', libs, summaries)
    assert.equal(after.total, 50)
    assert.equal(after.fill, 30)
    assert.deepEqual(after.skipped.map((s) => s.reason).sort(), ['off', 'on-demand'])

    // 改回常驻：回到原来的数字
    libs[1] = lib('b')
    libs[2] = lib('c')
    const back = kindPlanOf('preview', libs, summaries)
    assert.equal(back.total, before.total)
    assert.equal(back.fill, before.fill)
  })

  it('已停用的迷你缩略图 / 占位图 / HEIC 不计入，其他类别不受影响', () => {
    const libs = [
      lib('a', { disabledFeatures: { 'mini-thumb': true, thumbhash: false, heic: true, geocode: false } }),
      lib('b'),
      lib('c'),
    ]
    const mini = kindPlanOf('mini-thumb', libs, summaries)
    assert.equal(mini.total, 200)
    assert.equal(mini.done, 120)
    assert.equal(mini.fill, 80)
    assert.deepEqual(mini.skipped.map((s) => [s.reason, s.libs.length]), [['disabled', 1]])

    const heic = kindPlanOf('heic', libs, summaries)
    assert.equal(heic.total, 20)
    assert.equal(heic.fill, 12)

    // 占位图没停用，三个图库都算；缩略图没有开关，永远全算
    assert.equal(kindPlanOf('thumbhash', libs, summaries).total, 300)
    assert.equal(kindPlanOf('thumb', libs, summaries).total, 300)
  })

  it('节点 / 卡片 / 按钮用同一个入口：batchPlan 的每一类与 kindPlanOf 完全一致，补齐合计等于各类之和', () => {
    const libs = [lib('a', { previewMode: 'on-demand' }), lib('b', { disabledFeatures: { 'mini-thumb': true, thumbhash: false, heic: false, geocode: false } }), lib('c')]
    const plan = batchPlan(libs, summaries)
    for (const k of plan.kinds) {
      const one = kindPlanOf(k.key, libs, summaries)
      assert.equal(one.total, k.total)
      assert.equal(one.done, k.done)
      assert.equal(one.fill, k.fill)
      assert.equal(one.rebuild, k.rebuild)
      // 「已完成 X / Y，还差 Z」的 Z 就是补齐按钮上的张数
      assert.equal(k.total - k.done, k.fill)
    }
    assert.equal(plan.fillTotal, plan.kinds.reduce((n, k) => n + k.fill, 0))
  })

  it('skipReasonOf：预览看生成方式，其余三类看停用开关', () => {
    assert.equal(skipReasonOf('preview', lib('a')), null)
    assert.equal(skipReasonOf('preview', lib('a', { previewMode: 'on-demand' })), 'on-demand')
    assert.equal(skipReasonOf('preview', lib('a', { previewMode: 'off' })), 'off')
    assert.equal(skipReasonOf('heic', lib('a', { disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: true, geocode: false } })), 'disabled')
    assert.equal(skipReasonOf('thumb', lib('a')), null)
  })
})

describe('批量表格子 / 卡片明细行共用的单格状态', () => {
  const s = sum('a')

  it('切换方式后，同一格的文字跟着变（常驻 → 按需 → 已关闭），而节点合计同步变化', () => {
    const eager = lib('a')
    const onDemand = lib('a', { previewMode: 'on-demand' })
    const off = lib('a', { previewMode: 'off' })
    assert.deepEqual(libKindStatus('preview', eager, s), { text: '20 / 50', warn: true, muted: false })
    // 按需：仍显示已存张数，但没有缺口提示，节点合计里它不再算
    assert.equal(libKindStatus('preview', onDemand, s).text, '20 / 50')
    assert.equal(libKindStatus('preview', onDemand, s).warn, false)
    assert.equal(kindPlanOf('preview', [eager], { a: s }).total, 50)
    assert.equal(kindPlanOf('preview', [onDemand], { a: s }).total, 0)
    assert.deepEqual(libKindStatus('preview', off, s), { text: '已关闭', warn: false, muted: true })
  })

  it('迷你缩略图 / 占位图 / HEIC：已关闭、完成、差 N 张、没有这类文件', () => {
    const disabled = { 'mini-thumb': true, thumbhash: true, heic: true, geocode: false }
    assert.equal(libKindStatus('mini-thumb', lib('a', { disabledFeatures: disabled }), s).text, '已关闭')
    assert.equal(libKindStatus('mini-thumb', lib('a'), s).text, '差 40 张')
    assert.equal(libKindStatus('thumbhash', lib('a'), s).text, '差 60 张')
    assert.equal(libKindStatus('thumb', lib('a'), s).text, '已完成')
    assert.equal(libKindStatus('heic', lib('a'), sum('a', { heicEligible: 0, heicDone: 0 })).text, '无 HEIC')
    assert.equal(libKindStatus('mini-thumb', lib('a'), undefined).text, '—')
  })

  it('文案常量与跳过说明统一符合 COPY.md 术语', () => {
    assert.equal(PREVIEW_MODE_COPY.eager.label, '常驻')
    assert.equal(PREVIEW_MODE_COPY['on-demand'].label, '按需')
    assert.equal(PREVIEW_MODE_COPY.off.label, '已关闭')
    assert.equal(skipNote('on-demand', 1), '1 个图库为按需，不计入')
    assert.equal(skipNote('off', 2), '2 个图库已关闭，不计入')
    assert.equal(skipNote('disabled', 2), '2 个图库已关闭，不计入')
  })

  it('格子里的「差 N 张」之和等于节点卡片的补齐张数', () => {
    const libs = [lib('a'), lib('b', { disabledFeatures: { 'mini-thumb': true, thumbhash: false, heic: false, geocode: false } })]
    const sums = { a: sum('a'), b: sum('b') }
    const fromCells = libs.reduce((n, l) => n + Number((/差 ([\d,]+) 张/.exec(libKindStatus('mini-thumb', l, sums[l.root as 'a' | 'b']).text) ?? [0, '0'])[1].toString().replace(/,/g, '')), 0)
    assert.equal(fromCells, kindPlanOf('mini-thumb', libs, sums).fill)
  })

  it('generatedCount：停用的图库里已有的文件也算（删除按它判断有没有东西可删）', () => {
    const libs = [lib('a'), lib('b', { previewMode: 'off' })]
    const sums = { a: sum('a'), b: sum('b') }
    assert.equal(generatedCount('preview', libs, sums), 40)
    assert.equal(kindPlanOf('preview', libs, sums).done, 20)
  })
})

describe('按需缓存上限分段计划（单图库与全部图库共用）', () => {
  const MB = 1024 * 1024

  it('只统计按需图库，常驻和已关闭不计入；同一图库在单图库与全部图库里颜色一致', () => {
    const libs = [
      lib('eager1', { previewMode: 'eager' }),
      lib('od1', { previewMode: 'on-demand' }),
      lib('od2', { previewMode: 'on-demand' }),
      lib('off1', { previewMode: 'off' }),
    ]
    const sums = {
      eager1: sum('eager1', { previewBytes: 50 * MB }),
      od1: sum('od1', { previewBytes: 12 * MB }),
      od2: sum('od2', { previewBytes: 30 * MB }),
      off1: sum('off1', { previewBytes: 8 * MB }),
    }
    const all = onDemandCachePlan(libs, sums, undefined, 1024 * MB)
    assert.equal(all.totalBytes, 42 * MB)
    assert.equal(all.freeBytes, (1024 - 42) * MB)
    // 按占用降序：od2 最深橙色，od1 次之
    assert.deepEqual(all.segments.map((s) => s.key), ['od2', 'od1'])
    assert.equal(all.segments[0].color, ON_DEMAND_SHADES[0])
    assert.equal(all.segments[1].color, ON_DEMAND_SHADES[1])

    // 单图库视角看 od1：颜色与全部图库一致，只亮 od1，其他按需为 od2
    const single = onDemandCachePlan(libs, sums, undefined, 1024 * MB, libs[1])
    assert.ok(single.focus)
    assert.equal(single.focus.color, ON_DEMAND_SHADES[1])
    assert.equal(single.focus.bytes, 12 * MB)
    assert.equal(single.focus.otherBytes, 30 * MB)
    assert.deepEqual(single.focus.segments.map((s) => [s.key, s.active]), [['od2', false], ['od1', true]])
  })

  it('超过 6 个按需图库时，尾部合并为「其他 N 个图库」；单图库选中尾部图库仍能高亮自己且同色', () => {
    const sizes = [40, 30, 20, 15, 10, 5, 4, 3]
    const libs = sizes.map((_, i) => lib(`l${i}`, { previewMode: 'on-demand' }))
    const sums = Object.fromEntries(sizes.map((mb, i) => [`l${i}`, sum(`l${i}`, { previewBytes: mb * MB })]))

    const all = onDemandCachePlan(libs, sums, undefined, 1024 * MB)
    assert.equal(all.segments.length, 6)
    assert.equal(all.segments[5].isOther, true)
    assert.equal(all.segments[5].label, '其他 3 个图库')
    assert.equal(all.segments[5].bytes, 12 * MB)
    assert.equal(all.segments[5].color, ON_DEMAND_OTHER_COLOR)

    // 单图库选中 l6（位于「其他 3 个图库」内）：独立亮出 4 MB，颜色与合并段一致，其余 8 MB 灰色
    const single = onDemandCachePlan(libs, sums, undefined, 1024 * MB, libs[6])
    assert.ok(single.focus)
    assert.equal(single.focus.color, ON_DEMAND_OTHER_COLOR)
    assert.equal(single.focus.bytes, 4 * MB)
    assert.equal(single.focus.otherBytes, (127 - 4) * MB)
    const active = single.focus.segments.filter((s) => s.active)
    assert.equal(active.length, 1)
    assert.equal(active[0].key, 'l6')
    assert.equal(active[0].bytes, 4 * MB)
  })

  it('cacheBytesOf：快照有记录时以快照为准（含 0，不回退）；快照缺该图库时回退 maint-summary', () => {
    const l = lib('a', { previewMode: 'on-demand' })
    const sums = { a: sum('a', { previewBytes: 10 * MB, thumbhashBytes: 123 }) }
    assert.equal(cacheBytesOf('preview', l, sums, { a: { screenPreviews: { bytes: 12 * MB } } }), 12 * MB)
    // 快照已有该图库且硬盘确实为 0：直接返回 0，不回退到数据库摘要
    assert.equal(cacheBytesOf('preview', l, sums, { a: { screenPreviews: { bytes: 0 } } }), 0)
    // 快照尚未就绪（缺该图库键）：回退到 maint-summary
    assert.equal(cacheBytesOf('preview', l, sums, {}), 10 * MB)
    assert.equal(cacheBytesOf('preview', l, sums, undefined), 10 * MB)
    // 其他类别
    const st = { a: { thumbs: { bytes: 1 * MB }, miniThumbs: { bytes: 2 * MB }, previews: { bytes: 3 * MB } } }
    assert.equal(cacheBytesOf('thumb', l, sums, st), 1 * MB)
    assert.equal(cacheBytesOf('mini-thumb', l, sums, st), 2 * MB)
    assert.equal(cacheBytesOf('heic', l, sums, st), 3 * MB)
    assert.equal(cacheBytesOf('thumbhash', l, sums, st), 123)
  })

  it('previewSplitOf：常驻、按需、关闭分开统计，总大小 = 常驻 + 按需；切换方式后同步变化', () => {
    const libs = [
      lib('e1', { previewMode: 'eager' }),
      lib('od1', { previewMode: 'on-demand' }),
      lib('off1', { previewMode: 'off' }),
    ]
    const sums = {
      e1: sum('e1', { previewEligible: 100, previewDone: 60 }),
      od1: sum('od1', { previewEligible: 80, previewDone: 15 }),
      off1: sum('off1', { previewEligible: 50, previewDone: 5 }),
    }
    const storage = {
      e1: { screenPreviews: { bytes: 100 * MB } },
      od1: { screenPreviews: { bytes: 20 * MB } },
      off1: { screenPreviews: { bytes: 7 * MB } },
    }
    const s1 = previewSplitOf(libs, sums, storage)
    assert.equal(s1.activeCount, 2)
    assert.equal(s1.eagerDone, 60)
    assert.equal(s1.eagerTotal, 100)
    assert.equal(s1.eagerGapLibs, 1)
    assert.equal(s1.eagerBytes, 100 * MB)
    assert.equal(s1.onDemandDone, 15)
    assert.equal(s1.onDemandBytes, 20 * MB)
    assert.equal(s1.totalBytes, 120 * MB)
    assert.equal(s1.allBytes, 127 * MB)

    // 把 e1 切成按需：常驻清空，按需变成 2 个图库且字节跟着挪过去
    libs[0] = lib('e1', { previewMode: 'on-demand' })
    const s2 = previewSplitOf(libs, sums, storage)
    assert.equal(s2.eagerLibs.length, 0)
    assert.equal(s2.eagerBytes, 0)
    assert.equal(s2.onDemandLibs.length, 2)
    assert.equal(s2.onDemandDone, 75)
    assert.equal(s2.onDemandBytes, 120 * MB)
    assert.equal(s2.totalBytes, 120 * MB)
  })

  it('HEIC heicDone 为 null（快照未就绪）时显示「统计中…」，且不把缺失算成全部', () => {
    const l = lib('a')
    const sums = { a: sum('a', { heicEligible: 10, heicDone: null }) }
    assert.deepEqual(libKindStatus('heic', l, sums.a), { text: '统计中…', warn: false, muted: true })
    const p = kindPlanOf('heic', [l], sums)
    assert.equal(p.counting, true)
    assert.equal(p.fill, 0)
    assert.equal(generatedCount('heic', [l], sums), 0)
  })
})

describe('批量重新扫描筛选与提示（batchScanPlan）', () => {
  const online1 = lib('a', { online: true })
  const online2 = lib('b', { online: true })
  const offline = lib('c', { online: false })
  const orphan = { ...lib('d', { online: false }), root: null } as unknown as Lib

  it('isScannable 排除未归属、离线和正在扫描的图库', () => {
    assert.equal(isScannable(online1, false), true)
    assert.equal(isScannable(online1, true), false)
    assert.equal(isScannable(offline, false), false)
    assert.equal(isScannable(orphan, false), false)
  })

  it('未勾选任何图库时置灰且不显示提示', () => {
    const p = batchScanPlan([], new Set())
    assert.equal(p.disabled, true)
    assert.equal(p.scannable.length, 0)
    assert.equal(p.skippedCount, 0)
    assert.equal(p.disabledTip, '')
    assert.equal(p.skipText, '')
  })

  it('全部可扫描时启用且无跳过说明', () => {
    const p = batchScanPlan([online1, online2], new Set())
    assert.equal(p.disabled, false)
    assert.deepEqual(p.scannable, [online1, online2])
    assert.equal(p.skippedCount, 0)
    assert.equal(p.skipText, '')
  })

  it('混合可扫与离线 / 未归属时跳过不能扫的并显示跳过数量', () => {
    const p = batchScanPlan([online1, offline, orphan], new Set())
    assert.equal(p.disabled, false)
    assert.deepEqual(p.scannable, [online1])
    assert.equal(p.skippedCount, 2)
    assert.equal(p.skipText, '其中 2 个不能扫描，将跳过')
    assert.equal(p.disabledTip, '')
  })

  it('全为离线或未归属时置灰并给出提示', () => {
    const p = batchScanPlan([offline, orphan], new Set())
    assert.equal(p.disabled, true)
    assert.equal(p.scannable.length, 0)
    assert.equal(p.skippedCount, 2)
    assert.equal(p.skipText, '')
    assert.equal(p.disabledTip, '所选图库都不能扫描（离线或未归属）')
  })

  it('正在扫描的图库同样被跳过并区分提示', () => {
    const mixed = batchScanPlan([online1, online2], new Set(['a']))
    assert.equal(mixed.disabled, false)
    assert.deepEqual(mixed.scannable, [online2])
    assert.equal(mixed.skipText, '其中 1 个不能扫描，将跳过')

    const onlyScanning = batchScanPlan([online1], new Set(['a']))
    assert.equal(onlyScanning.disabled, true)
    assert.equal(onlyScanning.disabledTip, '所选图库正在扫描')

    const scanningAndOffline = batchScanPlan([online1, offline], new Set(['a']))
    assert.equal(scanningAndOffline.disabled, true)
    assert.equal(scanningAndOffline.disabledTip, '所选图库都不能扫描（离线、未归属或正在扫描）')
  })
})

describe('缺着但补齐不了的单独显示', () => {
  const libs = [lib('a')]

  it('不算进「差 N 张」，也不进补齐按钮的张数', () => {
    const s = { a: sum('a', { thumbDone: 90, thumbBlocked: 4 }) }
    const p = kindPlanOf('thumb', libs, s)
    assert.deepEqual([p.fill, p.blocked, p.done, p.total], [6, 4, 90, 100])
    assert.equal(libKindStatus('thumb', libs[0], s.a).text, '差 6 张（4 张缺原图）')
  })

  it('只剩补齐不了的：不标黄，按种类写缺原图或缺缩略图', () => {
    const s = sum('a', { thumbDone: 96, thumbBlocked: 4, miniDone: 97, miniBlocked: 3 })
    assert.deepEqual(libKindStatus('thumb', libs[0], s), { text: '4 张缺原图', warn: false, muted: false })
    assert.equal(libKindStatus('mini-thumb', libs[0], s).text, '3 张缺缩略图')
  })

  it('任何一类还没统计完都显示「统计中…」，不当作 0 张', () => {
    const s = sum('a', { thumbDone: null, miniDone: null, thumbhashDone: null, previewDone: null })
    for (const k of ['thumb', 'mini-thumb', 'thumbhash', 'preview'] as const) {
      assert.equal(libKindStatus(k, libs[0], s).text, '统计中…', k)
      assert.equal(kindPlanOf(k, libs, { a: s }).fill, 0, k)
    }
  })
})

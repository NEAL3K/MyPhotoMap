import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
// 前端共用的计数函数是纯函数（只依赖类型），直接在这里测：关系图节点、卡片顶部、补齐按钮、批量表都从它取数
import { batchPlan, generatedCount, kindPlanOf, libKindStatus, PREVIEW_MODE_COPY, skipNote, skipReasonOf } from '../../web/src/components/library/libraryCachePlan'

type Lib = Parameters<typeof batchPlan>[0][number]
type Sum = Parameters<typeof batchPlan>[1][string]

function lib(root: string, patch: Partial<Lib> = {}): Lib {
  return {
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
    pendingGroups: 0,
    namedGroups: 0,
    previewMode: 'eager',
    disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: false, geocode: false },
    lastScanAt: null,
    covers: [],
    ...patch,
  } as Lib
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
    ...patch,
  } as Sum
}

describe('关系图节点 / 卡片 / 按钮共用的计数', () => {
  const summaries = { a: sum('a'), b: sum('b'), c: sum('c') }

  it('全部是提前备好时，高像素预览按全部图库计数', () => {
    const libs = [lib('a'), lib('b'), lib('c')]
    const p = kindPlanOf('preview', libs, summaries)
    assert.equal(p.total, 150)
    assert.equal(p.done, 60)
    assert.equal(p.fill, 90)
    assert.equal(p.rebuild, 150)
    assert.equal(p.skipped.length, 0)
  })

  it('切换方式后计数立刻变化：看时再备 / 已关闭的图库不再计入，被跳过的会注明', () => {
    const libs = [lib('a'), lib('b'), lib('c')]
    const before = kindPlanOf('preview', libs, summaries)

    // 把 b 改成「看时再备」：总数、已有、缺口、重新生成都少掉 b 的那一份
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

    // 改回提前备好：回到原来的数字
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

  it('切换方式后，同一格的文字跟着变（提前备好 → 看时再备 → 已关闭），而节点合计同步变化', () => {
    const eager = lib('a')
    const onDemand = lib('a', { previewMode: 'on-demand' })
    const off = lib('a', { previewMode: 'off' })
    assert.deepEqual(libKindStatus('preview', eager, s), { text: '20 / 50', warn: true, muted: false })
    // 看时再备：仍显示已存张数，但没有缺口提示，节点合计里它不再算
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
    assert.equal(PREVIEW_MODE_COPY.eager.label, '提前备好')
    assert.equal(PREVIEW_MODE_COPY['on-demand'].label, '看时再备')
    assert.equal(PREVIEW_MODE_COPY.off.label, '已关闭')
    assert.equal(skipNote('on-demand', 1), '1 个图库为看时再备，不计入')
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

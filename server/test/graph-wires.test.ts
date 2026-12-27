import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { keyOf } from '../../web/src/components/library/types'
import {
  buildUndoChanges,
  canDragInputPort,
  canDragOutputPort,
  computeWireStates,
  executeChangesAtomically,
  isPreviewParentOff,
  isWireDisconnected,
  planConnect,
  planConnectPartial,
  planDisconnect,
  planLockedPress,
  planRewire,
  readRememberedPreviewModes,
  rememberedPreviewModeOf,
  saveRememberedPreviewModes,
  splitCubicBezier,
  validTargetsFrom,
  FEATURE_LABELS,
  WIRE_BY_TARGET,
  type RememberedPreviewModes,
  type SettingChange,
} from '../../web/src/components/library/graphWires'
import type { LibraryInfo } from '../../web/src/components/library/types'

function lib(root: string, patch: Partial<LibraryInfo> = {}): LibraryInfo {
  return {
    root,
    name: root,
    online: true,
    photoCount: 100,
    totalSize: 1024,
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
  }
}

/** 模拟后端按 changes 改完之后的图库列表 */
function applyChangesToLibs(libs: LibraryInfo[], changes: SettingChange[]): LibraryInfo[] {
  const byKey = new Map(libs.map((l) => [keyOf(l), l]))
  const updated = new Map<string, LibraryInfo>()
  for (const ch of changes) {
    for (const r of ch.roots) {
      const k = keyOf({ root: r })
      const base = updated.get(k) ?? byKey.get(k)
      if (!base) continue
      if (ch.kind === 'feature') {
        updated.set(k, {
          ...base,
          disabledFeatures: { ...base.disabledFeatures, [ch.feature]: ch.disabled },
        })
      } else {
        updated.set(k, { ...base, previewMode: ch.mode })
      }
    }
  }
  return libs.map((l) => updated.get(keyOf(l)) ?? l)
}

describe('computeWireStates：连线状态与黑白球判定', () => {
  it('全部开启时没有黑白球，分支按个数标标签', () => {
    const libs = [
      lib('a', { previewMode: 'eager' }),
      lib('b', { previewMode: 'eager' }),
      lib('c', { previewMode: 'on-demand' }),
    ]
    const w = computeWireStates(libs)
    assert.equal(w.thumb.state, 'locked')
    assert.equal(w.gps.state, 'locked')
    assert.equal(w.heic.state, 'connected')
    assert.equal(w.heic.showHalfBall, false)
    assert.equal(w.preview.state, 'connected')
    assert.equal(w.preview.showHalfBall, false)
    assert.equal(w['preview-eager'].visible, true)
    assert.equal(w['preview-eager'].onCount, 2)
    assert.equal(w['preview-eager'].showBranchCount, true)
    assert.equal(w['preview-on-demand'].onCount, 1)
    assert.equal(w['preview-on-demand'].showBranchCount, true)
  })

  it('单图库时不显示分支个数小标签也不画黑白球', () => {
    const w = computeWireStates([lib('a', { previewMode: 'eager' })])
    assert.equal(w['preview-eager'].visible, true)
    assert.equal(w['preview-eager'].showBranchCount, false)
    assert.equal(w['preview-on-demand'].visible, false)
    assert.equal(w.heic.showHalfBall, false)
  })

  it('部分图库开启时出现黑白球并正确计数', () => {
    const libs = [
      lib('a', { disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: false, geocode: false }, previewMode: 'eager' }),
      lib('b', { disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: true, geocode: false }, previewMode: 'on-demand' }),
      lib('c', { disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: true, geocode: false }, previewMode: 'off' }),
    ]
    const w = computeWireStates(libs)
    assert.equal(w.heic.state, 'partial')
    assert.equal(w.heic.onCount, 1)
    assert.equal(w.heic.total, 3)
    assert.equal(w.heic.showHalfBall, true)
    assert.equal(w.heic.tailDashed, true)
    assert.equal(w.preview.state, 'partial')
    assert.equal(w.preview.onCount, 2)
    assert.equal(w.preview.total, 3)
    assert.equal(w.preview.showHalfBall, true)
    assert.equal(w.preview.tailDashed, true)
    // 分支线不用黑白球，后半段也不变虚线
    assert.equal(w['preview-eager'].showHalfBall, false)
    assert.equal(w['preview-eager'].tailDashed, false)
    assert.equal(w['preview-on-demand'].showHalfBall, false)
    assert.equal(w['preview-on-demand'].tailDashed, false)
  })

  it('多图库全部为常驻时，分支线只标个数且整条线保持实线', () => {
    const libs = Array.from({ length: 8 }, (_, i) => lib(`l${i}`, { previewMode: 'eager' }))
    const w = computeWireStates(libs)
    assert.equal(w['preview-eager'].visible, true)
    assert.equal(w['preview-eager'].onCount, 8)
    assert.equal(w['preview-eager'].showBranchCount, true)
    assert.equal(w['preview-eager'].showHalfBall, false)
    assert.equal(w['preview-eager'].tailDashed, false)
    assert.equal(w['preview-on-demand'].visible, false)
  })

  it('高像素预览全部关闭时，两条分支连线都不画且父级判定为关闭', () => {
    const libs = [lib('a', { previewMode: 'off' }), lib('b', { previewMode: 'off' })]
    const w = computeWireStates(libs)
    assert.equal(w.preview.state, 'disconnected')
    assert.equal(w.preview.visible, false)
    assert.equal(isPreviewParentOff(w), true)
    assert.equal(w['preview-eager'].visible, false)
    assert.equal(w['preview-on-demand'].visible, false)
    assert.equal(isWireDisconnected('preview-eager', w), true)
    assert.equal(isWireDisconnected('preview-on-demand', w), true)
  })

  for (const feature of ['heic', 'mini-thumb', 'thumbhash', 'geocode'] as const) {
    const withFeature = (root: string, disabled: boolean) => {
      const base = lib(root)
      return { ...base, disabledFeatures: { ...base.disabledFeatures, [feature]: disabled } }
    }

    it(`${FEATURE_LABELS[feature]}：全部关闭时不画线，部分开启和全部开启时画线`, () => {
      for (const libs of [[withFeature('a', true)], [withFeature('a', true), withFeature('b', true)]]) {
        const off = computeWireStates(libs)[feature]
        assert.equal(off.visible, false)
        assert.equal(off.state, 'disconnected')
        assert.equal(off.showHalfBall, false)
      }

      const partial = computeWireStates([withFeature('a', false), withFeature('b', true)])[feature]
      assert.equal(partial.visible, true)
      assert.equal(partial.showHalfBall, true)
      assert.equal(partial.tailDashed, true)

      for (const libs of [[withFeature('a', false)], [withFeature('a', false), withFeature('b', false)]]) {
        const on = computeWireStates(libs)[feature]
        assert.equal(on.visible, true)
        assert.equal(on.showHalfBall, false)
        assert.equal(on.tailDashed, false)
      }
    })

    it(`${FEATURE_LABELS[feature]}：关闭后不能从输入圆点拖开，仍能从源节点拖线开启，撤销后线恢复`, () => {
      const libs = [withFeature('a', false), withFeature('b', false)]
      const source = WIRE_BY_TARGET[feature].source
      const plan = planDisconnect(feature, libs)
      assert.equal(plan.type, 'apply')
      if (plan.type !== 'apply') return

      const off = applyChangesToLibs(libs, plan.changes)
      assert.equal(computeWireStates(off)[feature].visible, false)
      assert.equal(canDragInputPort(feature, off), false)
      assert.equal(canDragOutputPort(source, off), true)
      assert.ok(validTargetsFrom(source, off).includes(feature))
      assert.equal(computeWireStates(applyChangesToLibs(off, plan.undoChanges))[feature].visible, true)

      const reconnect = planConnect(source, feature, off, {})
      assert.equal(reconnect.type, 'apply')
      if (reconnect.type !== 'apply') return
      const on = applyChangesToLibs(off, reconnect.changes)
      assert.equal(computeWireStates(on)[feature].state, 'connected')
      assert.equal(computeWireStates(on)[feature].visible, true)
    })
  }
})

describe('planConnect / planConnectPartial / planDisconnect：普通开关', () => {
  it('锁住的线按下时阻断并抖动对应节点', () => {
    assert.deepEqual(planLockedPress('thumb'), { type: 'blocked', reason: 'locked-thumb', shakeNode: 'thumb' })
    assert.deepEqual(planLockedPress('gps'), { type: 'blocked', reason: 'locked-gps', shakeNode: 'gps' })
    assert.deepEqual(planDisconnect('thumb', [lib('a')]), { type: 'blocked', reason: 'locked-thumb', shakeNode: 'thumb' })
  })

  it('断开 HEIC 转换只关开着的图库，并生成精确撤销', () => {
    const libs = [
      lib('a'),
      lib('b', { disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: true, geocode: false } }),
    ]
    const plan = planDisconnect('heic', libs)
    assert.equal(plan.type, 'apply')
    if (plan.type !== 'apply') return
    assert.equal(plan.action, 'disconnect')
    assert.equal(plan.affectedCount, 1)
    assert.deepEqual(plan.changes, [{ kind: 'feature', feature: 'heic', roots: ['a'], disabled: true }])
    assert.deepEqual(plan.undoChanges, [{ kind: 'feature', feature: 'heic', roots: ['a'], disabled: false }])

    const after = applyChangesToLibs(libs, plan.changes)
    assert.equal(after[0].disabledFeatures.heic, true)
    assert.equal(after[1].disabledFeatures.heic, true)
    const undone = applyChangesToLibs(after, plan.undoChanges)
    assert.equal(undone[0].disabledFeatures.heic, false)
    assert.equal(undone[1].disabledFeatures.heic, true)
  })

  it('黑白球拖向目标只打开剩下没开的图库，撤销只恢复那几个', () => {
    const libs = [
      lib('a'),
      lib('b', { disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: true, geocode: false } }),
      lib('c', { disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: true, geocode: false } }),
    ]
    const plan = planConnectPartial('heic', libs, {})
    assert.equal(plan.type, 'apply')
    if (plan.type !== 'apply') return
    assert.equal(plan.action, 'connect-rest')
    assert.equal(plan.affectedCount, 2)
    assert.deepEqual(plan.changes, [{ kind: 'feature', feature: 'heic', roots: ['b', 'c'], disabled: false }])
    assert.deepEqual(plan.undoChanges, [{ kind: 'feature', feature: 'heic', roots: ['b', 'c'], disabled: true }])
  })
})

describe('高像素预览：断开记忆与重连恢复', () => {
  it('断开前记忆各图库原模式，重连按记录恢复（无记录默认按需），撤销完全还原', () => {
    const libs = [
      lib('a', { previewMode: 'eager' }),
      lib('b', { previewMode: 'on-demand' }),
      lib('c', { previewMode: 'off' }),
    ]
    const disc = planDisconnect('preview', libs)
    assert.equal(disc.type, 'apply')
    if (disc.type !== 'apply') return
    assert.equal(disc.affectedCount, 2)
    assert.deepEqual(disc.memoryPatch, { a: 'eager', b: 'on-demand' })
    assert.deepEqual(disc.changes, [{ kind: 'preview-mode', mode: 'off', roots: ['a', 'b'] }])

    const afterDisc = applyChangesToLibs(libs, disc.changes)
    assert.deepEqual(afterDisc.map((l) => l.previewMode), ['off', 'off', 'off'])

    // 撤销断开：恢复各自原本模式
    const undone = applyChangesToLibs(afterDisc, disc.undoChanges)
    assert.deepEqual(undone.map((l) => l.previewMode), ['eager', 'on-demand', 'off'])

    // 重新连上：a->eager, b->on-demand, c 无记录->on-demand
    const memory: RememberedPreviewModes = { ...disc.memoryPatch }
    const reconn = planConnect('orig', 'preview', afterDisc, memory)
    assert.equal(reconn.type, 'apply')
    if (reconn.type !== 'apply') return
    assert.equal(reconn.affectedCount, 3)
    const afterReconn = applyChangesToLibs(afterDisc, reconn.changes)
    assert.deepEqual(afterReconn.map((l) => l.previewMode), ['eager', 'on-demand', 'on-demand'])
  })

  it('localStorage 记忆工具容错读写', () => {
    const bag = new Map<string, string>()
    const fakeStorage = {
      getItem: (k: string) => bag.get(k) ?? null,
      setItem: (k: string, v: string) => { bag.set(k, v) },
    }
    saveRememberedPreviewModes({ a: 'on-demand', b: 'eager' }, fakeStorage)
    const loaded = readRememberedPreviewModes(fakeStorage)
    assert.deepEqual(loaded, { a: 'on-demand', b: 'eager' })
    assert.equal(rememberedPreviewModeOf('a', loaded), 'on-demand')
    assert.equal(rememberedPreviewModeOf('missing', loaded), 'on-demand')
    bag.set('libraryPreviewModeMemory', '{broken json')
    assert.deepEqual(readRememberedPreviewModes(fakeStorage), {})
  })
})

describe('高像素预览分支（常驻 / 按需）拖线与改连', () => {
  it('单个图库切换分支直接 apply，多个图库需先确认', () => {
    const single = [lib('a', { previewMode: 'eager' })]
    const p1 = planConnect('preview', 'preview-on-demand', single, {})
    assert.equal(p1.type, 'apply')
    if (p1.type === 'apply') {
      assert.equal(p1.action, 'switch-branch')
      assert.equal(p1.fromBranch, 'eager')
      assert.equal(p1.toBranch, 'on-demand')
    }

    const multi = [lib('a', { previewMode: 'eager' }), lib('b', { previewMode: 'eager' }), lib('c', { previewMode: 'on-demand' })]
    const p2 = planConnect('preview', 'preview-on-demand', multi, {})
    assert.equal(p2.type, 'confirm-branch')
    if (p2.type === 'confirm-branch') {
      assert.equal(p2.targets.length, 2)
      assert.deepEqual(p2.changes, [{ kind: 'preview-mode', mode: 'on-demand', roots: ['a', 'b'] }])
      assert.deepEqual(p2.undoChanges, [{ kind: 'preview-mode', mode: 'eager', roots: ['a', 'b'] }])
    }
  })

  it('只剩一个分支有图库时禁止断开并提示', () => {
    const onlyEager = [lib('a', { previewMode: 'eager' }), lib('b', { previewMode: 'eager' })]
    assert.deepEqual(planDisconnect('preview-eager', onlyEager), {
      type: 'blocked',
      reason: 'last-preview-branch',
      shakeNode: 'preview-eager',
    })
  })

  it('两个分支都有图库时，断开其中一个分支会把它的图库迁到另一个分支（多图库需确认）', () => {
    const mixed = [lib('a', { previewMode: 'eager' }), lib('b', { previewMode: 'on-demand' })]
    const p = planDisconnect('preview-eager', mixed)
    assert.equal(p.type, 'confirm-branch')
    if (p.type === 'confirm-branch') {
      assert.equal(p.fromBranch, 'eager')
      assert.equal(p.toBranch, 'on-demand')
      assert.deepEqual(p.targets.map((l) => l.root), ['a'])
    }
  })

  it('部分开启时切换分支只动 active 的图库，off 的图库保持不动', () => {
    const libs = [
      lib('a', { previewMode: 'eager' }),
      lib('b', { previewMode: 'off' }),
    ]
    const p = planConnect('preview', 'preview-on-demand', libs, {})
    assert.equal(p.type, 'confirm-branch')
    if (p.type === 'confirm-branch') {
      assert.deepEqual(p.targets.map((l) => l.root), ['a'])
      const after = applyChangesToLibs(libs, p.changes)
      assert.deepEqual(after.map((l) => l.previewMode), ['on-demand', 'off'])
    }
  })

  it('改连：把缩略图→迷你缩略图拖到占位图，同时关迷你、开占位图', () => {
    const libs = [
      lib('a', { disabledFeatures: { 'mini-thumb': false, thumbhash: true, heic: false, geocode: false } }),
    ]
    const valid = validTargetsFrom('thumb', libs, { excludeTarget: 'mini-thumb' })
    assert.deepEqual(valid, ['thumbhash'])

    const p = planRewire('mini-thumb', 'thumbhash', libs, {})
    assert.equal(p.type, 'apply')
    if (p.type !== 'apply') return
    assert.equal(p.action, 'rewire')
    const after = applyChangesToLibs(libs, p.changes)
    assert.equal(after[0].disabledFeatures['mini-thumb'], true)
    assert.equal(after[0].disabledFeatures.thumbhash, false)
    const undone = applyChangesToLibs(after, p.undoChanges)
    assert.equal(undone[0].disabledFeatures['mini-thumb'], false)
    assert.equal(undone[0].disabledFeatures.thumbhash, true)
  })

  it('改连回到原目标为无操作，跨源节点为非法目标', () => {
    const libs = [lib('a')]
    assert.deepEqual(planRewire('heic', 'heic', libs, {}), { type: 'noop' })
    assert.deepEqual(planRewire('heic', 'mini-thumb', libs, {}), { type: 'blocked', reason: 'invalid-target' })
  })
})

describe('executeChangesAtomically：失败自动回滚', () => {
  it('第二批失败时会把第一批成功修改过的图库恢复原样并抛出原错误', async () => {
    const calls: string[] = []
    const changes: SettingChange[] = [
      { kind: 'feature', feature: 'heic', roots: ['a'], disabled: true },
      { kind: 'feature', feature: 'thumbhash', roots: ['b'], disabled: false },
    ]
    const undo: SettingChange[] = [
      { kind: 'feature', feature: 'heic', roots: ['a'], disabled: false },
      { kind: 'feature', feature: 'thumbhash', roots: ['b'], disabled: true },
    ]
    await assert.rejects(
      () =>
        executeChangesAtomically(changes, undo, async (ch) => {
          calls.push(`${ch.kind}:${ch.kind === 'feature' ? `${ch.feature}=${ch.disabled}` : ch.mode}:${ch.roots.join(',')}`)
          if (ch.kind === 'feature' && ch.feature === 'thumbhash' && ch.disabled === false) {
            throw new Error('网络中断')
          }
        }),
      /网络中断/,
    )
    assert.deepEqual(calls, [
      'feature:heic=true:a',
      'feature:thumbhash=false:b',
      'feature:heic=false:a',
    ])
  })
})

describe('splitCubicBezier：黑白球切分', () => {
  it('切点位于曲线中点且两端端点准确匹配', () => {
    const res = splitCubicBezier(100, 200, 300, 200, 0.5)
    assert.equal(res.point.x, 200)
    assert.equal(res.point.y, 200)
    assert.ok(res.first.startsWith('M100 200'))
    assert.ok(res.first.endsWith('200 200'))
    assert.ok(res.second.startsWith('M200 200'))
    assert.ok(res.second.endsWith('300 200'))
  })
})

// 图库根在 Windows 上带大写盘符，图库键是整段小写：匹配图库时必须两边都走同一个键
describe('带大写的路径与未归属图库', () => {
  const roots: (string | null)[] = ['C:/Users/Me/Photos/Test', '//NAS/Share/Trip', '/home/Me/Photos', null]
  const make = () => roots.map((r) => lib(r as string, { root: r, name: r ?? '未归属' }))

  it('改高像素预览方式后界面数据跟着变，撤销能还原', () => {
    const libs = make()
    const changes: SettingChange[] = [{ kind: 'preview-mode', mode: 'on-demand', roots }]
    const undo = buildUndoChanges(libs, changes)
    assert.deepEqual(undo, [{ kind: 'preview-mode', mode: 'eager', roots }])
    const after = applyChangesToLibs(libs, changes)
    assert.deepEqual(after.map((l) => l.previewMode), roots.map(() => 'on-demand'))
    assert.deepEqual(applyChangesToLibs(after, undo), libs)
  })

  it('关闭缓存项后界面数据跟着变，撤销能还原', () => {
    const libs = make()
    const plan = planDisconnect('mini-thumb', libs)
    assert.equal(plan.type, 'apply')
    if (plan.type !== 'apply') return
    const after = applyChangesToLibs(libs, plan.changes)
    assert.ok(after.every((l) => l.disabledFeatures['mini-thumb']))
    assert.deepEqual(applyChangesToLibs(after, plan.undoChanges), libs)
  })

  it('批量修改中途失败时，只把已经改成功的图库改回去', async () => {
    const libs = make()
    libs[1] = { ...libs[1], previewMode: 'on-demand' }
    const changes: SettingChange[] = [
      { kind: 'preview-mode', mode: 'off', roots: [roots[0], roots[1]] },
      { kind: 'preview-mode', mode: 'off', roots: [roots[2]] },
    ]
    const sent: SettingChange[] = []
    await assert.rejects(
      executeChangesAtomically(changes, buildUndoChanges(libs, changes), async (ch) => {
        if (ch.roots.includes(roots[2])) throw new Error('写入失败')
        sent.push(ch)
      }),
      /写入失败/,
    )
    assert.deepEqual(sent.slice(1), [
      { kind: 'preview-mode', mode: 'eager', roots: [roots[0]] },
      { kind: 'preview-mode', mode: 'on-demand', roots: [roots[1]] },
    ])
  })
})

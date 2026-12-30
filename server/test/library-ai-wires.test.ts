import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aiTargetsFrom, aiWireStates, keepLines, planAiWire, readMainLines, saveMainLines,
  type AiPlan, type AiRow, type MainLines,
} from '../../web/src/components/library/aiWires'
import type { AiTask } from '../../web/src/utils/aiApi'

const row = (key: string, ...on: AiTask[]): AiRow => ({ key, root: key.toUpperCase(), on: new Set(on), saved: new Set(on) })
const none = new Set<AiTask>()
const apply = (plan: AiPlan) => {
  assert.equal(plan.type, 'apply')
  return plan as Extract<AiPlan, { type: 'apply' }>
}

test('主线：单独连上不开启任何一项，关掉最后一项还在，拉断时三项一起关闭', () => {
  const off = [row('a')]
  assert.deepEqual(aiTargetsFrom('orig', off, {}), ['ai'])
  const main = apply(planAiWire({ to: 'ai' }, off, {}, none))
  assert.deepEqual(main.changes, [])
  let lines: MainLines = main.lines
  assert.equal(aiWireStates(off, lines).ai.visible, true)
  assert.equal(aiWireStates(off, lines).clip.visible, false)
  assert.deepEqual(aiTargetsFrom('orig', off, lines), [])

  // 没有主线时连上一项，主线跟着连上；这一项拉断以后主线还在
  const on = apply(planAiWire({ to: 'clip' }, off, {}, none))
  assert.deepEqual(on.changes, [{ task: 'clip', roots: ['A'], enabled: true }])
  assert.deepEqual(on.lines, { a: true })
  const cut = apply(planAiWire({ from: 'clip' }, [row('a', 'clip')], on.lines, none))
  assert.deepEqual(cut.changes, [{ task: 'clip', roots: ['A'], enabled: false }])
  assert.equal(aiWireStates(off, cut.lines).ai.visible, true)

  // 不从图上开启的（列表里、自动开启）也记住主线
  lines = keepLines({}, [row('a', 'ocr'), row('b')])
  assert.deepEqual(lines, { a: true })
  assert.equal(keepLines(lines, [row('a', 'ocr')]), lines)

  const all = apply(planAiWire({ from: 'ai' }, [row('a', 'clip', 'ocr'), row('b', 'ocr')], { a: true, b: true, c: true }, none))
  assert.deepEqual(all.changes, [
    { task: 'clip', roots: ['A'], enabled: false },
    { task: 'ocr', roots: ['A', 'B'], enabled: false },
  ])
  assert.deepEqual(all.lines, { c: true }, '范围外的图库不受影响')
  assert.deepEqual(all.undo, [
    { task: 'ocr', roots: ['A', 'B'], enabled: true },
    { task: 'clip', roots: ['A'], enabled: true },
  ], '撤销只恢复原来开着的')
})

test('拉断主线时，还没有模型的项也存成关闭，撤销只恢复原来存为开启的', () => {
  const rows: AiRow[] = [{ ...row('a', 'clip'), saved: new Set<AiTask>(['clip', 'ocr']) }, row('b')]
  const { changes, undo } = apply(planAiWire({ from: 'ai' }, rows, { a: true, b: true }, new Set<AiTask>(['ocr', 'facial-recognition'])))
  assert.deepEqual(changes, [
    { task: 'clip', roots: ['A'], enabled: false },
    { task: 'ocr', roots: ['A'], enabled: false },
  ])
  assert.deepEqual(undo, [
    { task: 'ocr', roots: ['A'], enabled: true },
    { task: 'clip', roots: ['A'], enabled: true },
  ])
})

test('三项：只开一部分时画半圆，连上时只改没开的；没有模型时打开卡片', () => {
  const rows = [row('a', 'clip'), row('b')]
  const { clip, ocr } = aiWireStates(rows, {})
  assert.deepEqual([clip.showHalfBall, clip.onCount, clip.total, ocr.visible], [true, 1, 2, false])
  assert.deepEqual(apply(planAiWire({ to: 'clip' }, rows, {}, none)).changes, [{ task: 'clip', roots: ['B'], enabled: true }])
  assert.deepEqual(planAiWire({ to: 'ocr' }, rows, {}, new Set<AiTask>(['ocr'])), { type: 'open', task: 'ocr' })
  assert.deepEqual(apply(planAiWire({ from: 'clip', to: 'ocr' }, rows, {}, none)).changes, [
    { task: 'ocr', roots: ['A', 'B'], enabled: true },
    { task: 'clip', roots: ['A'], enabled: false },
  ])
})

test('主线存在浏览器里，内容坏了当作没有', () => {
  let saved = ''
  saveMainLines({ a: true }, { setItem: (_, v) => { saved = v } })
  assert.deepEqual(readMainLines({ getItem: () => saved }), { a: true })
  assert.deepEqual(readMainLines({ getItem: () => '{' }), {})
  assert.deepEqual(readMainLines({ getItem: () => null }), {})
})

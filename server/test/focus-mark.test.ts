import assert from 'node:assert/strict'
import { it } from 'node:test'
import { ref } from 'vue'
import { setShowFocusMark, showFocusMark, useFocusMark } from '../../web/src/composables/focusMark'

function setup() {
  const point = ref<{ x: number; y: number } | null>({ x: 0.02, y: 0.97 })
  const focused = ref(false)
  const zoomed = ref(false)
  const state = useFocusMark(point, focused, zoomed)
  function focus() {
    focused.value = true
    zoomed.value = true
  }
  return { ...state, focus, point, focused, zoomed }
}

it('放大区域靠边时仍标在原对焦点，拖动或继续缩放时沿用照片上的比例', () => {
  const { focus, focused, markStyle, point } = setup()
  focus()
  assert.deepEqual(markStyle.value, { left: '2%', top: '97%' })
  focused.value = false
  assert.deepEqual(markStyle.value, { left: '2%', top: '97%' })
  point.value = null
  assert.equal(markStyle.value, null)
})

it('记号默认开启，关掉只隐藏记号，重新开启当场显示', (t) => {
  const { focus, markStyle, fromFocus } = setup()
  assert.equal(showFocusMark.value, true)
  t.after(() => setShowFocusMark(true))
  setShowFocusMark(false)
  focus()
  assert.equal(fromFocus.value, true)
  assert.equal(markStyle.value, null)
  setShowFocusMark(true)
  assert.ok(markStyle.value)
  setShowFocusMark(false)
  assert.equal(markStyle.value, null)
})

it('普通放大不显示记号，还原或翻页重置缩放后不残留', () => {
  const { focus, focused, zoomed, markStyle, point } = setup()
  zoomed.value = true
  assert.equal(markStyle.value, null)
  focus()
  assert.ok(markStyle.value)
  focused.value = false
  zoomed.value = false
  assert.equal(markStyle.value, null)
  point.value = { x: 0.25, y: 0.5 }
  zoomed.value = true
  assert.equal(markStyle.value, null)
  focus()
  assert.deepEqual(markStyle.value, { left: '25%', top: '50%' })
})

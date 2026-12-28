import assert from 'node:assert/strict'
import test from 'node:test'
import { selectionClearance } from '../../web/src/components/gallery/selectionBarLayout'

const gear = { right: 54, height: 38 }

test('批量操作条换行后，齿轮跟随整条栏的高度，末排照片也能滚到齿轮上方', () => {
  const twoRows = selectionClearance({ left: 16, height: 94 }, gear, 24)
  const threeRows = selectionClearance({ left: 16, height: 138 }, gear, 24)
  assert.deepEqual(twoRows, { gearBottom: 130, pageBottom: 184 })
  assert.deepEqual(threeRows, { gearBottom: 174, pageBottom: 228 })
})

test('转到横屏后按实际位置避让，有足够空位就恢复原位', () => {
  assert.equal(selectionClearance({ left: 200, height: 52 }, gear, 24), null)
  assert.equal(selectionClearance({ left: gear.right, height: 52 }, gear, 24), null)
  // 左侧安全区使齿轮右移，底部安全区已经计入操作条的 bottom。
  const insetGear = { ...gear, right: gear.right + 40 }
  assert.deepEqual(selectionClearance({ left: 80, height: 52 }, insetGear, 44), {
    gearBottom: 108, pageBottom: 162,
  })
})

test('浏览器缩放产生不足一像素的相交时仍避让，留白向上取整', () => {
  assert.deepEqual(selectionClearance({ left: 53.75, height: 94.25 }, gear, 24.5), {
    gearBottom: 131, pageBottom: 185,
  })
})

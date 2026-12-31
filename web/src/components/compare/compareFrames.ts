/**
 * 对照两张照片时的缩放与平移。每张的位置 x、y 按画框宽高归一化，z 是倍数，z = 1 时正好放下整张。
 * 同步时两边套用同一个屏幕变换：先按两边画面的公共范围限制倍数，再一起限制位移，
 * 不会因为一边先碰到边缘就错开；两边原有的位移差和倍数之比保持不变。
 */
export type Frame = { x: number; y: number; z: number }

export const FIT: Frame = Object.freeze({ x: 0, y: 0, z: 1 })
/** 至少能放大到这么多倍；照片像素多时可以一直放到 100% */
export const MIN_MAX_ZOOM = 4
/** 双击放大到的倍数 */
export const TOGGLE_ZOOM = 2.4

export type Move = { factor?: number; /** 缩放中心，画框的比例 */ px?: number; py?: number; dx?: number; dy?: number }

export function moveFrames(frames: Frame[], moves: (i: number) => boolean, max: number[], { factor = 1, px = 0.5, py = 0.5, dx = 0, dy = 0 }: Move): Frame[] {
  const chosen = frames.flatMap((f, i) => (moves(i) ? [{ ...f, max: max[i] }] : []))
  if (!chosen.length) return frames
  const range = (axis: 'x' | 'y') => [Math.max(...chosen.map((f) => f[axis])), Math.min(...chosen.map((f) => f[axis] + f.z))]
  const [left, right] = range('x')
  const [top, bottom] = range('y')
  const least = Math.max(1 / (right - left), 1 / (bottom - top))
  const most = Math.min(...chosen.map((f) => f.max / f.z))
  const k = Math.max(least, Math.min(factor, most))
  const shift = (start: number, end: number, to: number) => Math.min(-k * start, Math.max(1 - k * end, to))
  const tx = shift(left, right, dx + px * (1 - k))
  const ty = shift(top, bottom, dy + py * (1 - k))
  return frames.map((f, i) => {
    if (!moves(i)) return f
    const z = k * f.z
    return z <= 1 + 1e-10 ? FIT : { x: k * f.x + tx, y: k * f.y + ty, z }
  })
}

/** 滚轮、按键缩放一步的倍数。单独调整一边时按 5% 一步，方便把两边对到一样大 */
export function zoomStep(direction: number, amount: number, z: number, fine: boolean): number {
  return fine ? 1 + (direction * amount * 0.05) / z : 1.25 ** (direction * amount)
}

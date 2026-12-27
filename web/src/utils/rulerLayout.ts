/** 每栏 8 格，边界为中刻度，正中的长刻度同时决定指针位置。 */
export function rulerLayout(count: number) {
  const step = 8
  const ticks = Array.from({ length: count * step + 1 }, (_, k) => ({
    k,
    left: `${k / (count * step) * 100}%`,
    h: k % step === step / 2 ? '12px' : k % step === 0 ? '8px' : '4px',
  }))
  const centers = Array.from({ length: count }, (_, i) => ticks[i * step + step / 2].left)
  return { ticks, centers }
}

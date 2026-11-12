// 光圈动画是否已播放过（页面生命周期内只在首次进入画廊时播放）
let irisPlayed = false

export function hasIrisPlayed() {
  return irisPlayed
}

// 标记光圈已播放，之后进入画廊直接显示，不再有过渡
export function markIrisPlayed() {
  irisPlayed = true
}

// 最近一张缩略图就绪的时间（performance.now()，0 = 还没有任何缩略图就绪）
let lastThumbReadyAt = 0

// 缩略图解码完成、开始淡入时调用；光圈据此判断首屏是否已稳定
export function noteThumbReady() {
  lastThumbReadyAt = performance.now()
}

// 缩略图是否已“安静”：至少有一张就绪，且最近 quietMs 毫秒内没有新的就绪
export function thumbsSettled(now: number, quietMs: number) {
  return lastThumbReadyAt > 0 && now - lastThumbReadyAt >= quietMs
}

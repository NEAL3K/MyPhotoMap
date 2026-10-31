// 光圈动画是否已播放过（页面生命周期内只在首次进入画廊时播放）
let irisPlayed = false

export function hasIrisPlayed() {
  return irisPlayed
}

// 标记光圈已播放，之后进入画廊直接显示，不再有过渡
export function markIrisPlayed() {
  irisPlayed = true
}

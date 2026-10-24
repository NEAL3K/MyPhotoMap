<template><!-- 无界面：仅对画廊主体做淡入 + 拉近 --></template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted } from 'vue'
import { useMotion } from '../../composables/motion'

const props = defineProps<{ focusTarget?: HTMLElement | null }>()

// 起始放大倍数
const FOCUS_SCALE = 1.04
// 淡入时长（ms）
const FADE_DURATION = 300
// 拉近时长（ms）
const FOCUS_DURATION = 1000
// 拉近缓动（缓出）
const FOCUS_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'

const { isLow } = useMotion()

let target: HTMLElement | null = null
let anims: Animation[] = []

function cleanup() {
  anims.forEach((a) => a.cancel())
  anims = []
  if (target) target.style.transformOrigin = ''
}

onMounted(async () => {
  // 父组件的模板引用要等其首次渲染后才有值
  await nextTick()
  const el = props.focusTarget
  if (!el || isLow.value) return
  target = el

  // 以视口中心为缩放原点
  const rect = el.getBoundingClientRect()
  el.style.transformOrigin = `${window.innerWidth / 2 - rect.left}px ${window.innerHeight / 2 - rect.top}px`

  // WAAPI：transform / opacity 跑在合成器上，主线程繁忙时也流畅
  const fade = el.animate(
    [{ opacity: 0 }, { opacity: 1 }],
    { duration: FADE_DURATION, easing: 'ease-out', fill: 'none' },
  )
  const zoom = el.animate(
    [{ transform: `scale(${FOCUS_SCALE})` }, { transform: 'scale(1)' }],
    { duration: FOCUS_DURATION, easing: FOCUS_EASE, fill: 'none' },
  )
  anims = [fade, zoom]

  zoom.finished
    .then(() => { el.style.transformOrigin = '' })
    .catch(() => { /* 被取消时忽略 */ })
})

onBeforeUnmount(cleanup)
</script>

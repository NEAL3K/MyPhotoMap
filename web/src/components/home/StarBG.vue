<template>
  <canvas ref="canvasRef" class="star-canvas"></canvas>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'

// 接收来自父组件的速度因子（0~1）
interface Props {
  speedFactor?: number // 跑马灯速度因子，用于联动控制星空速度
}

const props = withDefaults(defineProps<Props>(), {
  speedFactor: 1
})

const canvasRef = ref<HTMLCanvasElement | null>(null)

// 配置对象
const cfg = {
  numStars: 1000,
  focalLength: 0, // 焦距，在 onMounted 中设置
  mouseInfluence: 0.2, // 鼠标移动影响
  baseSpeed: 2, // 基础移动速度
  speed: 2, // 实际移动速度（会根据 speedFactor 动态调整）
  maxStarSize: 3, // 最大星星大小
  fadeStartZ: 200, // 渐隐开始距离
  fadeEndZ: 100 // 渐隐结束距离
}

// 星星数组及鼠标位置
let stars: Array<{
  x: number
  y: number
  z: number
  o: string
  px: number
  py: number
  pz: number
}> = []

let cx = 0
let cy = 0
let mx = 0
let my = 0

let rafId: number | null = null

// 初始化星星数组
const init = (canvas: HTMLCanvasElement) => {
  cx = canvas.width / 2
  cy = canvas.height / 2

  stars = Array.from({ length: cfg.numStars }, () => {
    const z = Math.random() * canvas.width
    
    // 根据 z 深度计算合理的 x、y 范围
    // z 越大（越远），x、y 应该分布在更大的范围内
    // 这样经过透视投影后，星星在屏幕上才能均匀分布
    const spread = z / cfg.focalLength || 1
    const rangeX = canvas.width * spread
    const rangeY = canvas.height * spread
    
    return {
      x: cx + (Math.random() - 0.5) * rangeX,
      y: cy + (Math.random() - 0.5) * rangeY,
      z: z,
      o: '0.' + Math.floor(Math.random() * 99) + 1, // 随机透明度
      px: 0,
      py: 0,
      pz: 0
    }
  })
}

// 使用透视投影公式：屏幕 = （世界坐标 - 中心） * （焦距 / z） + 中心
const pos = (x: number, y: number, z: number) => {
  const scale = cfg.focalLength / z
  // 设置最小尺寸 1.2，最大尺寸 3，远处的星星不会太小
  const size = Math.min(cfg.maxStarSize, Math.max(1.5, scale))
  return {
    x: (x - cx) * scale + cx,
    y: (y - cy) * scale + cy,
    size
  }
}

// 计算星星透明度，实现平滑淡出效果
const alpha = (z: number) => {
  if (z < cfg.fadeStartZ)
    return Math.max(0, Math.min(1, (z - cfg.fadeEndZ) / (cfg.fadeStartZ - cfg.fadeEndZ)))
  return 1
}

// 更新星星位置
const move = (canvas: HTMLCanvasElement) => {
  stars.forEach((star) => {
    // 保存当前位置用于绘制拖尾
    star.px = star.x
    star.py = star.y
    star.pz = star.z

    // 向观察者移动
    star.z -= cfg.speed

    // 根据鼠标位置调整星星移动
    star.x += (mx * cfg.mouseInfluence) / star.z
    star.y += (my * cfg.mouseInfluence) / star.z

    // 重置视野外的星星 - 使用与初始化相同的分布逻辑
    if (star.z <= cfg.fadeEndZ) {
      star.z = canvas.width
      
      // 根据深度计算分布范围，保持均匀性
      const spread = star.z / cfg.focalLength || 1
      const rangeX = canvas.width * spread
      const rangeY = canvas.height * spread
      
      star.x = cx + (Math.random() - 0.5) * rangeX
      star.y = cy + (Math.random() - 0.5) * rangeY
      star.px = star.x
      star.py = star.y
      star.pz = star.z
    }
  })
}

// 渲染星星和拖尾
const draw = (canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) => {
  // 清空画布
  ctx.fillStyle = 'rgb(0,10,20)'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  // 绘制星星
  stars.forEach((star) => {
    const curr = pos(star.x, star.y, star.z)
    const a = alpha(star.z)

    // 高速时绘制拖尾
    if (cfg.speed > 10) {
      const prev = pos(star.px, star.py, star.pz)
      ctx.beginPath()
      ctx.moveTo(prev.x, prev.y)
      ctx.lineTo(curr.x, curr.y)
      ctx.strokeStyle = `rgba(255,255,255,${0.3 * a})`
      ctx.lineWidth = curr.size
      ctx.stroke()
    }

    // 绘制星点
    ctx.beginPath()
    ctx.arc(curr.x, curr.y, curr.size, 0, Math.PI * 2)
    ctx.fillStyle = `rgba(255,255,255,${parseFloat(star.o) * a})`
    ctx.fill()
  })
}

// 主循环
const loop = () => {
  const canvas = canvasRef.value
  if (!canvas) return

  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // 自适应画布大小
  if (canvas.width !== window.innerWidth || canvas.height !== window.innerHeight) {
    canvas.width = window.innerWidth
    canvas.height = window.innerHeight
    init(canvas)
  }

  move(canvas)
  draw(canvas, ctx)

  rafId = window.requestAnimationFrame(loop)
}

// 鼠标移动事件
const handleMouseMove = (e: MouseEvent) => {
  mx = e.clientX - cx
  my = e.clientY - cy
}

// 滚轮事件控制速度
// const handleWheel = (e: WheelEvent) => {
//   cfg.speed = Math.max(0.1, Math.min(50, cfg.speed + e.deltaY * 0.01))
// }

// 监听跑马灯速度因子变化，同步调整星空移动速度
watch(
  () => props.speedFactor,
  (newFactor) => {
    // 根据跑马灯速度因子动态调整星空速度
    // speedFactor 范围 0~1，映射到星空速度
    // 当跑马灯完全静止(0)时，星空也静止
    // 当跑马灯全速(1)时，星空使用基础速度
    cfg.speed = cfg.baseSpeed * newFactor
  },
  { immediate: true }
)

onMounted(() => {
  const canvas = canvasRef.value
  if (!canvas) return

  // 在调整画布大小前，根据其初始宽度计算焦距，以匹配 HTML 版本的效果
  cfg.focalLength = canvas.width * 2

  // 初始化画布大小和星星
  canvas.width = window.innerWidth
  canvas.height = window.innerHeight
  init(canvas)

  // 启动动画循环
  rafId = window.requestAnimationFrame(loop)

  // 绑定事件
  document.addEventListener('mousemove', handleMouseMove, { passive: true })
  // document.addEventListener('wheel', handleWheel)
})

onUnmounted(() => {
  if (rafId != null) {
    window.cancelAnimationFrame(rafId)
    rafId = null
  }
  document.removeEventListener('mousemove', handleMouseMove)
  // document.removeEventListener('wheel', handleWheel)
})
</script>

<style scoped>
.star-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  z-index: 0;
}
</style>
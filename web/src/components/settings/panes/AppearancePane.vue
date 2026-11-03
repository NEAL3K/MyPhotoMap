<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">外观</span>
      <p class="desc">所有页面统一使用，自动记住</p>
    </div>
    <div class="seg" role="radiogroup" aria-label="日夜模式">
      <button v-for="opt in modeOptions" :key="opt.value" type="button" class="seg-btn" role="radio"
        :class="{ active: colorMode === opt.value }" :aria-checked="colorMode === opt.value"
        :disabled="locked" @click="onModeClick(opt.value, $event)">
        {{ opt.label }}
      </button>
    </div>
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">动效</span>
      <p class="desc">{{ level === 'high' ? '高：完整动画与过渡' : '低：减少动画，更省性能' }}</p>
    </div>
    <div class="seg" role="radiogroup" aria-label="动效等级">
      <button v-for="opt in options" :key="opt.value" type="button" class="seg-btn" role="radio"
        :class="{ active: level === opt.value }" :aria-checked="level === opt.value" @click="setLevel(opt.value)">
        {{ opt.label }}
      </button>
    </div>
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">夜空</span>
      <p class="desc">{{ skyDesc }}</p>
      <p class="note">画廊夜间生效</p>
    </div>
    <div class="seg" role="radiogroup" aria-label="夜空背景">
      <button v-for="opt in skyOptions" :key="opt.value" type="button" class="seg-btn" role="radio"
        :class="{ active: sky === opt.value }" :aria-checked="sky === opt.value" @click="setSky(opt.value)">
        {{ opt.label }}
      </button>
    </div>
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">导航</span>
      <p class="desc">{{ navDesc }}</p>
    </div>
    <div class="seg" role="radiogroup" aria-label="导航风格">
      <button v-for="opt in navOptions" :key="opt.value" type="button" class="seg-btn" role="radio"
        :class="{ active: navStyle === opt.value }" :aria-checked="navStyle === opt.value"
        @click="setNavStyle(opt.value)">
        {{ opt.label }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useMotion, type MotionLevel } from '../../../composables/motion'
import { useColorMode } from '../../../composables/colorMode'
import { useNightSky, type NightSky } from '../../../composables/nightSky'
import { useNavStyle, type NavStyle } from '../../../composables/navStyle'

const { level, setLevel } = useMotion()
const { sky, setSky } = useNightSky()
const { navStyle, setNavStyle } = useNavStyle()
const { value: colorMode, locked, setMode } = useColorMode()

const navOptions: { value: NavStyle; label: string }[] = [
  { value: 'ruler', label: '标尺' },
  { value: 'film', label: '胶片' },
  { value: 'classic', label: '经典' },
]
const navDesc = computed(() => ({
  ruler: '标尺：琥珀指针沿曝光刻度滑到当前页',
  film: '胶片：点一格，胶片推进到片门',
  classic: '经典：文字导航',
})[navStyle.value])

const options: { value: MotionLevel; label: string }[] = [
  { value: 'high', label: '高' },
  { value: 'low', label: '低' },
]

const modeOptions: { value: 'light' | 'dark'; label: string }[] = [
  { value: 'light', label: '日间' },
  { value: 'dark', label: '夜间' },
]

// 以被点击按钮的中心作为圆形揭示动画的起点
function onModeClick(value: 'light' | 'dark', e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  setMode(value, { origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } })
}

const skyDescs: Record<NightSky, string> = {
  nebula: '星云：深空与淡星云',
  milkyway: '银河：斜贯画面的淡银河光带',
}
const skyDesc = computed(() => skyDescs[sky.value])

const skyOptions: { value: NightSky; label: string }[] = [
  { value: 'nebula', label: '星云' },
  { value: 'milkyway', label: '银河' },
]
</script>

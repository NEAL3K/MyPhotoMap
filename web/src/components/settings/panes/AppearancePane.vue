<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">日夜模式</span>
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
      <span class="row-label">夜空</span><HelpTip text="仅在画廊的夜间模式下生效" />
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
    </div>
    <div class="seg" role="radiogroup" aria-label="导航风格">
      <button v-for="opt in navOptions" :key="opt.value" type="button" class="seg-btn" role="radio"
        :class="{ active: navStyle === opt.value }" :aria-checked="navStyle === opt.value"
        @click="setNavStyle(opt.value)">
        {{ opt.label }}
      </button>
    </div>
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">画廊布局</span><HelpTip :text="layoutHelp" />
    </div>
    <div class="seg" role="radiogroup" aria-label="画廊布局">
      <button v-for="opt in layoutOptions" :key="opt.value" type="button" class="seg-btn" role="radio"
        :class="{ active: galleryLayout === opt.value }" :aria-checked="galleryLayout === opt.value"
        @click="setGalleryLayout(opt.value)">
        {{ opt.label }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import HelpTip from '../HelpTip.vue'
import { useMotion, type MotionLevel } from '../../../composables/motion'
import { useColorMode } from '../../../composables/colorMode'
import { useNightSky, type NightSky } from '../../../composables/nightSky'
import { useNavStyle, type NavStyle } from '../../../composables/navStyle'
import { useGalleryLayout, type GalleryLayout } from '../../../composables/galleryLayout'

const { level, setLevel } = useMotion()
const { sky, setSky } = useNightSky()
const { navStyle, setNavStyle } = useNavStyle()
const { galleryLayout, setGalleryLayout } = useGalleryLayout()

const layoutOptions: { value: GalleryLayout; label: string }[] = [
  { value: 'masonry', label: '瀑布流' },
  { value: 'justified', label: '横向排列' },
]

const layoutHelp = [
  '瀑布流：照片分成若干列，依次放入当前最矮的一列，保留每张照片的完整比例',
  '横向排列：每行等高，按拍摄时间从左到右排满整行，行尾略作缩放以对齐两侧',
]
const { value: colorMode, locked, setMode } = useColorMode()

const navOptions: { value: NavStyle; label: string }[] = [
  { value: 'ruler', label: '标尺' },
  { value: 'film', label: '胶片' },
  { value: 'classic', label: '经典' },
]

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

const skyOptions: { value: NightSky; label: string }[] = [
  { value: 'nebula', label: '星云' },
  { value: 'milkyway', label: '银河' },
]
</script>

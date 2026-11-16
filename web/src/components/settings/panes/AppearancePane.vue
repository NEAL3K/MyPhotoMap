<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">日夜模式</span>
    </div>
    <SegmentedControl aria-label="日夜模式" :options="modeOptions" :model-value="colorMode" :disabled="locked"
      @change="onModeClick" />
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">动效</span>
    </div>
    <SegmentedControl aria-label="动效等级" :options="options" :model-value="level" @update:model-value="setLevel" />
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">夜空</span><HelpTip text="仅在画廊的夜间模式下生效" />
    </div>
    <SegmentedControl aria-label="夜空背景" :options="skyOptions" :model-value="sky" @update:model-value="setSky" />
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">导航</span>
    </div>
    <SegmentedControl aria-label="导航风格" :options="navOptions" :model-value="navStyle"
      @update:model-value="setNavStyle" />
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">画廊布局</span><HelpTip :text="layoutHelp" />
    </div>
    <SegmentedControl aria-label="画廊布局" :options="layoutOptions" :model-value="galleryLayout"
      @update:model-value="setGalleryLayout" />
  </div>
</template>

<script setup lang="ts">
import HelpTip from '../HelpTip.vue'
import SegmentedControl from '../SegmentedControl.vue'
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

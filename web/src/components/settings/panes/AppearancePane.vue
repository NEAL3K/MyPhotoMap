<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">日夜模式</span><HelpTip :text="autoHelp" />
    </div>
    <SegmentedControl aria-label="日夜模式" :options="modeOptions" :model-value="dayNight" :disabled="locked"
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
  <div class="row row-block">
    <div class="row-text">
      <span class="row-label">退出看图</span>
    </div>
    <div class="sub-rows">
      <div class="sub-row">
        <span class="sub-label">画廊</span>
        <SegmentedControl aria-label="画廊退出看图" :options="exitOptions" :model-value="galleryExitBehavior"
          @update:model-value="setGalleryExitBehavior" />
      </div>
      <div class="sub-row">
        <span class="sub-label">相册</span>
        <SegmentedControl aria-label="相册退出看图" :options="exitOptions" :model-value="albumExitBehavior"
          @update:model-value="setAlbumExitBehavior" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import HelpTip from '../HelpTip.vue'
import SegmentedControl from '../SegmentedControl.vue'
import { useMotion, type MotionLevel } from '../../../composables/motion'
import { useColorMode } from '../../../composables/colorMode'
import { DAY_START_HOUR, NIGHT_START_HOUR, type DayNightSetting } from '../../../utils/dayNight'
import { useNightSky, type NightSky } from '../../../composables/nightSky'
import { useNavStyle, type NavStyle } from '../../../composables/navStyle'
import { useViewerExit, type ViewerExitBehavior } from '../../../composables/viewerExit'

const { level, setLevel } = useMotion()
const { sky, setSky } = useNightSky()
const { navStyle, setNavStyle } = useNavStyle()
const { setting: dayNight, locked, setDayNight } = useColorMode()
const { galleryExitBehavior, setGalleryExitBehavior, albumExitBehavior, setAlbumExitBehavior } = useViewerExit()

const exitOptions: { value: ViewerExitBehavior; label: string }[] = [
  { value: 'follow', label: '定位当前' },
  { value: 'stay', label: '保持原位' },
]

const navOptions: { value: NavStyle; label: string }[] = [
  { value: 'ruler', label: '标尺' },
  { value: 'film', label: '胶片' },
  { value: 'classic', label: '经典' },
]

const options: { value: MotionLevel; label: string }[] = [
  { value: 'high', label: '高' },
  { value: 'low', label: '低' },
]

const autoHelp = `自动：按电脑时间，${DAY_START_HOUR}:00～${NIGHT_START_HOUR}:00 为日间，其余时间为夜间`

const modeOptions: { value: DayNightSetting; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'light', label: '日间' },
  { value: 'dark', label: '夜间' },
]

// 以被点击按钮的中心作为圆形揭示动画的起点
function onModeClick(value: DayNightSetting, e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  setDayNight(value, { origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } })
}

const skyOptions: { value: NightSky; label: string }[] = [
  { value: 'nebula', label: '星云' },
  { value: 'milkyway', label: '银河' },
]
</script>

<style scoped>
.sub-rows {
  margin-top: 10px;
  padding-left: 14px;
  border-left: 2px solid var(--ui-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.sub-label {
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  color: var(--ui-text-toned);
}
</style>

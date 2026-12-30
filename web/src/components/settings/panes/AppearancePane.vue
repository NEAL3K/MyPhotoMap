<template>
  <div class="row">
    <div class="row-text">
      <span class="row-label">{{ ui('日夜模式') }}</span>
    </div>
    <SegmentedControl :aria-label="ui('日夜模式')" :options="modeOptions" :model-value="dayNight" :disabled="locked"
      @change="onModeClick" />
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">{{ ui('动效') }}</span>
    </div>
    <SegmentedControl :aria-label="ui('动效等级')" :options="options" :model-value="level" @update:model-value="setLevel" />
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">{{ ui('夜空') }}</span><HelpTip :text="ui('仅在垃圾桶的夜间模式下生效')" />
    </div>
    <SegmentedControl :aria-label="ui('夜空背景')" :options="skyOptions" :model-value="sky" @update:model-value="setSky" />
  </div>
  <div class="row">
    <div class="row-text">
      <span class="row-label">{{ ui('导航') }}</span>
    </div>
    <SegmentedControl :aria-label="ui('导航风格')" :options="navOptions" :model-value="navStyle"
      @update:model-value="setNavStyle" />
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
import HelpTip from '../HelpTip.vue'
import SegmentedControl from '../SegmentedControl.vue'
import { useMotion, type MotionLevel } from '../../../composables/motion'
import { useColorMode } from '../../../composables/colorMode'
import type { DayNightSetting } from '../../../utils/dayNight'
import { useNightSky, type NightSky } from '../../../composables/nightSky'
import { useNavStyle, type NavStyle } from '../../../composables/navStyle'

const { level, setLevel } = useMotion()
const { sky, setSky } = useNightSky()
const { navStyle, setNavStyle } = useNavStyle()
const { setting: dayNight, locked, setDayNight } = useColorMode()
const navOptions: { value: NavStyle; label: string }[] = [
  { value: 'ruler', get label() { return ui('标尺') } },
  { value: 'film', get label() { return ui('胶片') } },
  { value: 'classic', get label() { return ui('经典') } },
]

const options: { value: MotionLevel; label: string }[] = [
  { value: 'high', get label() { return ui('高') } },
  { value: 'low', get label() { return ui('低') } },
]

const modeOptions: { value: DayNightSetting; label: string }[] = [
  { value: 'system', get label() { return ui('跟随系统') } },
  { value: 'light', get label() { return ui('日间') } },
  { value: 'dark', get label() { return ui('夜间') } },
]

// 以被点击按钮的中心作为圆形揭示动画的起点
function onModeClick(value: DayNightSetting, e: MouseEvent) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  setDayNight(value, { origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } })
}

const skyOptions: { value: NightSky; label: string }[] = [
  { value: 'nebula', get label() { return ui('星云') } },
  { value: 'milkyway', get label() { return ui('银河') } },
]
</script>

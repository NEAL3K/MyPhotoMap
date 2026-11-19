<template>
  <div ref="rootRef" class="seg" role="radiogroup">
    <!-- 独立的选中滑块：位置与宽度由选中按钮量出，切换时滑动过去 -->
    <span class="seg-thumb" :class="{ 'is-on': placed, 'is-anim': animated, 'is-disabled': activeDisabled }"
      :style="thumbStyle" aria-hidden="true"></span>
    <button v-for="opt in options" :key="String(opt.value)" type="button" class="seg-btn" role="radio"
      :class="{ active: opt.value === modelValue }" :aria-checked="opt.value === modelValue"
      :disabled="disabled || opt.disabled" @click="onClick(opt, $event)">
      <slot :option="opt">{{ opt.label }}</slot>
    </button>
  </div>
</template>

<script setup lang="ts" generic="T extends string | number">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import './settings.css'

export interface SegmentedOption<V> {
  value: V
  label: string
  disabled?: boolean
}

// 分段按钮：一个带滑块的单选组。aria-label、额外的 class（如 pe-filter）直接写在组件标签上，会落到根元素
const props = defineProps<{
  options: ReadonlyArray<SegmentedOption<T>>
  modelValue: T | null | undefined
  // 整组禁用（如日夜模式切换动画进行中）
  disabled?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: T): void
  // 每次点击都触发（含点已选中项），并带上原始点击事件，供需要点击位置的调用方使用
  (e: 'change', value: T, event: MouseEvent): void
}>()

const rootRef = ref<HTMLElement | null>(null)

// 滑块的几何：相对根元素内边距框，单位 px
const thumb = ref({ x: 0, w: 0, y: 0, h: 0 })
// 是否已落位；找不到选中项、或控件隐藏（宽度为 0）时为 false，此时滑块不显示
const placed = ref(false)
// 本次几何变化是否要滑动：只有用户操作引起的变化才滑动，挂载、尺寸变化、选项增减都瞬间到位
const animated = ref(false)

const thumbStyle = computed(() => ({
  width: `${thumb.value.w}px`,
  height: `${thumb.value.h}px`,
  top: `${thumb.value.y}px`,
  transform: `translateX(${thumb.value.x}px)`,
}))

// 选中项被禁用时，滑块跟着变淡（原先整个按钮含底色一起变淡）
const activeDisabled = computed(() => {
  const o = props.options.find((x) => x.value === props.modelValue)
  return !!(props.disabled || o?.disabled)
})

function measure(animate: boolean) {
  const root = rootRef.value
  if (!root) return
  const idx = props.options.findIndex((o) => o.value === props.modelValue)
  const btn = idx >= 0 ? root.querySelectorAll<HTMLElement>('.seg-btn')[idx] : undefined
  if (!btn || root.offsetWidth === 0) {
    // 没有选中项，或控件还不可见：先隐藏，可见后由 ResizeObserver 再来落位
    placed.value = false
    return
  }
  // 用包围盒量出小数位置，并除以缩放比（对话框打开过渡中根元素可能带 scale），避免与按钮错位
  const rr = root.getBoundingClientRect()
  const br = btn.getBoundingClientRect()
  const scale = rr.width / root.offsetWidth || 1
  animated.value = animate && placed.value
  thumb.value = {
    x: (br.left - rr.left) / scale - root.clientLeft,
    w: br.width / scale,
    y: (br.top - rr.top) / scale - root.clientTop,
    h: br.height / scale,
  }
  placed.value = true
}

// 用户操作引起的选中项变化：滑动过去
watch(() => props.modelValue, () => nextTick(() => measure(true)))

// 选项数量 / 文案变化（如「未完成」出现）：按钮宽度会变，瞬间重新对位，不做滑动
const optionsKey = computed(() => props.options.map((o) => `${String(o.value)}\u0000${o.label}`).join('\u0001'))
watch(optionsKey, () => nextTick(() => measure(false)))

let ro: ResizeObserver | null = null
onMounted(() => {
  measure(false)
  // 容器尺寸变化（窗口缩放、从隐藏变为可见）：瞬间重新对位
  if (typeof ResizeObserver !== 'undefined' && rootRef.value) {
    ro = new ResizeObserver(() => measure(false))
    ro.observe(rootRef.value)
  }
  // 字体加载完成后按钮宽度会变
  document.fonts?.ready.then(() => measure(false))
})
onBeforeUnmount(() => ro?.disconnect())

function onClick(opt: SegmentedOption<T>, e: MouseEvent) {
  emit('update:modelValue', opt.value)
  emit('change', opt.value, e)
}
</script>

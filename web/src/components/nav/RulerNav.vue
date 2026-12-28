<template>
  <nav
    class="ruler-nav"
    :class="{ 'no-anim': !ready, 'is-day': day && !dual, 'is-dual': dual, legible: !day || dual }"
    :aria-label="ui('主导航')"
  >
    <!-- 交互与无障碍层：承载全部点击、悬停、键盘焦点与读屏；
         单层模式下直接承担渲染，双层模式下仅负责交互（文字与刻度由下方两层精确互补裁剪渲染，避免半透明透底与跳变） -->
    <div class="scale">
      <span class="sign l" aria-hidden="true">−</span>
      <span class="sign r" aria-hidden="true">+</span>
      <div class="labels">
        <RouterLink
          v-for="(it, i) in items"
          :key="it.to"
          :to="it.to"
          class="label"
          :class="{ active: i === activeIndex }"
          @mouseenter="hoveredIndex = i"
          @mouseleave="hoveredIndex = null"
        >
          {{ ui(it.label) }}
        </RouterLink>
      </div>
      <div class="ticks" aria-hidden="true">
        <span v-for="t in ticks" :key="t.k" :style="{ left: t.left, height: t.h }"></span>
      </div>
      <!-- 指针：刻度下方的琥珀三角，滑到当前页 -->
      <span v-if="activeIndex >= 0" class="ptr" :style="{ left: ptrLeft }" aria-hidden="true"></span>
    </div>
    <div class="right">
      <slot name="tools" />
    </div>
    <!-- 双层模式（足迹页日间）：
         1) cosmos-layer：宇宙区域浅色标尺，用 evenodd 补集挖空地球区域，零透底
         2) day-layer：地球区域日间深墨色标尺（配极轻浅色晕边），按 dayClipPath 局部显示 -->
    <template v-if="dual">
      <div
        class="cosmos-layer"
        :class="{ 'is-hidden': dayClipPath === 'none' }"
        :style="{ clipPath: cosmosClipPath }"
        aria-hidden="true"
        inert
      >
        <div class="scale">
          <span class="sign l">−</span>
          <span class="sign r">+</span>
          <div class="labels">
            <span
              v-for="(it, i) in items"
              :key="it.to"
              class="label"
              :class="{ active: i === activeIndex, hovered: i === hoveredIndex }"
            >{{ ui(it.label) }}</span>
          </div>
          <div class="ticks">
            <span v-for="t in ticks" :key="t.k" :style="{ left: t.left, height: t.h }"></span>
          </div>
          <span v-if="activeIndex >= 0" class="ptr" :style="{ left: ptrLeft }"></span>
        </div>
      </div>
      <div
        class="day-layer"
        :class="{ 'is-hidden': dayClipPath === 'inset(100%)' }"
        :style="{ clipPath: dayClipPath === 'none' ? undefined : dayClipPath }"
        aria-hidden="true"
        inert
      >
        <div class="scale">
          <span class="sign l">−</span>
          <span class="sign r">+</span>
          <div class="labels">
            <span
              v-for="(it, i) in items"
              :key="it.to"
              class="label"
              :class="{ active: i === activeIndex, hovered: i === hoveredIndex }"
            >{{ ui(it.label) }}</span>
          </div>
          <div class="ticks">
            <span v-for="t in ticks" :key="t.k" :style="{ left: t.left, height: t.h }"></span>
          </div>
          <span v-if="activeIndex >= 0" class="ptr" :style="{ left: ptrLeft }"></span>
        </div>
      </div>
    </template>
  </nav>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { rulerLayout } from '../../utils/rulerLayout'

// day：日间模式改用深色墨与深琥珀
// dayClipPath：日间模式下顶栏背后一部分是宇宙、一部分是地球时传入（足迹页）。
//   此时由 cosmos-layer（宇宙浅色）与 day-layer（地球深色）按互补裁剪贴合地球边缘渲染。
//   'none' 表示整条都在地球上，'inset(100%)' 表示整条都在宇宙里
//
// 所有浅色字的部分（夜间标尺、卫星和夜景底图，以及日间双层里宇宙区的 cosmos-layer）都带 legible 加强样式：
//   未选中的文字与刻度提实，并配一圈极轻的暗色晕边（与 day-layer 的浅晕边对称），叠在影像、星空或亮色地图上都看得清。
//   日间深墨色字的部分（单层日间标尺、双层里地球区的 day-layer）与日间双层下的语言按钮保持日间原样
const props = defineProps<{ day?: boolean; dayClipPath?: string | null }>()
const dual = computed(() => !!props.day && props.dayClipPath != null)
const hoveredIndex = ref<number | null>(null)

// 将 polygon(x1px y1px, ...) 转为补集 path(evenodd, "M0 0 H9999 V9999 H0 Z M x1 y1 L ... Z")，
// 让宇宙层在地球区域完全挖空，避免浅色文字/刻度从半透明深色层下透底，且进入全地球态无颜色跳变。
const cosmosClipPath = computed<string | undefined>(() => {
  const clip = props.dayClipPath
  if (!clip || clip === 'inset(100%)' || clip === 'none') return undefined
  if (!clip.startsWith('polygon(') || !clip.endsWith(')')) return undefined
  const body = clip.slice(8, -1).replace(/px/g, '')
  const pts = body.split(',').map(s => s.trim()).filter(Boolean)
  if (pts.length < 3) return undefined
  const sub = `M${pts[0]} L${pts.slice(1).join(' L')} Z`
  return `path(evenodd, "M0 0 H9999 V9999 H0 Z ${sub}")`
})

const items = [
  { to: '/gallery', label: '画廊' },
  { to: '/albums', label: '相册' },
  { to: '/map', label: '足迹' },
] as const

const { ticks, centers } = rulerLayout(items.length)

const route = useRoute()
// 按路径前缀匹配当前页；未匹配时停在第一格，不属于顶栏的页面（meta.nav 为 false）是 -1，哪一格都不标
const activeIndex = computed(() => {
  const i = items.findIndex(it => route.path === it.to || route.path.startsWith(it.to + '/'))
  return i < 0 && route.meta.nav !== false ? 0 : i
})

// 每个页面各自渲染顶栏，切页时本组件会重新挂载：先停在上一页的位置，再滑到当前页
const shownIndex = ref(lastIndex ?? Math.max(0, activeIndex.value))
watch(shownIndex, (i) => { lastIndex = i }, { immediate: true })
watch(activeIndex, (i) => { if (ready.value) move(i) })

const ptrLeft = computed(() => centers[shownIndex.value])

function move(i: number) {
  if (i >= 0) shownIndex.value = i
}

// 挂载那一帧直接就位，下一帧打开过渡，再下一帧滑动
const ready = ref(false)
onMounted(() => requestAnimationFrame(() => {
  ready.value = true
  requestAnimationFrame(() => move(activeIndex.value))
}))
</script>

<script lang="ts">
// 模块级：跨实例记住上一次停留的位置
let lastIndex: number | null = null
</script>

<style scoped>
.ruler-nav {
  /* 夜间 */
  --rn-ink: #f4e6c4;
  --rn-muted: rgba(255, 255, 255, 0.42);
  --rn-line: rgba(255, 255, 255, 0.22);
  --rn-accent: #e0a63a;
  --rn-ease: cubic-bezier(0.2, 0.8, 0.2, 1);
  /* 供插槽里的语言按钮沿用胶片条的变量名 */
  --film-text-active: var(--rn-ink);
  --film-frame: rgba(255, 255, 255, 0.06);
  --film-accent: var(--rn-accent);
  --film-active-fill: rgba(224, 166, 58, 0.16);
  position: fixed;
  top: 0;
  left: 0;
  right: var(--scroll-lock-w, 0px); /* 查看器锁定滚动期间让出滚动条的宽度，见 useScrollLock */
  height: 76px; /* 顶栏高度，与胶片条等高，页面顶部留白沿用；标尺下沿（.scale top + 指针底边）不要超过它 */
  z-index: 20;
  background: transparent;
  /* 透明的全宽条不拦截点击，只有标尺和右侧工具可点，下面的页面内容照常可点 */
  pointer-events: none;
}

.scale,
.right {
  pointer-events: auto;
}

.ruler-nav.is-day,
.ruler-nav.is-dual .right,
.day-layer {
  --rn-ink: #2a2113;
  --rn-muted: rgba(42, 33, 19, 0.56);
  --rn-line: rgba(42, 33, 19, 0.28);
  --rn-accent: #a8741f;
  /* 胶片条变量引用的是声明处的 --rn-*，这里重新声明一次才会跟着换成日间值 */
  --film-text-active: var(--rn-ink);
  --film-accent: var(--rn-accent);
  --film-active-fill: rgba(168, 116, 31, 0.14);
  --film-frame: rgba(255, 255, 255, 0.6);
}

.scale {
  position: absolute;
  left: 50%;
  top: 8px; /* 整组标尺离顶栏顶部的距离，用来上下挪位置 */
  width: min(720px, 72%); /* 标尺宽度：宽屏最大 720px，窄屏占顶栏 72%；决定页面名间距和刻度线长度 */
  height: 60px;
  transform: translateX(-50%);
}

.labels {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  display: grid;
  grid-template-columns: repeat(v-bind("items.length"), 1fr);
}

.label {
  justify-self: center;
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  font-family: var(--font-kaiti);
  font-size: clamp(18px, 2.6vw, 22px); /* 页面名字号：最小值、随窗口变化的值、最大值；宽屏下取最大值 */
  line-height: 1.2;
  letter-spacing: 0.18em; /* 字间距；改动时下一行 padding 同步改成同一个值 */
  padding: 0 8px 0 calc(8px + 0.18em); /* 扩大可点区并补回末尾字距，视觉居中 */
  border-radius: 4px;
  text-decoration: none;
  color: var(--rn-muted);
  transition: color 0.3s ease;
}
@media (max-width: 800px) {
  .ruler-nav:lang(en):has(.right button) .scale {
    left: calc(50% - 40px);
    width: min(72%, calc(100% - 150px));
  }
}

.label:lang(en) {
  letter-spacing: normal;
  padding-inline: 4px;
}

.label:hover,
.label.hovered,
.label.active { color: var(--rn-ink); }
.label:focus-visible {
  outline: 2px solid var(--rn-accent);
  outline-offset: 2px;
}

.ticks {
  position: absolute;
  left: 0;
  right: 0;
  top: 36px; /* 刻度线在文字下方的位置；放大文字时要跟着加大，.sign 与 .ptr 的 top 一并下移 */
  height: 12px; /* 与最长刻度等高 */
  border-top: 1px solid var(--rn-line);
}
.ticks span {
  position: absolute;
  top: 0;
  width: 1px;
  transform: translateX(-50%);
  background: var(--rn-muted);
  opacity: 0.55;
}

.sign {
  position: absolute;
  top: 27px; /* 让 − / + 与刻度线大致对齐 */
  font: 15px ui-monospace, 'Cascadia Mono', Consolas, monospace; /* − / + 字号 */
  color: var(--rn-muted);
}
/* − / + 离刻度两端的距离 */
.sign.l { left: -24px; }
.sign.r { right: -24px; }

/* 指针 */
.ptr {
  position: absolute;
  top: 52px; /* 约等于 .ticks 的 top + 最长刻度 + 2px */
  width: 0;
  height: 0;
  transform: translateX(-50%);
  border-left: 7px solid transparent; /* 三角半宽 */
  border-right: 7px solid transparent; /* 三角半宽 */
  border-bottom: 10px solid var(--rn-accent); /* 三角高度 */
  transition: left 0.42s var(--rn-ease);
}

.no-anim .ptr { transition: none; }

/* —— 双层模式（足迹页日间）—— */
.cosmos-layer,
.day-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.cosmos-layer *,
.day-layer * {
  pointer-events: none;
}
.cosmos-layer.is-hidden,
.day-layer.is-hidden {
  visibility: hidden;
}
/* 深蓝海面上也要清楚：深色字加一圈极轻的浅色晕边 */
.day-layer .label,
.day-layer .sign {
  text-shadow: 0 0 3px rgba(255, 255, 255, 0.55), 0 0 1px rgba(255, 255, 255, 0.7);
}
.day-layer .ticks {
  box-shadow: 0 -1px 2px -1px rgba(255, 255, 255, 0.6);
}
.day-layer .ticks span {
  box-shadow: 0 0 2px rgba(255, 255, 255, 0.6);
}
.day-layer .ptr {
  filter: drop-shadow(0 0 1.5px rgba(255, 255, 255, 0.7));
}
/* 照片底图（卫星影像）：未选中文字与刻度提实，配极轻的暗色晕边；选中态仍是暖白 + 琥珀指针，主次不变 */
/* 加强样式（legible）：作用对象是单层标尺（.scale），以及日间双层里宇宙区的 cosmos-layer；
   日间双层里地球区的 day-layer 自己声明了变量，顶层交互 .scale 的文字是透明的，都不在其内 */
.ruler-nav.legible {
  --rn-muted: rgba(255, 255, 255, 0.74);
  --rn-line: rgba(255, 255, 255, 0.42);
  /* 右侧语言按钮沿用胶片条变量：轻深半透明底，让它立得住（日间双层里 .right 自己声明了日间值，不受影响） */
  --film-frame: rgba(12, 16, 24, 0.46);
}
/* 文字与符号：一道向下 1px 的实边加一圈 1px 的细晕边 */
.ruler-nav.legible:not(.is-dual) > .scale .label,
.ruler-nav.legible:not(.is-dual) > .scale .sign,
.ruler-nav.legible .cosmos-layer .label,
.ruler-nav.legible .cosmos-layer .sign {
  text-shadow: 0 1px 0 rgba(0, 0, 0, 0.65), 0 0 1px rgba(0, 0, 0, 0.85);
}
/* 竖刻度比原来更实，并垫一层同形状的暗色，浅色线条在亮色地图上不会发白发虚 */
.ruler-nav.legible:not(.is-dual) > .scale .ticks span,
.ruler-nav.legible .cosmos-layer .ticks span {
  opacity: 0.85;
  box-shadow: 0 0 0 rgba(0, 0, 0, 0.6);
}
.ruler-nav.legible:not(.is-dual) > .scale .ptr,
.ruler-nav.legible .cosmos-layer .ptr {
  filter: drop-shadow(0 1px 0 rgba(0, 0, 0, 0.6));
}
/* 双层模式下，顶层交互 .scale 只保留点击热区与键盘焦点框，视觉完全交给互补裁剪的 cosmos-layer + day-layer */
.ruler-nav.is-dual > .scale {
  z-index: 2;
}
.ruler-nav.is-dual > .scale .label {
  color: transparent;
  transition: none;
}
.ruler-nav.is-dual > .scale .sign,
.ruler-nav.is-dual > .scale .ticks,
.ruler-nav.is-dual > .scale .ptr {
  visibility: hidden;
}

.right {
  position: absolute;
  top: 0;
  right: 0;
  height: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 12px;
  z-index: 3;
}

:global(html[data-motion='low'] .ruler-nav .ptr) {
  transition: none;
}
:global(html[data-motion='low'] .ruler-nav .label) {
  transition: none;
}
</style>

<template>
  <nav class="ruler-nav" :class="{ 'no-anim': !ready, 'is-day': day }" aria-label="主导航">
    <div class="scale">
      <span class="sign l" aria-hidden="true">−</span>
      <span class="sign r" aria-hidden="true">+</span>
      <div class="labels">
        <RouterLink v-for="(it, i) in items" :key="it.to" :to="it.to" class="label" :class="{ active: i === activeIndex }">
          {{ it.label }}
        </RouterLink>
      </div>
      <div class="ticks" aria-hidden="true">
        <span v-for="t in ticks" :key="t.k" :style="{ left: t.left, height: t.h }"></span>
      </div>
      <!-- 指针：刻度下方的琥珀三角，滑到当前页 -->
      <span class="ptr" :style="{ left: ptrLeft }" aria-hidden="true"></span>
    </div>
    <div class="right">
      <slot name="tools" />
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

// day：日间模式改用深色墨与深琥珀
defineProps<{ day?: boolean }>()

const items = [
  { to: '/gallery', label: '画廊' },
  { to: '/albums', label: '作品集' },
  { to: '/map', label: '足迹' },
  { to: '/celestial', label: '星图' },
]

// 25 个刻度：k%6===3 为长刻度，k%6===0 为中刻度，其余短刻度
const ticks = Array.from({ length: 25 }, (_, k) => ({
  k,
  left: `${(k / 24) * 100}%`,
  // 长 / 中 / 短刻度高度；最长值要与 .ticks 的 height 一致
  h: `${k % 6 === 3 ? 12 : k % 6 === 0 ? 8 : 4}px`,
}))

const route = useRoute()
// 按路径前缀匹配当前页；未匹配时停在第一格
const activeIndex = computed(() => {
  const i = items.findIndex(it => route.path === it.to || route.path.startsWith(it.to + '/'))
  return i < 0 ? 0 : i
})

// 每个页面各自渲染顶栏，切页时本组件会重新挂载：先停在上一页的位置，再滑到当前页
const shownIndex = ref(lastIndex ?? activeIndex.value)
watch(shownIndex, (i) => { lastIndex = i }, { immediate: true })
watch(activeIndex, (i) => { if (ready.value) move(i) })

const ptrLeft = computed(() => `${((shownIndex.value + 0.5) / items.length) * 100}%`)

function move(i: number) {
  shownIndex.value = i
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
  right: 0;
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

.ruler-nav.is-day {
  --rn-ink: #2a2113;
  --rn-muted: rgba(42, 33, 19, 0.5);
  --rn-line: rgba(42, 33, 19, 0.28);
  --rn-accent: #a8741f;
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
  grid-template-columns: repeat(4, 1fr);
}

.label {
  justify-self: center;
  font-family: var(--font-kaiti);
  font-size: clamp(18px, 2.6vw, 22px); /* 页面名字号：最小值、随窗口变化的值、最大值；宽屏下取最大值 */
  letter-spacing: 0.18em; /* 字间距；改动时下一行 padding 同步改成同一个值 */
  padding: 0 0 0 0.18em; /* 补回末尾字距，视觉居中 */
  text-decoration: none;
  color: var(--rn-muted);
  transition: color 0.3s ease;
}
.label.active { color: var(--rn-ink); }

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
  margin-left: -7px; /* 等于三角半宽，保证居中 */
  border-left: 7px solid transparent; /* 三角半宽 */
  border-right: 7px solid transparent; /* 三角半宽 */
  border-bottom: 10px solid var(--rn-accent); /* 三角高度 */
  transition: left 0.42s var(--rn-ease);
}

.no-anim .ptr { transition: none; }

.right {
  position: absolute;
  top: 0;
  right: 0;
  height: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 12px;
}

:global(html[data-motion='low'] .ruler-nav .ptr) {
  transition: none;
}
:global(html[data-motion='low'] .ruler-nav .label) {
  transition: none;
}
</style>

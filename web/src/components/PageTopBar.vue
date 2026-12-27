<template>
  <RulerNav v-if="navStyle === 'ruler'" :day="navDay" :day-clip-path="navDay ? dayClipPath : null">
    <template #tools>
      <button v-if="showLang" class="btn lang-btn lang-btn--film" :class="{ 'lang-btn--legible': !navDay }" :aria-label="languageLabel" @click="toggleLang">
        <span lang="zh" :class="{ 'lang-active': modelLang === 'zh', 'lang-inactive': modelLang !== 'zh' }">中</span>
        <span class="lang-separator">/</span>
        <span lang="en" :class="{ 'lang-active': modelLang === 'en', 'lang-inactive': modelLang !== 'en' }">En</span>
      </button>
    </template>
  </RulerNav>
  <FilmStripNav v-else-if="navStyle === 'film'" :day="navDay">
    <template #tools>
      <button v-if="showLang" class="btn lang-btn lang-btn--film" :aria-label="languageLabel" @click="toggleLang">
        <span lang="zh" :class="{ 'lang-active': modelLang === 'zh', 'lang-inactive': modelLang !== 'zh' }">中</span>
        <span class="lang-separator">/</span>
        <span lang="en" :class="{ 'lang-active': modelLang === 'en', 'lang-inactive': modelLang !== 'en' }">En</span>
      </button>
    </template>
  </FilmStripNav>
  <header v-else class="topbar dark" :class="{ 'topbar--page': variant === 'page', 'is-day': navDay }">
    <h1 class="title-art" :data-text="title">{{ title }}</h1>
    <nav class="nav" :aria-label="ui('主导航')">
      <RouterLink to="/gallery">{{ ui('画廊') }}</RouterLink>
      <RouterLink to="/albums">{{ ui('相册') }}</RouterLink>
      <RouterLink to="/map">{{ ui('足迹') }}</RouterLink>
    </nav>
    <div class="tools">
      <button v-if="showLang" class="btn lang-btn" :class="{ 'btn--day': navDay }" :aria-label="languageLabel" @click="toggleLang">
        <span lang="zh" :class="{ 'lang-active': modelLang === 'zh', 'lang-inactive': modelLang !== 'zh' }">中</span>
        <span class="lang-separator">/</span>
        <span lang="en" :class="{ 'lang-active': modelLang === 'en', 'lang-inactive': modelLang !== 'en' }">En</span>
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../composables/uiText'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import FilmStripNav from './nav/FilmStripNav.vue'
import RulerNav from './nav/RulerNav.vue'
import { useNavStyle } from '../composables/navStyle'

const { navStyle } = useNavStyle()

type MapTheme = 'day' | 'night'
type Lang = 'zh' | 'en'

// showLang：是否显示语言切换按钮（画廊等页面不需要）
// variant：overlay 为覆盖在地图上的默认样式；page 为普通页面使用的毛玻璃顶栏
// cosmos：足迹页的深色背景（卫星、夜景或未配置地图密钥），日间模式也用浅色文字
// dayClipPath：足迹页日间模式下，地球在顶栏里覆盖的区域（clip-path）；曝光标尺只在这块区域显示日间深色，
//   其余仍是宇宙上的浅色。不传则按 mapTheme 整条换色
const props = withDefaults(
  defineProps<{
    title: string
    mapTheme: MapTheme
    lang: Lang
    showLang?: boolean
    variant?: 'overlay' | 'page'
    cosmos?: boolean
    dayClipPath?: string | null
  }>(),
  { showLang: true, variant: 'overlay', cosmos: false, dayClipPath: null },
)
const emit = defineEmits<{
  (e: 'update:mapTheme', v: MapTheme): void
  (e: 'update:lang', v: Lang): void
}>()

const modelMapTheme = computed({ get: () => props.mapTheme, set: v => emit('update:mapTheme', v) })
// 顶栏是否使用日间配色
const navDay = computed(() => props.mapTheme === 'day' && !props.cosmos)
const modelLang = computed({ get: () => props.lang, set: v => emit('update:lang', v) })

const languageLabel = computed(() => isEnglish.value
  ? modelLang.value === 'zh' ? 'Map labels in Chinese. Switch to English' : 'Map labels in English. Switch to Chinese'
  : modelLang.value === 'zh' ? '地图标注为中文，切换为英文' : '地图标注为英文，切换为中文')

const toggleLang = () => {
  modelLang.value = modelLang.value === 'zh' ? 'en' : 'zh'
}

</script>

<style scoped>
.topbar {
  /* 固定在顶部，覆盖在地图之上 */
  position: fixed;
  top: 0;
  left: 0;
  /* 查看器锁定页面滚动期间滚动条消失，右边让出同样的宽度，顶栏不跟着变宽（见 useScrollLock） */
  right: var(--scroll-lock-w, 0px);
  display: flex;
  align-items: center;
  /* 两端对齐：nav 在左，tools 在右 */
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  /* 提供充足高度，避免标题发光被裁切。但不代表实际高度 */
  min-height: 48px;
  color: var(--ui-text);
  /* border-bottom: 1px solid var(--ui-border); */
  /* 更明显的毛玻璃：增加模糊半径并确保背景半透明 */
  /* 回退色，保证有 alpha */
  /* background-color: rgba(255, 255, 255, 0.08); */
  /* 支持时使用变量混合 */
  /* background-color: color-mix(in srgb, var(--ui-bg) 20%, transparent); */
  /* ↓↓↓ 就是这两行的blur控制模糊效果 ↓↓↓ */
  /* backdrop-filter: blur(1px) saturate(120%); */
  /* -webkit-backdrop-filter: blur(px) saturate(120%); */
  /* ↑↑↑ 就是这两行的blur控制模糊效果 ↑↑↑ */
  z-index: 20;
}

/* 默认 overlay 样式是透明的全宽条：不拦截下方地图的点击和拖动，只有导航和右侧工具可点。
   page 变体有毛玻璃底色，看得见，照常拦截 */
.topbar:not(.topbar--page) {
  pointer-events: none;
}

.topbar .nav,
.topbar .tools {
  pointer-events: auto;
}


/* 按钮初始弹出动画 */
@keyframes popIn {
  0% {
    opacity: 0;
    transform: scale(0.5);
  }
  60% {
    transform: scale(1.05); /* 轻微超调，增加弹性感 */
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

/* 动态渐变炫彩 + 霓虹光晕（参考你的样式），并保持居中不裁切 */
@keyframes gradient-flow {
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
}

/* --- 合并标题与光晕的共同样式 --- */
.title-art,
.title-art::before {
  /* 共享的动态渐变背景 */
  color: transparent;
  background-image: linear-gradient(-45deg, #ff007f, #00f2ff, #ff6c00, #4c00ff);
  -webkit-background-clip: text;
  background-clip: text;
  background-size: 300% 300%;
  animation: gradient-flow 10s ease-in-out infinite;
}

.title-art {
  /* 居中方案：绝对铺满 + 网格居中，避免 50%/-50% 的上偏问题 */
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  width: 100%;
  text-align: center;
  pointer-events: none; /* 不遮挡两侧控件点击 */

  /* 字体与排版（不过度限制具体字体，兼容中文） */
  font-size: 36px;
  font-weight: 800;
  letter-spacing: .5px;
  /* 优先使用本机已安装的方正新楷体_GBK，其次常见楷体作为后备 */
  font-family: var(--font-kaiti);
  line-height: 1.1;

  z-index: 1; /* 位于光晕层之上 */
}

.title-art::before {
  /* 复制文字作为光晕层 */
  content: attr(data-text);
  position: absolute;
  inset: 0; /* 覆盖整个标题区域 */
  display: grid;
  place-items: center;
  text-align: center;
  z-index: 0;

  /* 霓虹光晕效果（使用模糊滤镜） */
  filter: blur(12px);
  opacity: 0.8;
}

.nav {
  display: flex;
  gap: 24px; /* 增大间距，让链接更舒展 */
  margin: 0; /* 由 topbar 的 space-between 控制布局 */
  position: relative; /* 保证在标题光晕之上 */
  z-index: 2;
}
.nav, .nav a {
  text-decoration: none;
  color: inherit;
  /* 透明度影响易读性 */
  /* opacity: .9; */

  font-family: var(--font-kaiti);
  font-size: 20px;
}

/* --- 辉光与动效--- */
.nav {
  display: flex;
  gap: 24px; /* 增大间距，让链接更舒展 */
  margin: 0; /* 由 topbar 的 space-between 控制布局 */
  position: relative; /* 保证在标题光晕之上 */
  z-index: 2;
}

/* 穿透 scoped，统一样式与动效 */
.nav :deep(a) {
  position: relative; /* 为下划线动画做准备 */
  display: inline-flex;
  align-items: center;
  gap: 8px; /* 兼容图标+文字 */
  text-decoration: none;
  color: rgba(255, 255, 255, 0.7); /* 未选中时稍暗 */
  /* 与标题一致的楷体族 */
  font-family: var(--font-kaiti);
  font-size: 20px;
  padding: 4px 12px; /* 统一水平内边距，避免激活态引发布局位移 */
  transition: color 0.3s ease, text-shadow 0.3s ease;
  /* 初始弹出动画 */
  animation: popIn 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) backwards;
}

/* 经典顶栏的标题绝对居中。英文导航较长，窄屏让标题占用两侧控件之间的剩余空间。 */
@media (max-width: 900px) {
  .topbar:lang(en) .title-art { position: static; width: auto; order: 1; font-size: 24px; margin: 0; }
  .topbar:lang(en) .title-art::before { display: none; }
  .topbar:lang(en) .tools { order: 2; }
  .topbar:lang(en) .nav { gap: 4px; }
  .topbar:lang(en) .nav :deep(a) { padding-inline: 4px; font-size: 16px; }
}
@media (max-width: 540px) {
  .topbar:lang(en) { gap: 4px; padding-inline: 8px; }
  .topbar:lang(en) .title-art { font-size: 16px; }
  .topbar:lang(en) .lang-btn { padding-inline: 6px; font-size: 16px; }
}

/* 为导航链接设置错列延迟 */
.nav :deep(a:nth-child(1)) { animation-delay: var(--animation-delay-start); }    /* 画廊 */
.nav :deep(a:nth-child(2)) { animation-delay: calc(var(--animation-delay-start) + 0.1s); }    /* 相册 */
.nav :deep(a:nth-child(3)) { animation-delay: calc(var(--animation-delay-start) + 0.15s); }  /* 足迹 */

/* 悬停时的颜色 */
.nav :deep(a:hover) { color: #f6f9cc; }

/* 从中间展开的下划线动画（星轨） */
.nav :deep(a)::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 0;
  height: 1px;
  background-color: #f0e68c; /* 淡金色 */
  transition: width 0.3s ease-in-out;
}

.nav :deep(a:hover)::after {
  width: 100%;
}

/* 为当前被选中的导航链接添加一个沉浸式的微光背景效果 */
.nav :deep(a.router-link-exact-active),
.nav :deep(a.router-link-active) {
  color: #f0e68c;
  /* 金色高亮 */
  text-shadow: 0 0 8px rgba(240, 230, 140, 0.7);
  /* 柔和辉光 */
  background: radial-gradient(circle,
      /* 0.08代表透明度只有8%（很弱），0%表示这个颜色从圆心开始 */
      rgba(240, 230, 140, 0.08) 0%,
      /* 渐变的结束颜色和起始色相同，但透明度是 0，即完全透明。
      70% 表示从圆心到半径 70% 的位置，颜色就完全变为透明了 */
      rgba(240, 230, 140, 0) 70%);
  border-radius: 8px;
  padding: 4px 12px;
  /* 留出背景空间 */
}

.nav :deep(a.router-link-exact-active)::after,
.nav :deep(a.router-link-active)::after {
  width: 100%;
  height: 1px;
  background-color: #f0e68c;
}

.tools {
  display: flex;
  gap: 8px;
  margin-left: 0;
}

/* --- 按钮通用样式 --- */
.btn {
  border: 1px solid var(--ui-border);
  padding: 6px 10px;
  border-radius: 6px;
  background: rgb(from var(--ui-bg-elevated) r g b / 0.8);
  color: var(--ui-text);
  /* 与标题一致的楷体，并放大字号以提升可读性 */
  font-family: var(--font-kaiti);
  font-size: 20px;
  cursor: pointer;
  /* 核心：弹性过渡效果 */
  transition:
    transform 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275),
    background-color 0.2s ease,
    border-color 0.2s ease;
  /* 初始弹出动画（错列延迟） */
  /*只能用backwards（原因未知）。用both会导致hover里的变换无效。用forwards和none会导致cubic-bezier失效 */
  animation: popIn 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) backwards;
}

/* 错列效果 - 主题按钮和语言按钮依次延迟 */
.btn {
  animation-delay: calc(var(--animation-delay-start) + 0.2s);
}

.lang-btn {
  animation-delay: calc(var(--animation-delay-start) + 0.35s);
}

/* --- hover时弹出动画 --- */
.btn:hover:not(:disabled) {
  /* background: rgba(0, 0, 0, 0); */
  background: var(--ui-bg-elevated);
  transform: scale(1.05);
  box-shadow:
  0 0 8px rgba(54, 54, 54, 0.8);
}

/* 点击时缩小的效果 */
.btn:active:not(:disabled) {
  transform: scale(0.95);
  /* 为了让点击反馈更迅速，可以单独为 active 状态设置一个更快的过渡 */
  /* transition-duration: 0.5s; */
}

/* 语言按钮内部元素样式 */
.lang-btn {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* 胶片条模式下的小号语言按钮（深色，与胶片底一致） */
.lang-btn--film {
  font-size: 14px;
  padding: 3px 8px;
  /* 颜色取自胶片条的变量，随日夜配色切换 */
  color: var(--film-text-active);
  background: var(--film-frame);
  border-color: var(--film-accent);
  animation: none;
}

.lang-btn--film:hover:not(:disabled) {
  background: var(--film-active-fill);
  box-shadow: none;
}

.lang-separator {
  opacity: 0.5;
}

.lang-active {
  opacity: 1;
  transition: opacity 0.3s ease;
}

.lang-inactive {
  opacity: 0.3;
  transition: opacity 0.3s ease;
}

/* 暗色曝光标尺上的语言按钮（与标尺的 legible 加强样式配套）：未选中的语言提实，文字配极轻的暗色晕边。
   日间双层标尺里它始终是日间的浅底深字，不套这一组 */
.lang-btn--legible {
  text-shadow: 0 1px 0 rgba(0, 0, 0, 0.65), 0 0 1px rgba(0, 0, 0, 0.85);
}
.lang-btn--legible .lang-inactive {
  opacity: 0.62;
}
.lang-btn--legible .lang-separator {
  opacity: 0.7;
}

/* 日间模式样式 */
.btn.btn--day {
  /* 日间模式下使用浅色方案 */
  /* 按钮背景颜色 */
  background: rgba(255, 255, 255, 0.9); /* 淡淡的灰白色 */
  /* 按钮文字颜色 */
  color: #111827;
  /* 按钮边框颜色 */
  border-color: rgba(255, 255, 255, 0.9);
}

.btn.btn--day:hover:not(:disabled) {
  /* 不透明，完全发光 */
  background: rgb(255, 255, 255);

  /* box-shadow: [inset] <offset-x> <offset-y> <blur-radius> [spread-radius] <color>;
  inset：有就是内阴影（往里发光/凹陷），没有就是外阴影（漂浮感）。
  offset-x / offset-y：阴影在 x/y 方向的位移（px）。
  blur-radius：模糊半径，越大越柔。
  spread-radius（可选）：阴影面积向外(+)/向内(-)扩张的量。 */
  box-shadow:
    0 0 8px rgb(255, 255, 255);
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
  transform: none;
}

/* --- page 变体：用于普通页面（如画廊）的毛玻璃顶栏，不影响默认 overlay 样式 --- */
.topbar--page {
  background: var(--g-bar-bg, rgba(11, 16, 32, 0.6));
  border-bottom: 1px solid var(--g-border, rgba(255, 255, 255, 0.08));
  backdrop-filter: blur(12px) saturate(140%);
  -webkit-backdrop-filter: blur(12px) saturate(140%);
  transition: background-color 0.4s ease, border-color 0.4s ease;
}

/* 日间：导航文字使用深色，强调色使用更深的金色 */
.topbar--page.is-day .nav :deep(a) {
  color: rgba(55, 45, 25, 0.72);
}

.topbar--page.is-day .nav :deep(a:hover) {
  color: #a8812a;
}

.topbar--page.is-day .nav :deep(a)::after {
  background-color: #a8812a;
}

.topbar--page.is-day .nav :deep(a.router-link-exact-active),
.topbar--page.is-day .nav :deep(a.router-link-active) {
  color: #a8812a;
  text-shadow: none;
  background: radial-gradient(circle, rgba(168, 129, 42, 0.12) 0%, rgba(168, 129, 42, 0) 70%);
}

.topbar--page.is-day .nav :deep(a.router-link-exact-active)::after,
.topbar--page.is-day .nav :deep(a.router-link-active)::after {
  background-color: #a8812a;
}

/* --- 低动效：关闭入场动画与标题流动动画，页面变体不使用毛玻璃 --- */
:global(html[data-motion='low'] .topbar .btn),
:global(html[data-motion='low'] .topbar .nav a) {
  animation: none;
}

:global(html[data-motion='low'] .topbar .title-art),
:global(html[data-motion='low'] .topbar .title-art::before) {
  animation: none;
  background-position: 50% 50%;
}

:global(html[data-motion='low'] .topbar.topbar--page) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  background: var(--g-bar-bg-solid, var(--g-bar-bg, rgba(11, 16, 32, 0.92)));
}
</style>

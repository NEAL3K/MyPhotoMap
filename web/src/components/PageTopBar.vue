<template>
  <header class="topbar">
    <h1 class="title-art" :data-text="title">{{ title }}</h1>
    <nav class="nav">
      <RouterLink to="/">画廊</RouterLink>
      <RouterLink to="/map">足迹</RouterLink>
      <RouterLink to="/celestial">星图</RouterLink>
    </nav>
    <div class="tools">
      <select class="select" v-model="modelMapTheme">
        <option value="cosmos">宇宙</option>
        <option value="day">日间</option>
        <option value="night">夜间</option>
      </select>
      <select class="select" v-model="modelLang">
        <option value="zh">中文</option>
        <option value="en">English</option>
      </select>
      <button class="btn" @click="toggle()">{{ colorMode.value === 'dark' ? '夜间' : '日间' }}</button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { useColorMode } from '../composables/colorMode'

type MapTheme = 'cosmos' | 'day' | 'night'
type Lang = 'zh' | 'en'

const props = defineProps<{ title: string; mapTheme: MapTheme; lang: Lang }>()
const emit = defineEmits<{
  (e: 'update:mapTheme', v: MapTheme): void
  (e: 'update:lang', v: Lang): void
}>()

const modelMapTheme = computed({ get: () => props.mapTheme, set: v => emit('update:mapTheme', v) })
const modelLang = computed({ get: () => props.lang, set: v => emit('update:lang', v) })

const colorMode = useColorMode()
const toggle = colorMode.toggle
</script>

<style scoped>
.topbar {
  position: fixed; /* 固定在顶部，覆盖在地图之上 */
  top: 0; left: 0; right: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  min-height: 48px; /* 提供充足高度，避免标题发光被裁切 */
  /* border-bottom: 1px solid var(--ui-border); */
  /* 更明显的毛玻璃：增加模糊半径并确保背景半透明 */
  background-color: rgba(255, 255, 255, 0.08); /* 回退色，保证有 alpha */
  background-color: color-mix(in srgb, var(--ui-bg) 15%, transparent); /* 支持时使用变量混合 */
  /* ↓↓↓ 就是这两行的blur控制模糊效果 ↓↓↓ */
  backdrop-filter: blur(1px) saturate(120%);
  -webkit-backdrop-filter: blur(1px) saturate(120%);
  /* ↑↑↑ 就是这两行的blur控制模糊效果 ↑↑↑ */
  z-index: 20;
}


/* 动态渐变炫彩 + 霓虹光晕（参考你的样式），并保持居中不裁切 */
@keyframes gradient-flow {
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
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
  font-family: 'FZNewKaiTi-GBK', 'FZNewKaiTi_GBK', '方正新楷体_GBK', '方正新楷体',
               'KaiTi', 'STKaiti', 'Kaiti SC', 'Kaiti TC', serif;
  line-height: 1.1;

  /* 文字本身的动态渐变填充 */
  color: transparent;
  background-image: linear-gradient(-45deg, #ff007f, #00f2ff, #ff6c00, #4c00ff);
  -webkit-background-clip: text;
  background-clip: text;
  background-size: 300% 300%;
  animation: gradient-flow 10s ease-in-out infinite;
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

  /* 同步动态渐变 */
  color: transparent;
  background-image: linear-gradient(-45deg, #ff007f, #00f2ff, #ff6c00, #4c00ff);
  -webkit-background-clip: text;
  background-clip: text;
  background-size: 300% 300%;
  animation: gradient-flow 10s ease-in-out infinite;

  /* 霓虹光晕效果（使用模糊滤镜） */
  filter: blur(12px);
  opacity: 0.8;
}

.nav { display: flex; gap: 10px; margin-left: auto; margin-right: 8px; }
.nav, .nav a {
  text-decoration: none;
  color: inherit;
  opacity: .9;
  /* 右侧链接使用与标题一致的楷体族（若本机安装） */
  font-family: 'FZNewKaiTi-GBK', 'FZNewKaiTi_GBK', '方正新楷体_GBK', '方正新楷体',
               'KaiTi', 'STKaiti', 'Kaiti SC', 'Kaiti TC', serif;
  font-size: 20px;
}
.tools { display: flex; gap: 8px; margin-left: 8px; }
.select { 
  border: 1px solid var(--ui-border); padding: 6px 8px; border-radius: 6px; background: var(--ui-bg-elevated); color: var(--ui-text);
  /* 与标题一致的楷体，并放大字号以提升可读性 */
  font-family: 'FZNewKaiTi-GBK', 'FZNewKaiTi_GBK', '方正新楷体_GBK', '方正新楷体',
               'KaiTi', 'STKaiti', 'Kaiti SC', 'Kaiti TC', serif;
  font-size: 20px;
}
.btn { 
  border: 1px solid var(--ui-border); padding: 6px 10px; border-radius: 6px; background: var(--ui-bg-elevated); color: var(--ui-text);
  /* 与标题一致的楷体，并放大字号以提升可读性 */
  font-family: 'FZNewKaiTi-GBK', 'FZNewKaiTi_GBK', '方正新楷体_GBK', '方正新楷体',
               'KaiTi', 'STKaiti', 'Kaiti SC', 'Kaiti TC', serif;
  font-size: 20px;
}
</style>

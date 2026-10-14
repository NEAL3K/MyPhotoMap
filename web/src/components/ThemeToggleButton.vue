<template>
  <button class="btn theme-btn" :class="{ 'btn--day': !isNight, 'is-night': isNight, 'is-disabled': disabled }"
    type="button" :disabled="disabled" :aria-label="label" :title="label" @click="onClick">
    <svg class="icon" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <!-- 太阳光线：夜间收起并旋转 -->
      <g class="rays">
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
      </g>
      <!-- 太阳圆盘 / 月牙：通过遮罩圆的位移变形 -->
      <mask id="theme-moon-mask">
        <rect x="0" y="0" width="24" height="24" fill="#fff" />
        <circle class="moon-cut" cx="24" cy="0" r="6" fill="#000" />
      </mask>
      <circle class="disc" cx="12" cy="12" r="5" mask="url(#theme-moon-mask)" fill="currentColor" stroke="none" />
    </svg>
  </button>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useColorMode } from '../composables/colorMode'

const props = defineProps<{ disabled?: boolean }>()

const colorMode = useColorMode()
const route = useRoute()
const isNight = computed(() => colorMode.value.value === 'dark')
const label = computed(() => (isNight.value ? '切换到日间' : '切换到夜间'))

function onClick(e: MouseEvent) {
  if (props.disabled) return
  // 以按钮中心作为圆形揭示的起点
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  colorMode.toggle({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
}

// 跟随路由默认（无记忆）：/celestial 夜间，/map 日间
function preferredForPath(path: string): 'light' | 'dark' | null {
  if (path === '/celestial') return 'dark'
  if (path === '/map') return 'light'
  return null
}

function alignToRoute(path: string) {
  const pref = preferredForPath(path)
  if (pref && colorMode.value.value !== pref) {
    // 路由驱动的切换一律瞬时完成（并抑制过渡）
    colorMode.setMode(pref, { animate: false })
  }
}

onMounted(() => {
  // 首次加载仅记录标记；首屏与后续导航都瞬时对齐
  if (!sessionStorage.getItem('app-mounted')) sessionStorage.setItem('app-mounted', '1')
  alignToRoute(route.path)
})

watch(() => route.path, alignToRoute)
</script>

<style scoped>
/* 外观复用顶栏 .btn 的规则（通过 :deep 在 PageTopBar 中补充），这里只处理图标本身 */
.theme-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 6px 10px;
}

.icon {
  display: block;
  transition: transform 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275);
}

.rays {
  transform-origin: 12px 12px;
  transition: transform 0.5s ease, opacity 0.35s ease;
}

.disc {
  transform-origin: 12px 12px;
  transition: transform 0.5s ease;
}

.moon-cut {
  transition: transform 0.5s ease;
  transform: translate(0, 0);
}

/* 夜间：光线收起、圆盘放大并被遮罩切出月牙 */
.is-night .rays { opacity: 0; transform: rotate(90deg) scale(0.5); }
.is-night .disc { transform: scale(1.15); }
.is-night .moon-cut { transform: translate(-10px, 9px); }
.is-night .icon { transform: rotate(-30deg); }

.is-disabled {
  opacity: 0.4;
  pointer-events: none;
  cursor: not-allowed;
}

/* 低动效：只切换，不做形变动画 */
:global(html[data-motion='low'] .theme-btn .icon),
:global(html[data-motion='low'] .theme-btn .rays),
:global(html[data-motion='low'] .theme-btn .disc),
:global(html[data-motion='low'] .theme-btn .moon-cut) {
  transition: none;
}
</style>

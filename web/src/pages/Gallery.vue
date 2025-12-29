<template>
  <div class="page">
    <header class="topbar">
      <h1>MyPhotoMap</h1>
      <nav class="nav">
        <RouterLink to="/home2">首页</RouterLink>
        <RouterLink to="/gallery">画廊</RouterLink>
        <RouterLink to="/map">地图</RouterLink>
        <RouterLink to="/celestial">星图</RouterLink>
      </nav>
      <button class="btn" @click="toggle()">{{ currentMode === 'dark' ? '夜间' : '日间' }}</button>
      <button class="btn" @click="refresh" :disabled="loading">{{ loading ? '加载中…' : '刷新' }}</button>
    </header>
    <main :class="{ 'layout-ready': layoutReady }">
      <div v-if="error" class="error">{{ error }}</div>
      <MasonryWall :items="photos" :ssr-columns="4" :column-width="250" :gap="12" @redraw="onLayoutReady">
        <template #default="{ item: p, index }">
          <a class="card" :class="{ 'card-visible': layoutReady }" :style="{ '--card-index': index }"
            :href="p.originalUrl" target="_blank" rel="noreferrer" :title="p.title">
            <!-- 图片容器：使用 aspect-ratio 保持占位框高度 -->
            <div class="img-container"
              :style="{ aspectRatio: p.aspectRatio || (p.width && p.height ? p.width / p.height : 4 / 3) }">
              <LazyImage :src="p.thumbnailUrl" :alt="p.title || ''" class="lazy-img" />
            </div>
            <div class="meta">
              <div class="title">{{ p.title }}</div>
              <div class="date">{{ formatDate(p.dateTaken) }}</div>
            </div>
          </a>
        </template>
      </MasonryWall>
    </main>
  </div>
</template>

<script setup lang="ts">
import { onMounted, computed, ref, watch, defineComponent, h, onUnmounted } from 'vue'
import { RouterLink } from 'vue-router'
import MasonryWall from '@yeger/vue-masonry-wall'
import { usePhotosStore } from '../stores/photos'
import { useColorMode } from '../composables/colorMode'

// 全局状态：是否允许加载图片（基于滚动速度）
const canLoadImages = ref(true)
let scrollTimeout: number | null = null
let lastScrollY = 0
let lastScrollTime = Date.now()
const SCROLL_VELOCITY_THRESHOLD = 1000 // 滚动速度阈值（像素/秒）

// 滚动事件处理
const handleScroll = () => {
  const currentScrollY = window.scrollY
  const currentTime = Date.now()
  const timeDelta = currentTime - lastScrollTime
  const scrollDelta = Math.abs(currentScrollY - lastScrollY)

  // 计算滚动速度（像素/秒）
  const velocity = timeDelta > 0 ? (scrollDelta / timeDelta) * 1000 : 0

  // 如果滚动速度超过阈值，暂停加载
  if (velocity > SCROLL_VELOCITY_THRESHOLD) {
    canLoadImages.value = false
  }

  lastScrollY = currentScrollY
  lastScrollTime = currentTime

  // 清除之前的定时器
  if (scrollTimeout !== null) {
    clearTimeout(scrollTimeout)
  }

  // 滚动停止 300ms 后恢复加载
  scrollTimeout = window.setTimeout(() => {
    canLoadImages.value = true
  }, 300)
}

// 懒加载图片组件
const LazyImage = defineComponent({
  name: 'LazyImage',
  props: {
    src: { type: String, required: true },
    alt: { type: String, default: '' },
  },
  setup(props) {
    const imgRef = ref<HTMLImageElement | null>(null)
    const isInView = ref(false)
    const shouldLoad = ref(false)
    let observer: IntersectionObserver | null = null

    onMounted(() => {
      if (!imgRef.value) return

      // 创建 IntersectionObserver，只在进入视口时标记
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              isInView.value = true
            } else {
              isInView.value = false
            }
          })
        },
        {
          rootMargin: '0px', // 只加载视口内的图片
          threshold: 0,
        }
      )

      observer.observe(imgRef.value)
    })

    onUnmounted(() => {
      observer?.disconnect()
    })

    // 监听视口状态和加载权限
    watch([isInView, canLoadImages], ([inView, canLoad]) => {
      // 只有在视口内且允许加载时才加载图片
      if (inView && canLoad && !shouldLoad.value) {
        shouldLoad.value = true
        // 一旦决定加载，停止观察以优化性能
        if (observer && imgRef.value) {
          observer.unobserve(imgRef.value)
        }
      }
    })

    return () =>
      h('img', {
        ref: imgRef,
        src: shouldLoad.value ? props.src : undefined,
        alt: props.alt,
        class: 'lazy-img',
      })
  },
})

const store = usePhotosStore()
const photos = computed(() => store.items)
const loading = computed(() => store.loading)
const error = computed(() => store.error)
const { value: currentMode, toggle } = useColorMode()

// 布局就绪状态，用于防止布局闪动
const layoutReady = ref(false)

function refresh() {
  // 刷新时重置布局状态
  layoutReady.value = false
  store.fetchAll()
}

// 防抖用定时器
let layoutReadyTimer: ReturnType<typeof setTimeout> | null = null

function onLayoutReady() {
  // 如果已经就绪，不再处理
  if (layoutReady.value) return

  // 清除之前的定时器（防抖）
  if (layoutReadyTimer) {
    clearTimeout(layoutReadyTimer)
  }

  // 延迟 200ms 后才标记布局就绪，确保 MasonryWall 布局稳定
  layoutReadyTimer = setTimeout(() => {
    requestAnimationFrame(() => {
      layoutReady.value = true
    })
  }, 200)
}

// 当照片数据变化时重置布局状态
watch(photos, () => {
  if (photos.value.length === 0) {
    layoutReady.value = false
    // 清除待触发的定时器
    if (layoutReadyTimer) {
      clearTimeout(layoutReadyTimer)
      layoutReadyTimer = null
    }
  }
})

function formatDate(d?: string) {
  if (!d) return ''
  try {
    const date = new Date(d)
    return date.toLocaleString()
  } catch {
    return d
  }
}

onMounted(() => {
  refresh()
  // 注册滚动事件监听
  window.addEventListener('scroll', handleScroll, { passive: true })
})

onUnmounted(() => {
  // 清理滚动事件监听
  window.removeEventListener('scroll', handleScroll)
  // 清理定时器
  if (scrollTimeout !== null) {
    clearTimeout(scrollTimeout)
  }
  if (layoutReadyTimer !== null) {
    clearTimeout(layoutReadyTimer)
  }
})
</script>

<style scoped>
.page {
  min-height: 100%;
  display: flex;
  flex-direction: column;
}

.topbar {
  position: sticky;
  top: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in oklab, var(--ui-bg), transparent 10%);
  backdrop-filter: blur(6px);
  z-index: 10;
}

.topbar h1 {
  font-size: 18px;
  margin: 0;
}

.nav {
  display: flex;
  gap: 10px;
  margin-left: auto;
  margin-right: 8px;
}

.nav a {
  text-decoration: none;
  color: inherit;
  opacity: .9;
}

.btn {
  border: 1px solid var(--ui-border);
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--ui-bg-elevated);
  color: var(--ui-text);
}

main {
  padding: 16px;
  /* 初始状态隐藏，防止布局闪动 */
  opacity: 0;
  transition: opacity 0.3s ease;
}

main.layout-ready {
  opacity: 1;
}

.card {
  display: flex;
  flex-direction: column;
  text-decoration: none;
  color: inherit;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  overflow: hidden;
  background: var(--ui-bg-elevated);
  /* 初始状态：向下偏移并透明 */
  opacity: 0;
  transform: translateY(40px);
}

.card.card-visible {
  /* 触发入场动画 */
  animation: card-slide-in 0.5s cubic-bezier(0.25, 0.46, 0.45, 0.94) forwards;
  /* 基于索引计算延迟，营造瀑布流效果 */
  animation-delay: calc(var(--card-index) * 25ms);
}

@keyframes card-slide-in {
  from {
    opacity: 0;
    transform: translateY(40px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* 图片容器：保持宽高比，创建占位框 */
.img-container {
  position: relative;
  width: 100%;
  background: transparent;
  border: 1px solid var(--ui-border);
  overflow: hidden;
}


.lazy-img {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}



.meta {
  padding: 8px 10px;
}

.title {
  font-weight: 600;
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.date {
  opacity: .7;
  font-size: 12px;
}

.error {
  color: #c00;
  margin-bottom: 12px;
}
</style>

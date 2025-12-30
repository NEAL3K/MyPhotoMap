<template>
    <div ref="containerRef" class="photo-group" :class="{ collapsed }">
        <!-- 懒渲染：只有进入视窗后才挂载 MasonryWall -->
        <div v-if="shouldRender && !collapsed" class="photo-grid" :class="{ 'animate-in': shouldAnimate }">
            <MasonryWall :items="photos" :ssr-columns="4" :column-width="250" :gap="12">
                <template #default="{ item: p, index }">
                    <a class="card" :style="{ '--card-index': index }" :href="p.originalUrl" target="_blank"
                        rel="noreferrer" :title="p.title">
                        <div class="img-container"
                            :style="{ aspectRatio: p.aspectRatio || (p.width && p.height ? p.width / p.height : 4 / 3) }">
                            <img :src="p.thumbnailUrl" :alt="p.title || ''" class="lazy-img" loading="lazy" />
                        </div>
                        <div class="meta">
                            <div class="title">{{ p.title }}</div>
                            <div class="date">{{ formatDate(p.dateTaken) }}</div>
                        </div>
                    </a>
                </template>
            </MasonryWall>
        </div>
        <!-- 折叠时显示占位符 -->
        <div v-else-if="collapsed" class="collapsed-placeholder">
            已折叠 {{ photos.length }} 张照片
        </div>
        <!-- 未进入视窗时的占位 -->
        <div v-else class="loading-placeholder">
            <div class="skeleton" v-for="n in Math.min(photos.length, 6)" :key="n"></div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, nextTick } from 'vue'
import MasonryWall from '@yeger/vue-masonry-wall'
import type { Photo } from '../../stores/photos'

const props = defineProps<{
    photos: Photo[]
    collapsed: boolean
}>()

const containerRef = ref<HTMLElement | null>(null)
const shouldRender = ref(false)
const shouldAnimate = ref(false)

let observer: IntersectionObserver | null = null

onMounted(() => {
    if (!containerRef.value) return

    observer = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (entry.isIntersecting && !shouldRender.value) {
                    shouldRender.value = true
                    // 一旦渲染，停止观察
                    observer?.disconnect()
                    // 等待 DOM 渲染后再触发动画
                    nextTick(() => {
                        requestAnimationFrame(() => {
                            shouldAnimate.value = true
                        })
                    })
                }
            }
        },
        {
            rootMargin: '200px', // 提前 200px 开始加载
            threshold: 0,
        }
    )

    observer.observe(containerRef.value)
})

onUnmounted(() => {
    observer?.disconnect()
})

function formatDate(d?: string) {
    if (!d) return ''
    try {
        const date = new Date(d)
        return date.toLocaleTimeString()
    } catch {
        return d
    }
}
</script>

<style scoped>
.photo-group {
    min-height: 100px;
    padding-left: 32px;
}

.photo-grid {
    padding: 8px 0;
}

.collapsed-placeholder {
    padding: 16px;
    text-align: center;
    color: var(--ui-text-secondary, #888);
    font-size: 13px;
    background: var(--ui-bg-elevated);
    border-radius: 8px;
    margin: 8px 0;
}

.loading-placeholder {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    padding: 8px 0;
}

.skeleton {
    width: 200px;
    height: 150px;
    background: linear-gradient(90deg, var(--ui-bg-elevated) 25%, var(--ui-border) 50%, var(--ui-bg-elevated) 75%);
    background-size: 200% 100%;
    animation: skeleton-shimmer 1.5s infinite;
    border-radius: 8px;
}

@keyframes skeleton-shimmer {
    0% {
        background-position: 200% 0;
    }

    100% {
        background-position: -200% 0;
    }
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
    transition: transform 0.2s, box-shadow 0.2s;
    /* 初始隐藏状态 */
    opacity: 0;
    transform: translateY(30px);
}

/* 触发入场动画 */
.animate-in .card {
    animation: card-slide-in 0.5s cubic-bezier(0.25, 0.46, 0.45, 0.94) forwards;
    /* 基于索引计算延迟，营造瀑布流逐渐出现的效果，最多延迟 20 张图片 */
    animation-delay: calc(min(var(--card-index), 20) * 100ms);
}

@keyframes card-slide-in {
    from {
        opacity: 0;
        transform: translateY(60px);
    }

    to {
        opacity: 1;
        transform: translateY(0);
    }
}

.card:hover {
    transform: translateY(-4px);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
}

.img-container {
    position: relative;
    width: 100%;
    background: transparent;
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
    opacity: 0.7;
    font-size: 12px;
}
</style>

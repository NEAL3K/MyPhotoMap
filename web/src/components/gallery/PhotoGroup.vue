<template>
    <div ref="containerRef" class="photo-group" :style="[LAYOUT_CSS_VARS, groupStyle]">
        <!-- 懒渲染：进入视窗附近才挂载瀑布流网格，远离视窗后卸载以释放 DOM 与已解码的位图 -->
        <div v-if="shouldRender" ref="gridRef" class="photo-grid">
            <!-- 瀑布流：分列（masonry-col） -->
            <div v-if="estimate" class="masonry">
                <div v-for="(col, ci) in estimate.items" :key="ci" class="masonry-col">
                    <template v-for="i in col" :key="pickOf(cards[i])?.key ?? cards[i].photo.id">
                        <GalleryCard :card="cards[i]" @open="emit('open', $event)" />
                        <slot v-if="pickOf(cards[i])" name="location" :pick="pickOf(cards[i])!" />
                    </template>
                </div>
            </div>
        </div>
        <!-- 未进入视窗时的占位 -->
        <!-- 曾经挂载过、卸载后的占位：一整块实测高度，避免滚动跳动 -->
        <div v-else-if="measuredHeight !== null" class="loading-placeholder"
            :style="{ height: measuredHeight + 'px' }"></div>
        <div v-else class="loading-placeholder" :style="estimate ? { height: estimate.height + 'px' } : undefined">
            <!-- 有估算时按真实列布局显示骨架；照片过多时只画一整块 -->
            <template v-if="estimate && cards.length <= 40">
                <div class="skeleton-col" v-for="(col, ci) in estimate.columns" :key="ci">
                    <div class="skeleton" v-for="(h, i) in col" :key="i" :style="{ height: h + 'px' }"></div>
                </div>
            </template>
            <div v-else-if="estimate" class="skeleton skeleton-fill"></div>
            <template v-else>
                <div class="skeleton skeleton-fixed" v-for="n in Math.min(cards.length, 6)" :key="n"></div>
            </template>
        </div>
    </div>
</template>

<script setup lang="ts">
/** 瀑布流，选片夹窗口用。画廊的照片列表是 PhotoRows */
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import type { Photo } from '../../stores/photos'
import type { PhotoCard } from '../../utils/groupPhotosByDate'
import type { ViewPhoto } from '../../utils/pickFolders'
import GalleryCard from './GalleryCard.vue'
import { estimateMasonry, LAYOUT_CSS_VARS } from './groupMetrics'

const props = defineProps<{
    cards: PhotoCard[]
    contentWidth: number
    gridColumns?: number
}>()

const emit = defineEmits<{
    (e: 'open', photo: Photo): void
}>()

const pickOf = (card: PhotoCard) => (card.photo as ViewPhoto).pick

const containerRef = ref<HTMLElement | null>(null)
const gridRef = ref<HTMLElement | null>(null)
const shouldRender = ref(false)
// 卸载前实测的网格高度，卸载期间作为占位高度；输入变化后失效，回退到估算值
const measuredHeight = ref<number | null>(null)

// 估算瀑布流高度，作为占位高度与挂载后的 min-height，避免布局抖动
const estimate = computed(() => estimateMasonry(props.cards, props.contentWidth, props.gridColumns))
const groupStyle = computed(() => {
    const h = measuredHeight.value ?? estimate.value?.height
    return h ? { minHeight: h + 'px' } : undefined
})

// 照片或宽度变化后，旧的实测高度不再可信
watch([() => props.cards, () => props.contentWidth], () => {
    measuredHeight.value = null
})

// 滞后区间：进入近区才挂载，离开远区（视口高度 1.5 倍）才卸载，避免在边界来回挂载/卸载
const MOUNT_MARGIN_PX = 500
const MOUNT_MARGIN = `${MOUNT_MARGIN_PX}px`
const UNMOUNT_MARGIN = '150% 0px'

let mountObserver: IntersectionObserver | null = null
let unmountObserver: IntersectionObserver | null = null

function mountGroup() {
    shouldRender.value = true
}

function unmountGroup() {
    if (!shouldRender.value) return
    // 卸载前记录真实高度
    const h = gridRef.value?.offsetHeight
    measuredHeight.value = h && h > 0 ? h : null
    shouldRender.value = false
}

// 与 mountObserver 的 rootMargin 语义一致：是否落在视口 ± MOUNT_MARGIN_PX 内
function inMountRange(el: HTMLElement) {
    const r = el.getBoundingClientRect()
    return r.bottom >= -MOUNT_MARGIN_PX && r.top <= window.innerHeight + MOUNT_MARGIN_PX
}

onMounted(() => {
    if (!containerRef.value) return

    mountObserver = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (entry.isIntersecting) mountGroup()
            }
        },
        { rootMargin: MOUNT_MARGIN, threshold: 0 }
    )
    unmountObserver = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) unmountGroup()
            }
        },
        { rootMargin: UNMOUNT_MARGIN, threshold: 0 }
    )

    mountObserver.observe(containerRef.value)
    unmountObserver.observe(containerRef.value)

    // 视窗内的分组首次渲染时直接挂载，避免先画一帧骨架；用 nextTick 等估算高度生效后再判断位置
    nextTick(() => {
        if (containerRef.value && inMountRange(containerRef.value)) mountGroup()
    })
})

onBeforeUnmount(() => {
    mountObserver?.disconnect()
    unmountObserver?.disconnect()
})
</script>

<style scoped>
.photo-group {
    min-height: 100px;
    padding-left: 32px;
}

.photo-grid {
    padding: var(--grid-pad-top) 0 var(--grid-pad-bottom);
}

.masonry {
    display: flex;
    gap: var(--grid-gap);
}

.masonry-col {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--grid-gap);
}

.loading-placeholder {
    display: flex;
    flex-wrap: wrap;
    gap: var(--grid-gap);
    padding: var(--grid-pad-top) 0 var(--grid-pad-bottom);
    box-sizing: border-box;
}

/* 按真实列布局排列的骨架 */
.skeleton-col {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--grid-gap);
}

.skeleton-fill {
    flex: 1;
    height: 100%;
}

.skeleton-fixed {
    width: 200px;
    height: 150px;
}

.skeleton {
    background: var(--g-surface, #eee);
    border-radius: 10px;
}
</style>

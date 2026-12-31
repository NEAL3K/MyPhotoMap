<template>
    <div ref="el" class="filmstrip" @wheel="smooth.onWheel" @scroll.passive="smooth.onScroll"
        @pointerdown.passive="smooth.cancel" @touchstart.passive="smooth.cancel">
        <template v-for="it in items" :key="viewKey(it.p)">
            <button class="film-thumb"
                :class="{ active: it.active, stacked: !!it.run }"
                :data-active="it.active || undefined" v-tooltip.top.dark="tip ? tip(it.p) : it.p.title"
                :tabindex="$slots.thumb && !it.active ? -1 : undefined" @click="emit('select', viewKey(it.p))">
                <img :src="it.p.thumbnailUrl" alt="" loading="lazy" />
                <span v-if="it.run" class="film-count">{{ it.run.end - it.run.start + 1 }}</span>
            </button>
            <!-- 使用方叠在缩略图上的内容（如勾选圆圈），宽高与缩略图相同 -->
            <slot v-if="$slots.thumb" name="thumb" :photo="it.p" :active="it.active" />
        </template>
    </div>
</template>

<script setup lang="ts">
/** 大图底部的小图。单独一个组件：整个画廊有几千张时，大图别处变化不用把它们重画一遍 */
import { ref } from 'vue'
import { useSmoothHScroll } from '../../composables/useSmoothHScroll'
import type { Photo } from '../../stores/photos'
import { viewKey } from '../../utils/pickFolders'

defineProps<{
    items: { p: Photo; active: boolean; run: { start: number; end: number } | null }[]
    tip?: (p: Photo) => string
}>()
const emit = defineEmits<{ select: [id: string] }>()
const el = ref<HTMLElement | null>(null)
const smooth = useSmoothHScroll(el)
defineExpose({ el, scrollToX: smooth.scrollToX })
</script>

<style scoped>
.filmstrip {
    position: relative;
    z-index: 1;
    flex: none;
    height: var(--v-film-h);
    display: flex;
    gap: 6px;
    align-items: center;
    padding: 0 12px;
    overflow-x: auto;
    overflow-y: hidden;
    background: var(--c-surface);
    box-shadow: var(--v-row-line);
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}

.film-thumb {
    flex: none;
    width: 64px;
    height: 56px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 6px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.06);
    cursor: pointer;
    opacity: 0.55;
    transition: opacity 0.2s ease, border-color 0.2s ease;
}

.film-thumb {
    position: relative;
}

.film-thumb:hover {
    opacity: 0.85;
}

/* 一组连拍 / 包围：缩略图右下角标出这组的张数 */
.film-count {
    position: absolute;
    right: 3px;
    bottom: 3px;
    min-width: 16px;
    padding: 0 4px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.65);
    color: #fff;
    font-family: var(--font-kaiti);
    font-size: 11px;
    line-height: 16px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
}

.film-thumb.active {
    border-color: #fff;
    opacity: 1;
}

.film-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}
</style>

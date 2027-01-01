<template>
    <div ref="el" class="filmstrip" :class="{ sequence }" @wheel="onWheel" @scroll.passive="onScroll"
        @focusin="onFocus" @pointerdown.passive="cancel" @touchstart.passive="cancel">
        <div class="film-track" role="list" :style="{ width: track.width + 'px' }">
            <div v-for="{ i, photo: p, active, count, trashed } in visible" :key="i" class="film-cell"
                role="listitem" :aria-posinset="i + 1" :aria-setsize="track.count" :data-film-index="i"
                :style="{ left: track.left(i) + 'px', width: track.size + 'px' }">
                <button type="button" class="film-thumb" :class="{ active, stacked: !!count }"
                    :data-active="active || undefined" :aria-current="active" v-tooltip.top.dark="tip ? tip(p) : p.title"
                    :tabindex="$slots.thumb && !active ? -1 : undefined" @click="emit('select', viewKey(p))">
                    <img :class="{ trashed }" :src="p.thumbnailUrl" :alt="p.title || ''" loading="lazy" />
                    <TrashTag v-if="trashed" small />
                    <span v-if="count" class="film-count">{{ count }}</span>
                </button>
                <slot v-if="$slots.thumb" name="thumb" :photo="p" :active="active" />
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { filmLayout, type FilmRun } from './useFilmFrames'
import { filmTrack, useFilmWindow } from './useFilmWindow'
import TrashTag from '../trash/TrashTag.vue'
import type { Photo } from '../../stores/photos'
import { viewKey } from '../../utils/pickFolders'

const props = defineProps<{
    photos: Photo[]
    index: number
    runs?: FilmRun[]
    sequence?: boolean
    scope?: string
    marks: ReadonlySet<string>
    tip?: (p: Photo) => string
}>()
const emit = defineEmits<{ select: [id: string] }>()
const el = ref<HTMLElement | null>(null)
const layout = computed(() => filmLayout(props.photos, props.runs))
const { track, indices, onFocus, onScroll, onWheel, cancel } = useFilmWindow(
    el, () => filmTrack(layout.value.count, props.sequence),
    () => layout.value.position(props.index), { scope: () => props.scope, selection: () => props.index },
)
const visible = computed(() => indices.value.map(i => layout.value.frame(i, props.index, props.marks)))
</script>

<style scoped>
.filmstrip {
    position: relative;
    z-index: 1;
    flex: none;
    height: var(--v-film-h);
    overflow-anchor: none;
    overflow-x: auto;
    overflow-y: hidden;
    background: var(--c-surface);
    box-shadow: var(--v-row-line);
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
}

.filmstrip.sequence {
    flex: 1;
    min-width: 0;
    height: var(--v-seq-h);
    background: none;
    box-shadow: none;
}

.film-track {
    position: relative;
    height: 100%;
}

.film-cell {
    position: absolute;
    top: 0;
    bottom: 0;
    display: flex;
    gap: 6px;
    align-items: center;
}

.film-thumb {
    position: relative;
    flex: none;
    width: 100%;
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

.sequence .film-thumb { height: 46px; }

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

.film-thumb img.trashed { filter: var(--trash-filter); }

.film-thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
}
</style>

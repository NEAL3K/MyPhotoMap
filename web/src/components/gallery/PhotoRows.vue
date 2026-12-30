<template>
    <!-- 高度按全部照片算，滚动条的长度不变；里面只放屏幕附近的几行，每张按算好的位置绝对定位 -->
    <div :ref="setRoot" class="photo-rows" :style="{ height: `${layout.height}px` }">
        <RowHead v-for="{ head, i } in heads" :key="layout.marks[i].kind + layout.marks[i].key" :data-head="i"
            :head="head" :is-collapsed="isCollapsed" :select-mode="selectMode" :day-select-state="daySelectState"
            @toggle="emit('toggle', $event)" @select-day="emit('select-day', $event)" />
        <div v-for="row in parts" :key="row.kind + row.part.key" class="part-row" :style="{ top: `${row.top}px`, height: `${row.height}px` }">
            <slot name="part" :row="row" />
        </div>
        <template v-for="cell in cells" :key="(cell.part ?? '') + cell.card.photo.id">
            <slot name="cell" :cell="cell">
                <GalleryCard :data-part="cell.part" :card="cell.card" :box="cell"
                    :select-mode="selectMode" :selected="selectMode && selectedKeys.has(cell.card.photo.id)"
                    :partial="selectMode && partialKeys.has(cell.card.photo.id)"
                    @open="emit('open', $event, cell.part)" @select="onSelect" @menu="onMenu" />
            </slot>
        </template>
    </div>
</template>

<script setup lang="ts">
/** 等高行的照片区和日期标签、每段的标题。画廊的位置来自 useGalleryRows，在框里滚动的来自 useScrollRows */
import { computed } from 'vue'
import type { Photo } from '../../stores/photos'
import type { DayGroup } from '../../utils/groupPhotosByDate'
import GalleryCard from './GalleryCard.vue'
import RowHead from './RowHead.vue'
import { blocksWithin, firstBelow, type Cell, type PartRow } from './galleryRows'
import type { GalleryRows } from './useGalleryRows'

const props = withDefaults(defineProps<{
    // 传整个对象而不是解开后的值：滚动时只重渲染照片区，不带动整个画廊页
    rows: Pick<GalleryRows, 'host' | 'layout' | 'range'>
    isCollapsed?: (id: string) => boolean
    selectMode?: boolean
    /** 已选的卡片，以封面照片 id 为键 */
    selectedKeys?: ReadonlySet<string>
    /** 一组连拍 / 包围里只选了其中几张的卡片 */
    partialKeys?: ReadonlySet<string>
    daySelectState?: (day: DayGroup) => 'none' | 'some' | 'all'
}>(), {
    isCollapsed: () => false,
    selectMode: false,
    selectedKeys: () => new Set<string>(),
    partialKeys: () => new Set<string>(),
    daySelectState: (): 'none' => 'none',
})

defineSlots<{
    part?: (props: { row: PartRow }) => unknown
    /** 换掉默认的照片卡片，按 cell 的 left、top、width、height 绝对定位 */
    cell?: (props: { cell: Cell }) => unknown
}>()
const emit = defineEmits<{
    /** part：从哪一段打开的 */
    open: [photo: Photo, part?: string]
    select: [photo: Photo, shift: boolean]
    menu: [photo: Photo, event: MouseEvent]
    toggle: [id: string]
    'select-day': [day: DayGroup]
}>()

const setRoot = (el: unknown) => { props.rows.host.value = el as HTMLElement | null }

const layout = computed(() => props.rows.layout.value)
const cells = computed(() => blocksWithin(layout.value.rows, props.rows.range.value).flatMap((row) => row.cells))
const parts = computed(() => blocksWithin(layout.value.parts, props.rows.range.value))
const heads = computed(() => {
    const range = props.rows.range.value
    const start = firstBelow(layout.value.heads, range[0])
    return blocksWithin(layout.value.heads, range).map((head, k) => ({ head, i: start + k }))
})

// 固定的函数，滚动时不会让没变的卡片跟着重渲染
const onSelect = (photo: Photo, shift: boolean) => emit('select', photo, shift)
const onMenu = (photo: Photo, event: MouseEvent) => emit('menu', photo, event)
</script>

<style scoped>
.photo-rows {
    --card-radius: 3px;
    --card-shadow: none;
    --card-caption-pad: 22px 6px 5px;
    position: relative;
    /* 排版变化后停在哪里由 useGalleryRows 决定，不让浏览器的滚动锚定插手 */
    overflow-anchor: none;
}

.photo-rows :deep(.card) {
    position: absolute;
}

.part-row {
    position: absolute;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
}

/* 照片挨得近，选中和聚焦的描边画在照片里面 */
.photo-rows :deep(.card.selected .card-inner),
.photo-rows :deep(.card:focus-visible .card-inner) {
    box-shadow: none;
    outline: 2px solid var(--g-accent);
    outline-offset: -2px;
}

.photo-rows :deep(.card:focus-visible) {
    outline: none;
}

@media (max-width: 849px) {
    .photo-rows {
        --card-radius: 2px;
        --stack-step: 2px;
    }

    .photo-rows :deep(.title) {
        font-size: 12px;
    }
}
</style>

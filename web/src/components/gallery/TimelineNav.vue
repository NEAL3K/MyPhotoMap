<template>
    <div v-if="scale || unknown" class="tl-nav">
        <div v-if="scale" class="tl-slider" :class="{ pointing }"
            tabindex="0" role="slider" aria-orientation="vertical" :aria-label="ui('时间轴')"
            :aria-valuemin="1" :aria-valuemax="scale.dates.length" :aria-valuenow="selected + 1"
            :aria-valuetext="scale.dates[selected]"
            @pointerdown="start" @pointermove="move" @pointerup="end"
            @pointercancel="reset" @lostpointercapture="drag = null"
            @pointerleave="leave" @keydown="onKey" @blur="blur">
            <div ref="track" class="tl-track" aria-hidden="true">
                <span v-for="tick in ticks" :key="tick.fraction" class="tl-tick"
                    :class="{ major: tick.major }" :style="{ top: percent(tick.fraction) }">
                    <span v-if="tick.label" class="tl-year">{{ tick.year }}</span>
                </span>
                <span v-if="dragged !== null || !atUnknown" class="tl-dot" :style="{ top: percent(dragged ?? position.dot.value) }"></span>
                <span v-if="preview" class="tl-preview" :style="{ top: percent(preview.fraction) }">
                    {{ previewText(preview.date) }}
                </span>
            </div>
        </div>
        <button v-if="unknown" type="button" class="tl-unknown" :class="{ active: atUnknown }"
            :aria-label="ui('未知日期')" v-tooltip.left="ui('未知日期')" @click="jump(unknown)">?</button>
    </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { isEnglish, monthName, ui } from '../../composables/uiText'
import type { YearGroup } from '../../utils/groupPhotosByDate'
import type { ReadingPosition } from './useReadingPosition'
import { useDateJump } from './useDateJump'

const props = defineProps<{ groups: YearGroup[]; position: ReadingPosition }>()
const jump = useDateJump()
const unknown = computed(() => props.groups.find(y => y.year === '未知日期')?.months[0]?.days[0]?.fullDate)

// 与顶部栏的日期共用阅读位置
const scale = props.position.scale
const reading = props.position.day
const atUnknown = computed(() => !!unknown.value && reading.value === unknown.value)
const current = computed(() => Math.max(0, scale.value?.dates.indexOf(reading.value ?? '') ?? 0))

const track = ref<HTMLElement>()
const height = ref(0)
watch(track, (el, _, cleanup) => {
    if (!el) return
    const observer = new ResizeObserver(([entry]) => { height.value = entry.contentRect.height })
    observer.observe(el)
    cleanup(() => observer.disconnect())
})
const ticks = computed(() => scale.value?.ticks(height.value))
const percent = (f: number) => f * 100 + '%'
/** 指针所指的年月，范围很短时写到日 */
function previewText(date: string) {
    const [year, month, day] = date.split('-')
    const byDay = scale.value?.byDay
    if (isEnglish.value) return `${monthName(month)} ${byDay ? `${Number(day)} ` : ''}${year}`
    return `${year}年${Number(month)}月${byDay ? `${Number(day)}日` : ''}`
}

const drag = ref<number | null>(null)
// 键盘聚焦后再点击同一元素，浏览器可能仍保留 :focus-visible。
const pointing = ref(false)
const hover = ref<number | null>(null)
const keyboard = ref<number | null>(null)
/** 拖动时圆点跟着指针，松开后按页面位置算 */
const dragged = computed(() => drag.value === null ? null : hover.value)
const selected = computed(() => keyboard.value ?? current.value)
const preview = computed(() => {
    const s = scale.value
    if (!s) return null
    if (hover.value !== null) return { fraction: hover.value, ...s.at(hover.value) }
    if (keyboard.value === null) return null
    return { fraction: s.positions[selected.value], date: s.dates[selected.value], index: selected.value }
})

function reset() {
    hover.value = keyboard.value = drag.value = null
}
watch(scale, reset)

function blur() {
    pointing.value = false
    reset()
}

function start(e: PointerEvent) {
    if (e.button !== 0 || !e.isPrimary) return
    const el = e.currentTarget as HTMLElement
    pointing.value = true
    el.focus({ preventScroll: true })
    el.setPointerCapture(e.pointerId)
    drag.value = e.pointerId
    move(e)
}

function move(e: PointerEvent) {
    if (!track.value || !e.isPrimary || (drag.value !== null && drag.value !== e.pointerId)) return
    const rect = track.value.getBoundingClientRect()
    const previous = preview.value?.index
    keyboard.value = null
    hover.value = rect.height ? Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)) : 0
    const target = preview.value
    if (drag.value === e.pointerId && target && (e.type === 'pointerdown' || previous !== target.index)) {
        jump(scale.value!.dates[target.index])
    }
}

function end(e: PointerEvent) {
    if (drag.value !== e.pointerId) return
    move(e)
    drag.value = null
    if (e.pointerType !== 'mouse' || !(e.currentTarget as HTMLElement).matches(':hover')) leave()
}

function leave() {
    if (drag.value === null) hover.value = null
}

function onKey(e: KeyboardEvent) {
    pointing.value = false
    const s = scale.value
    if (!s || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    let i = selected.value
    switch (e.key) {
        case 'ArrowUp': case 'ArrowLeft': i--; break
        case 'ArrowDown': case 'ArrowRight': i++; break
        case 'Home': i = 0; break
        case 'End': i = s.dates.length - 1; break
        case 'Enter': case ' ': break
        default: return
    }
    e.preventDefault()
    hover.value = null
    keyboard.value = Math.max(0, Math.min(s.dates.length - 1, i))
    jump(s.dates[keyboard.value])
}
</script>

<style scoped>
/* 在照片右边的留白里，读数伸到照片上 */
.tl-nav {
    position: fixed;
    top: var(--pin-bottom);
    bottom: 0;
    right: var(--scroll-lock-w, 0px);
    z-index: 21;
    width: var(--edge);
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-variant-numeric: tabular-nums;
    font-size: 13px;
    color: var(--g-text-muted);
    user-select: none;
    pointer-events: none;
    --axis: 13px;
}

.tl-slider, .tl-unknown {
    pointer-events: auto;
    border-radius: 6px;
}

.tl-slider {
    position: relative;
    width: 100%;
    flex: 1;
    cursor: ns-resize;
    touch-action: none;
}

.tl-track {
    position: absolute;
    inset: 26px var(--axis) 26px auto;
    width: 1px;
    background: color-mix(in srgb, var(--g-text) 38%, transparent);
    pointer-events: none;
}

.tl-tick {
    position: absolute;
    right: 0;
    width: 4px;
    height: 1px;
    background: color-mix(in srgb, var(--g-text) 33%, transparent);
}

.tl-tick.major {
    width: 6px;
    background: color-mix(in srgb, var(--g-text) 54%, transparent);
}

.tl-year, .tl-preview {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    white-space: nowrap;
}

.tl-year { right: 5px; }

.tl-dot {
    position: absolute;
    right: -4px;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    transform: translateY(-50%);
    background: var(--g-accent);
}

.tl-preview {
    right: calc(46px - var(--axis));
    padding: 5px 11px;
    border: 1px solid var(--g-border);
    border-radius: 8px;
    background: color-mix(in srgb, var(--g-bg), var(--g-text) 7%);
    color: var(--g-text);
    font-size: 15px;
}

.tl-unknown {
    width: 32px;
    height: 32px;
    margin-bottom: 8px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
}

.tl-unknown.active, .tl-unknown:hover { color: var(--g-accent); }
.tl-slider.pointing:focus { outline: none; }
.tl-slider:not(.pointing):focus-visible, .tl-unknown:focus-visible {
    outline: 2px solid var(--g-accent);
    outline-offset: -2px;
}

@media (max-width: 800px) {
    .tl-nav {
        --axis: 8px;
        font-size: 11px;
    }
}
</style>

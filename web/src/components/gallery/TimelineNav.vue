<template>
    <div v-if="scale || unknown" class="tl-nav">
        <div v-if="scale" class="tl-slider" :class="{ single: scale.dates.length === 1, pointing }"
            tabindex="0" role="slider" aria-orientation="vertical" :aria-label="ui('时间轴')"
            :aria-valuemin="1" :aria-valuemax="scale.dates.length" :aria-valuenow="selected + 1"
            :aria-valuetext="scale.dates[selected]"
            @pointerdown="start" @pointermove="move" @pointerup="end"
            @pointercancel="reset" @lostpointercapture="drag = null"
            @pointerleave="leave" @keydown="onKey" @blur="blur">
            <div ref="track" class="tl-track" aria-hidden="true">
                <span v-for="tick in ticks" :key="tick.fraction" class="tl-tick"
                    :class="{ major: tick.major }" :style="{ top: percent(tick.fraction) }">
                    <span v-if="tick.label && !underPreview(tick.fraction)" class="tl-year">{{ tick.year }}</span>
                </span>
                <span v-if="!atUnknown" class="tl-dot" :style="{ top: percent(scale.positions[current]) }"></span>
                <span v-if="preview" class="tl-preview" :style="{ top: percent(preview.fraction) }">
                    {{ preview.date.slice(0, 4) }}<br>{{ monthLabel(preview.date) }}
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
import { timelineScale } from './timeline'
import { useDateJump } from './useDateJump'

const props = defineProps<{ groups: YearGroup[]; position: ReadingPosition }>()
const jump = useDateJump()
const unknown = computed(() => props.groups.find(y => y.year === '未知日期')?.months[0]?.days[0]?.fullDate)
const scale = computed(() => timelineScale(props.groups
    .filter(y => y.year !== '未知日期')
    .flatMap(y => y.months.flatMap(m => m.days.map(d => d.fullDate)))))

// 与日期行共用阅读位置。几天共用一行时取第一天，停在折叠起来的年、月上时取该组第一天。
const reading = computed(() => {
    const { browsingDay, browsingMonth } = props.position
    if (browsingDay.value) return browsingDay.value
    const month = browsingMonth.value
    return props.groups.find(y => y.year === month?.split('-')[0])
        ?.months.find(m => m.fullMonth === month)?.days[0]?.fullDate
})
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
function monthLabel(date: string) {
    const month = date.slice(5, 7)
    return isEnglish.value ? monthName(month) : Number(month) + '月'
}

const drag = ref<number | null>(null)
// 键盘聚焦后再点击同一元素，浏览器可能仍保留 :focus-visible。
const pointing = ref(false)
const hover = ref<number | null>(null)
const keyboard = ref<number | null>(null)
const selected = computed(() => keyboard.value ?? current.value)
const preview = computed(() => {
    const s = scale.value
    if (!s) return null
    if (hover.value !== null) return { fraction: hover.value, ...s.at(hover.value) }
    if (keyboard.value === null) return null
    return { fraction: s.positions[selected.value], date: s.dates[selected.value], index: selected.value }
})

/** 读数高 40px，年份行高 18px。靠近时整行让位，避免露出半个年份。 */
function underPreview(fraction: number) {
    return preview.value && Math.abs(preview.value.fraction - fraction) * height.value < 30
}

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
/* 完全放在 main 原有的 72px 右留白内，读数也不跨到照片上。 */
.tl-nav {
    position: fixed;
    top: calc(var(--pin-scroll-margin) + 4px);
    bottom: 24px;
    right: calc(4px + var(--scroll-lock-w, 0px));
    z-index: 21;
    width: 62px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-variant-numeric: tabular-nums;
    font-size: 13px;
    color: var(--g-text-muted);
    user-select: none;
    pointer-events: none;
}

.tl-slider, .tl-unknown {
    pointer-events: auto;
    cursor: pointer;
    border-radius: 6px;
}

.tl-slider {
    position: relative;
    width: 100%;
    flex: 1;
    touch-action: none;
}

.tl-slider.single { flex: 0 0 48px; }
.tl-slider.single .tl-track { height: 0; }
.tl-slider:active { cursor: grabbing; }

.tl-track {
    position: absolute;
    inset: 24px 9px 24px auto;
    width: 1px;
    background: color-mix(in srgb, currentColor 55%, transparent);
    pointer-events: none;
}

.tl-tick {
    position: absolute;
    right: 0;
    width: 5px;
    height: 1px;
    background: color-mix(in srgb, currentColor 65%, transparent);
}

.tl-tick.major { width: 11px; background: currentColor; }
.tl-year, .tl-preview {
    position: absolute;
    transform: translateY(-50%);
    text-align: center;
}
.tl-year { right: 15px; line-height: 18px; }
.tl-dot {
    position: absolute;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    transform: translate(-4px, -50%);
    background: var(--g-accent);
    box-shadow: 0 0 0 2px var(--g-bg);
}
.tl-preview {
    right: 10px;
    width: 42px;
    padding: 4px 0;
    border-radius: 6px;
    line-height: 16px;
    background: color-mix(in srgb, var(--g-bg), var(--g-text) 9%);
    color: var(--g-text);
    box-shadow: var(--g-shadow);
}
.tl-preview::after {
    content: '';
    position: absolute;
    left: 100%;
    top: 50%;
    width: 14px;
    height: 2px;
    background: var(--g-accent);
}
.tl-unknown { width: 32px; height: 32px; }
.tl-unknown.active, .tl-unknown:hover { color: var(--g-accent); }
.tl-slider.pointing:focus { outline: none; }
.tl-slider:not(.pointing):focus-visible, .tl-unknown:focus-visible {
    outline: 2px solid var(--g-accent);
}
</style>

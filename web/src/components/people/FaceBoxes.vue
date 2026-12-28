<template>
  <div class="boxes">
    <button v-for="f in faces" :key="f.ref" type="button" class="box" :class="[f.state, { active: f.ref === active }]" :style="styleOf(f)"
      :aria-label="faceLabel(f)" :aria-pressed="f.ref === active" @pointerdown.stop @dblclick.stop @click.stop="emit('pick', f.ref === active ? null : f.ref)">
      <span class="label">{{ faceLabel(f) }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import type { PhotoFace } from '../../utils/peopleApi'
import { faceLabel } from './useViewerPeople'

/** 大图上的脸框：位置按画面的比例，跟着照片一起缩放；线宽和名字的大小不变 */
defineProps<{ faces: PhotoFace[]; active: string | null }>()
const emit = defineEmits<{ (e: 'pick', ref: string | null): void }>()

const pct = (n: number) => `${n * 100}%`
const styleOf = (f: PhotoFace) => ({ left: pct(f.box.x), top: pct(f.box.y), width: pct(f.box.w), height: pct(f.box.h) })
</script>

<style scoped>
.boxes {
  --k: calc(1 / var(--photo-scale, 1));
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}

.box {
  position: absolute;
  padding: 0;
  border: calc(1.5px * var(--k)) solid rgba(255, 255, 255, 0.85);
  border-radius: calc(8px * var(--k));
  background: none;
  box-shadow: 0 0 0 calc(1px * var(--k)) rgba(0, 0, 0, 0.35);
  cursor: pointer;
  pointer-events: auto;
}

.box.suggested,
.box.grouped,
.box.none {
  border-style: dashed;
}

.box:hover,
.box.active {
  border-color: #f0c869;
}

.box.active {
  z-index: 1;
  border-style: solid;
  border-width: calc(2.5px * var(--k));
}

.box:focus-visible {
  outline: calc(2px * var(--k)) solid #fff;
  outline-offset: calc(3px * var(--k));
}

.label {
  position: absolute;
  top: 100%;
  left: 50%;
  padding: 3px 9px;
  border-radius: 7px;
  background: rgba(16, 15, 13, 0.78);
  color: #f8f4ee;
  font-family: var(--font-kaiti);
  font-size: 15px;
  line-height: 1.3;
  white-space: nowrap;
  transform: translateX(-50%) scale(var(--k)) translateY(6px);
  transform-origin: top center;
}

.box.active .label {
  background: #f0c869;
  color: #211b0e;
}
</style>

<template>
  <button type="button" class="tile" :aria-label="label" :aria-pressed="selected" @click="emit('open')">
    <span class="shot">
      <span v-if="mark" class="tag mark">{{ mark }}</span>
      <img v-if="photo.thumbnailUrl" :src="photo.thumbnailUrl" alt="" loading="lazy" decoding="async" />
      <span v-if="photo.fileKind === 'jpg+raw'" class="tag">JPG + RAW</span>
    </span>
    <span class="name">{{ fileNameOf(photo) }}</span>
    <span class="sub">{{ folderLabel(photo) }}</span>
    <span v-if="!hideDetails" class="sub nums">{{ compareDetails(photo) }}</span>
    <span v-for="a in aliases" :key="a.id" class="sub">{{ ui('同一文件的另一条路径') }}<span class="alias">{{ `${folderLabel(a)} / ${fileNameOf(a)}` }}</span></span>
  </button>
</template>

<script setup lang="ts">
/** 一张待核对的照片：缩略图、文件名、所在文件夹、尺寸和大小 */
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import type { Photo } from '../../stores/photos'
import { compareDetails, fileNameOf, folderLabel } from '../../utils/compareApi'

const props = defineProps<{ photo: Photo; aliases: Photo[]; selected?: boolean; mark?: string; action?: string; hideDetails?: boolean }>()
const emit = defineEmits<{ open: [] }>()
const label = computed(() => `${[props.action ?? ui('查看'), props.mark].filter(Boolean).join(' ')} ${folderLabel(props.photo)} / ${fileNameOf(props.photo)}`)
</script>

<style scoped>
.tile {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
  width: 100%;
  min-width: 0;
  padding: 0;
  border: none;
  border-radius: 10px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.tile:focus-visible { outline: 2px solid var(--sg-accent); outline-offset: 3px; }

.shot {
  position: relative;
  aspect-ratio: 3 / 2;
  margin-bottom: 6px;
  border-radius: 10px;
  overflow: hidden;
  background: var(--ui-border);
}

.shot img { display: block; width: 100%; height: 100%; object-fit: contain; }

.tag {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.62);
  color: #f5f1eb;
  font-size: 12px;
}

.tile:disabled { opacity: 0.55; cursor: default; }
.tile:not(:disabled):hover .shot { outline: 2px solid var(--sg-accent); }
.tile[aria-pressed=true] .shot { outline: 3px solid var(--sg-accent); }
.tile[aria-pressed=true] .name { color: var(--sg-accent); }
.mark { top: 7px; bottom: auto; right: 7px; left: auto; font-size: 14px; }
.tile[aria-pressed=true] .mark { background: var(--sg-accent); color: var(--sd-content); }
.name { font-size: 16px; overflow-wrap: anywhere; }
.sub { color: var(--p-muted); font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; }
.nums { font-variant-numeric: tabular-nums; }
.alias { display: block; color: var(--p-text); }
</style>

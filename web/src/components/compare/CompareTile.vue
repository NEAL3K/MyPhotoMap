<template>
  <button type="button" class="tile" :aria-label="label" @click="emit('open')">
    <span class="shot">
      <img v-if="photo.thumbnailUrl" :src="photo.thumbnailUrl" alt="" loading="lazy" decoding="async" />
      <span v-if="photo.fileKind === 'jpg+raw'" class="tag">JPG + RAW</span>
    </span>
    <span class="name">{{ fileNameOf(photo) }}</span>
    <span class="sub">{{ folderLabel(photo) }}</span>
    <span class="sub nums">{{ details }}</span>
    <span v-for="a in aliases" :key="a.id" class="sub">{{ ui('同一文件的另一条路径') }}<span class="alias">{{ `${folderLabel(a)} / ${fileNameOf(a)}` }}</span></span>
  </button>
</template>

<script setup lang="ts">
/** 一张待核对的照片：缩略图、文件名、所在文件夹、尺寸和大小 */
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import type { Photo } from '../../stores/photos'
import { fileNameOf, folderLabel, sizeOf } from '../../utils/compareApi'
import { formatPhotoFileSize } from '../../utils/fileSize'

const props = defineProps<{ photo: Photo; aliases: Photo[] }>()
const emit = defineEmits<{ open: [] }>()
const details = computed(() => [sizeOf(props.photo), formatPhotoFileSize(props.photo.fileSize)].filter(Boolean).join(' · '))
const label = computed(() => `${ui('查看')} ${folderLabel(props.photo)} / ${fileNameOf(props.photo)}`)
</script>

<style scoped>
.tile {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
  width: 100%;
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
  background: var(--g-border);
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

.name { font-size: 16px; overflow-wrap: anywhere; }
.sub { color: var(--p-muted); font-size: 14px; line-height: 1.45; overflow-wrap: anywhere; }
.nums { font-variant-numeric: tabular-nums; }
.alias { display: block; color: var(--p-text); }
</style>

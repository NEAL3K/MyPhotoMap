<template>
  <div class="row row-block">
    <div class="row-text">
      <span class="row-label">退出看图</span>
    </div>
    <div class="sub-rows">
      <div class="sub-row">
        <span class="sub-label">画廊</span>
        <SegmentedControl aria-label="画廊退出看图" :options="exitOptions" :model-value="galleryExitBehavior"
          @update:model-value="setGalleryExitBehavior" />
      </div>
      <div class="sub-row">
        <span class="sub-label">相册</span>
        <SegmentedControl aria-label="相册退出看图" :options="exitOptions" :model-value="albumExitBehavior"
          @update:model-value="setAlbumExitBehavior" />
      </div>
    </div>
  </div>
  <TrashDefaultRow />
  <ConfirmRestoreRow />
</template>

<script setup lang="ts">
import SegmentedControl from '../SegmentedControl.vue'
import ConfirmRestoreRow from '../ConfirmRestoreRow.vue'
import { useViewerExit, type ViewerExitBehavior } from '../../../composables/viewerExit'
import TrashDefaultRow from '../../trash/TrashDefaultRow.vue'

const { galleryExitBehavior, setGalleryExitBehavior, albumExitBehavior, setAlbumExitBehavior } = useViewerExit()

const exitOptions: { value: ViewerExitBehavior; label: string }[] = [
  { value: 'follow', label: '定位当前' },
  { value: 'stay', label: '保持原位' },
]
</script>

<style scoped>
.sub-rows {
  margin-top: 10px;
  padding-left: 14px;
  border-left: 2px solid var(--ui-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.sub-label {
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  color: var(--ui-text-toned);
}
</style>

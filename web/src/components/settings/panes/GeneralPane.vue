<template>
  <div class="row language-row">
    <div class="row-text">
      <span class="row-label">{{ ui('界面语言') }}</span>
      <HelpTip :text="ui('地图标注可在「足迹」中单独切换。已保存的地名不变。')" />
    </div>
    <SegmentedControl :aria-label="ui('界面语言')" :options="languageOptions" :model-value="languageSetting"
      @update:model-value="setLanguageSetting">
      <template #default="{ option }">
        <span :lang="option.value === 'system' ? undefined : option.value">{{ option.label }}</span>
      </template>
    </SegmentedControl>
  </div>
  <div class="row row-block">
    <div class="row-text">
      <span class="row-label">{{ ui('退出看图') }}</span>
    </div>
    <div class="sub-rows">
      <div class="sub-row">
        <span class="sub-label">{{ ui('画廊') }}</span>
        <SegmentedControl :aria-label="ui('画廊退出看图')" :options="exitOptions" :model-value="galleryExitBehavior"
          @update:model-value="setGalleryExitBehavior" />
      </div>
      <div class="sub-row">
        <span class="sub-label">{{ ui('相册') }}</span>
        <SegmentedControl :aria-label="ui('相册退出看图')" :options="exitOptions" :model-value="albumExitBehavior"
          @update:model-value="setAlbumExitBehavior" />
      </div>
    </div>
  </div>
  <div class="row">
    <span class="row-label">{{ ui('显示对焦点记号') }}</span>
    <AiSwitch class="large focus-switch" :on="showFocusMark" :label="ui('显示对焦点记号')" @change="setShowFocusMark" />
  </div>
  <TrashDefaultRow />
  <ConfirmRestoreRow />
</template>

<script setup lang="ts">
import { languageSetting, setLanguageSetting, ui, type LanguageSetting } from '../../../composables/uiText'
import HelpTip from '../HelpTip.vue'
import SegmentedControl from '../SegmentedControl.vue'
import ConfirmRestoreRow from '../ConfirmRestoreRow.vue'
import { useViewerExit, type ViewerExitBehavior } from '../../../composables/viewerExit'
import TrashDefaultRow from '../../trash/TrashDefaultRow.vue'
import AiSwitch from '../../ai/AiSwitch.vue'
import { showFocusMark, setShowFocusMark } from '../../../composables/focusMark'

const { galleryExitBehavior, setGalleryExitBehavior, albumExitBehavior, setAlbumExitBehavior } = useViewerExit()

const languageOptions: { value: LanguageSetting; label: string }[] = [
  { value: 'system', get label() { return ui('跟随系统') } },
  { value: 'zh', label: '中文' },
  { value: 'en', label: 'English' },
]

const exitOptions: { value: ViewerExitBehavior; label: string }[] = [
  { value: 'follow', get label() { return ui('定位当前') } },
  { value: 'stay', get label() { return ui('保持原位') } },
]
</script>

<style scoped>
.language-row { flex-wrap: wrap; row-gap: 8px; }
.language-row .row-text { flex: 0 0 auto; }
.focus-switch { --k: 1.25px; }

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

.sub-row:lang(en) { flex-wrap: wrap; gap: 6px; }

.sub-label {
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  color: var(--ui-text-toned);
}
</style>

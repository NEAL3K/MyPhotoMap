<template>
  <Teleport to="body">
    <DialogShell class="gallery-filter" :title="ui('筛选')" :width="850" initial-focus=".sf-value" @close="emit('close')">
      <template #title>
        <button type="button" class="x" :aria-label="ui('关闭')" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
        </button>
      </template>

      <FilterSentence ref="fields" variant="fields" :flip="false" :filter="filter" :facets="facets" :facets-loading="facetsLoading"
        :facets-error="facetsError" @change="emit('change', $event)" @request-facets="emit('request-facets')">
        <template v-if="hasScenes" #scene><SceneFilter :s="scenes" :total="sceneTotal" @search="searchScene" /></template>
      </FilterSentence>

      <template #footer>
        <span class="n" role="status">{{ shown === null ? '' : ui('{0} 张', shown) }}</span>
        <button v-if="canClear" type="button" class="ds-btn" @click="emit('clear')">{{ ui('清空条件') }}</button>
      </template>
    </DialogShell>
  </Teleport>
</template>

<script setup lang="ts">
/** 画廊的筛选弹窗。选好一个条件画廊马上按它更新，弹窗一直开着，关掉时条件都保留 */
import { onBeforeUnmount, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import type { AlbumFacetsResult, PhotoFilter } from '../../utils/suggestionsApi'
import DialogShell from '../album/DialogShell.vue'
import FilterSentence from '../album/filter/FilterSentence.vue'
import SceneFilter from '../scenes/SceneFilter.vue'
import type { Scenes } from '../scenes/useScenes'

const props = defineProps<{
  filter: PhotoFilter
  facets: AlbumFacetsResult | null
  facetsLoading: boolean
  facetsError: string
  scenes: Scenes
  /** 场景标签按多少张照片算 */
  sceneTotal: number
  /** 看分析状态时没有场景标签可选 */
  hasScenes: boolean
  /** 当前结果的张数，还没算好时为 undefined */
  count?: number
  canClear: boolean
}>()
const emit = defineEmits<{ close: []; clear: []; change: [next: PhotoFilter]; 'request-facets': [] }>()

// 新的张数回来之前保留上一次的，不闪成空白
const shown = ref<number | null>(null)
watch(() => props.count, (n) => { if (n !== undefined) shown.value = n }, { immediate: true })

// 打开弹窗才读分类，「清空条件」会停下，还开着就接着读。没选就关掉时停下，后面改别的条件不必跟着重读
watch(() => props.hasScenes && !props.scenes.open, (closed) => { if (closed) props.scenes.open = true }, { immediate: true })
onBeforeUnmount(() => {
  if (props.scenes.open && !props.scenes.selected && !props.scenes.asking) props.scenes.clear()
})

function searchScene() {
  props.scenes.search()
  emit('close')
}

const fields = ref<InstanceType<typeof FilterSentence> | null>(null)
defineExpose({ closePopover: () => fields.value?.closePopover() })
</script>

<style scoped>
.gallery-filter {
  --sg-panel: var(--panel-bg);
  --p-text: var(--gray-text);
  --p-muted: var(--gray-muted);
  --p-line: color-mix(in srgb, var(--gray-text) 13%, transparent);
  --sf-field: color-mix(in srgb, var(--panel-bg) 94%, var(--gray-text));
  font-family: var(--font-kaiti);
  line-height: 1.4;
}

/* 选了条件后面的照片马上跟着变，要看得见，只压暗一点 */
.gallery-filter :deep(.ds-backdrop) {
  background: rgb(0 0 0 / 13%);
}

.gallery-filter :deep(.ds-panel) {
  border-radius: 18px;
}

.gallery-filter :deep(.ds-title) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22px 26px 0;
  font-size: 22px;
  font-weight: 400;
  -webkit-text-stroke: var(--heavy);
}

.gallery-filter :deep(.ds-body) {
  padding: 14px 26px 0;
}

.gallery-filter :deep(.ds-foot) {
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  min-height: 82px;
  padding: 22px 26px 20px;
}

.gallery-filter :deep(.ds-btn) {
  height: 40px;
  border-color: transparent;
  border-radius: 9px;
  color: var(--gold);
  font: inherit;
  font-size: 15px;
}

.gallery-filter :deep(.ds-btn:hover) {
  border-color: transparent;
  background: color-mix(in srgb, var(--p-text) 7%, transparent);
}

.n {
  flex: 1;
  color: var(--p-muted);
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.x {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 34px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--p-text);
  cursor: pointer;
}

.x:hover {
  background: color-mix(in srgb, var(--p-text) 8%, transparent);
}

.x:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 1px;
}

@media (max-width: 800px) {
  .gallery-filter :deep(.ds-title) { padding: 18px 18px 0; }
  .gallery-filter :deep(.ds-body) { padding: 14px 18px 0; }
  .gallery-filter :deep(.ds-foot) { min-height: 78px; padding: 22px 18px 18px; }
}
</style>

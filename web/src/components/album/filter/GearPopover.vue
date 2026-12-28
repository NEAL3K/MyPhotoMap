<template>
  <div class="gr">
    <div class="gr-head">
      <span class="gr-title">{{ ui('器材') }}</span>
      <button type="button" class="gr-clear" :style="hasGear ? undefined : { visibility: 'hidden' }" :tabindex="hasGear ? 0 : -1" @click="clearGear">{{ ui('清空') }}</button>
    </div>

    <FilterSearch v-model="query" :placeholder="ui('搜索品牌、相机或镜头…')" :label="ui('搜索器材')" />

    <!-- 左列品牌 / 相机，右列所点相机用过的镜头；勾选三态联动 -->
    <CheckBrowser
      :tree="tree"
      :states="states"
      :leaf-depth="2"
      :query="query"
      :browse-label="ui('按品牌、相机、镜头选择')"
      :left-title="ui('品牌 / 相机')"
      :right-title="ui('镜头')"
      :right-hint="ui('在左侧点选相机后，这里显示它用过的镜头。')"
      :right-empty-text="ui('这台相机没有镜头信息。')"
      :empty-text="ui('没有相机信息。')"
      :search-empty-text="ui('没有匹配的器材。')"
      @toggle="toggle"
    />

    <FilterTip>{{ ui('勾选相机即包含它的全部照片，勾选镜头则只含这台相机配这支镜头的照片；多项满足任一即可；不选表示不限。') }}</FilterTip>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../../composables/uiText'
/**
 * 器材编辑浮层：顶部一个搜索框，下面是两列分级浏览（左列 品牌 → 相机，右列所点相机用过的镜头），
 * 勾选为三态：勾品牌 = 该品牌所有相机，勾相机 = 这台相机的全部照片，在相机下勾镜头 = 相机 + 镜头组合。
 * 品牌来自 EXIF Make 的统一归一化（服务端），条件里存品牌名、相机型号（Model）和镜头型号（LensModel）。
 */
import { computed, ref } from 'vue'
import type { GearBrandFacet, PhotoFilter } from '../../../utils/suggestionsApi'
import { buildGearTree, gearStates, toggleGearNode } from '../../../utils/gearSelection'
import CheckBrowser from './CheckBrowser.vue'
import FilterSearch from './FilterSearch.vue'
import FilterTip from './FilterTip.vue'

const props = defineProps<{
  filter: PhotoFilter
  gear: GearBrandFacet[]
}>()

const emit = defineEmits<{ (e: 'change', next: PhotoFilter): void }>()

const query = ref('')
const hasGear = computed(() => !!(props.filter.cameraBrands?.length || props.filter.cameras?.length || props.filter.cameraLenses?.length || props.filter.lenses?.length))

const tree = computed(() => buildGearTree(props.gear))
const states = computed(() => gearStates(tree.value, props.filter, props.gear))

function toggle(key: string) {
  emit('change', toggleGearNode(tree.value, props.filter, props.gear, key))
}

function clearGear() {
  const next: PhotoFilter = { ...props.filter }
  delete next.cameraBrands
  delete next.cameras
  delete next.cameraLenses
  delete next.lenses
  emit('change', next)
}
</script>

<style scoped>
.gr {
  width: 620px;
  max-width: 100%;
  display: grid;
  gap: 10px;
}

.gr-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.gr-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--p-text);
}

.gr-clear {
  min-height: 28px;
  padding: 0 8px;
  font-size: 13px;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.gr-clear:hover {
  color: var(--p-text);
}

.gr-clear:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}
</style>

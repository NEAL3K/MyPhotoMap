<template>
  <DialogShell :title="ui('新建相册')" :width="980" :busy="busy" initial-focus=".sc-input" @close="emit('close')">
    <div @keydown.enter="onEnter">
      <p v-if="gallery?.loadFailed && !gallery.items.length" role="status">{{ gallery.refreshing ? ui('加载中…') : ui('读取照片失败') }}</p>
      <AlbumFields
        v-else
        :key="gallery?.databaseId ?? ''"
        :gallery-preview="!!gallery"
        :preview-version="gallery?.version"
        :preview-paused="unavailable ?? (needsReview ? 'review' : undefined)"
        @denied="gallery?.invalidateLibrary()"
        v-model:name="name"
        v-model:description="description"
        :filter="filter"
        @update:filter="updateFilter"
        v-model:valid="valid"
        :base-filter="EMPTY_BASE"
        :initial-filter="filter"
        :reset-label="ui('清空条件')"
        empty-soft
        preview-empty-text=""
        :empty-hint="ui('至少设置一项条件。')"
      />
      <p v-if="error" class="ac-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">{{ ui('取消') }}</button>
      <span class="tip-host" v-tooltip="disabledReason">
        <button type="button" class="ds-btn primary" :disabled="!canCreate" @click="create">{{ busy ? ui('正在创建…') : ui('创建') }}</button>
      </span>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 相册墙「新建相册」对话框：从空范围开始按条件创建相册，表单复用 AlbumFields。
 * 起止日期可留空或只填一头，地点只有「不限地点 / 指定城市」两种；至少要设一项条件，避免建出「全部照片」的相册。
 * 创建时 sourcePresetIds 为空（走 POST /api/albums），成功后由 createAlbumWithFilter 登记新建动画。
 */
import { computed, ref, watch } from 'vue'
import type { usePhotosStore } from '../../stores/photos'
import AlbumFields from './AlbumFields.vue'
import DialogShell from './DialogShell.vue'
import { cleanFilter, filterSignature } from '../../utils/filterSummary'
import type { AlbumSummary } from '../../utils/albumsApi'
import { createAlbumWithFilter, type PhotoFilter } from '../../utils/suggestionsApi'

const props = defineProps<{
  /** 从画廊「存成相册」打开时带入的初始筛选条件 */
  initialFilter?: PhotoFilter
  gallery?: Pick<ReturnType<typeof usePhotosStore>, 'items' | 'writesInvalid' | 'loadFailed' | 'refreshing' | 'version' | 'databaseId' | 'fetchAll' | 'invalidateLibrary'>
}>()

const emit = defineEmits<{ (e: 'close'): void; (e: 'done', album: AlbumSummary): void }>()

const EMPTY_BASE: PhotoFilter = {}
const unavailable = computed(() => {
  if (props.gallery?.refreshing) return 'loading'
  if (props.gallery?.loadFailed) return 'failed'
  if (props.gallery?.writesInvalid) return 'loading'
})

const name = ref('')
const description = ref('')
const filter = ref<PhotoFilter | null>(cleanFilter(props.initialFilter))
const valid = ref(false)
const busy = ref(false)
const error = ref('')

// 清库后同一个编号可能已经指向另一地点。只撤下组号，不替用户确认放宽后的范围。
const needsReview = ref(false)
watch(() => props.gallery?.databaseId, (id, previous) => {
  if (!previous || !id || !filter.value?.placeGroupIds?.length) return
  filter.value = cleanFilter({ ...filter.value, placeGroupIds: undefined })
  needsReview.value = true
  error.value = ''
}, { flush: 'sync' })

function updateFilter(next: PhotoFilter | null) {
  // 表单重新挂载时也会回传初值；改名、重试或原样关闭弹层都不算改过条件。
  if (needsReview.value && filterSignature(next) !== filterSignature(filter.value)) needsReview.value = false
  filter.value = next
}

const hasCondition = computed(() => !!filter.value && Object.keys(filter.value).length > 0)
const missingDatabase = computed(() => props.gallery && !props.gallery.databaseId && filter.value?.placeGroupIds?.length)
const canCreate = computed(() => !needsReview.value && !missingDatabase.value && !unavailable.value && !busy.value && !!name.value.trim() && valid.value && hasCondition.value)

const disabledReason = computed(() => {
  if (busy.value) return ''
  if (unavailable.value) return unavailable.value === 'failed' ? ui('读取照片失败') : ui('加载中…')
  if (missingDatabase.value) return ui('读取照片失败')
  if (needsReview.value) return ui('地点组已失效，请重新选择地点组或修改收纳条件。')
  if (!valid.value && hasCondition.value) return ui('开始日期不能晚于结束日期')
  if (!hasCondition.value) return ui('请先设置收纳范围')
  if (!name.value.trim()) return ui('请填写相册名称')
  return ''
})

async function create() {
  if (!canCreate.value || !filter.value) return
  busy.value = true
  error.value = ''
  const databaseId = filter.value.placeGroupIds?.length ? props.gallery?.databaseId ?? undefined : undefined
  try {
    const desc = description.value.trim()
    const album = await createAlbumWithFilter({
      name: name.value.trim(),
      description: desc || null,
      filter: filter.value,
    }, databaseId)
    if (databaseId && databaseId !== props.gallery?.databaseId) return
    emit('done', album)
  } catch (e: any) {
    if (databaseId && databaseId !== props.gallery?.databaseId) return
    if (databaseId && e?.status === 412) {
      // 可能尚未收到清库通知。先重新核实数据库，不能自动重发建册。
      void props.gallery?.fetchAll(true)
    } else {
      error.value = e?.message || ui('创建失败')
    }
  } finally {
    busy.value = false
  }
}

// 在名称、说明这类单行输入框里按回车就创建
function onEnter(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t instanceof HTMLInputElement && t.type === 'text') {
    e.preventDefault()
    create()
  }
}
</script>

<style scoped>
.ac-error {
  margin: 12px 0 0;
  font-size: 13px;
  color: #b4472c;
}

html.dark .ac-error {
  color: #e48a6c;
}
</style>

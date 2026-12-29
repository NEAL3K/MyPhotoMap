<template>
  <DialogShell :title="ui('新建相册')" :width="980" :busy="busy || confirmOpen" :inert="confirmOpen" initial-focus=".sc-input" @close="emit('close')">
    <div @keydown.enter="onEnter">
      <AlbumFields
        ref="fields"
        v-model:name="name"
        v-model:description="description"
        v-model:filter="filter"
        v-model:valid="valid"
        :base-filter="EMPTY_BASE"
        :initial-filter="initialClean"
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
  <ConfirmDialog v-if="confirmOpen" :title="ui('有未保存的修改')" :message="ui('放弃后，这些修改将丢失。')"
    :cancel-label="ui('继续编辑')" :confirm-label="ui('放弃修改')" danger @cancel="decide(false)" @confirm="decide(true)" />
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 相册墙「新建相册」对话框：从空范围开始按条件创建相册，表单复用 AlbumFields。
 * 起止日期可留空或只填一头，地点只有「不限地点 / 指定城市」两种；至少要设一项条件，避免建出「全部照片」的相册。
 * 创建时 sourcePresetIds 为空（走 POST /api/albums），成功后由 createAlbumWithFilter 登记新建动画。
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { onBeforeRouteUpdate, useRouter } from 'vue-router'
import AlbumFields from './AlbumFields.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import DialogShell from './DialogShell.vue'
import { useAlbumDraftGuard } from './albumDraftGuard'
import type { usePhotosStore } from '../../stores/photos'
import { cleanFilter } from '../../utils/filterSummary'
import type { AlbumSummary } from '../../utils/albumsApi'
import { createAlbumWithFilter, type PhotoFilter } from '../../utils/suggestionsApi'

const props = defineProps<{
  blocked?: boolean
  gallery?: ReturnType<typeof usePhotosStore>
  /** 从画廊「存成相册」打开时带入的初始筛选条件 */
  initialFilter?: PhotoFilter
}>()

const emit = defineEmits<{ (e: 'close'): void; (e: 'done', album: AlbumSummary): void }>()

const EMPTY_BASE: PhotoFilter = {}
const initialClean = cleanFilter(props.initialFilter)

const name = ref('')
const description = ref('')
const filter = ref<PhotoFilter | null>(cleanFilter(initialClean))
const valid = ref(false)
const busy = ref(false)
const error = ref('')

const fields = ref<InstanceType<typeof AlbumFields> | null>(null)
const { confirmOpen, beforeUpdate, decide, blocked } = useAlbumDraftGuard(initialClean, () => ({
  name: name.value, description: description.value, filter: filter.value, busy: busy.value,
}), props.initialFilter ? useRouter() : undefined)
// 只有从画廊带入条件时才注册。主动取消仍直接关闭，卸载后不留下路由守卫。
if (props.initialFilter) {
  onBeforeRouteUpdate(to => {
    const result = beforeUpdate(to.query)
    if (confirmOpen.value) fields.value?.closePopover()
    return result
  })
  // 按住 Esc / 回车继续编辑时，焦点恢复后的自动连发不能关掉草稿或直接创建。
  let confirmKey = ''
  const guardRepeat = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' && event.key !== 'Enter') return
    if (!event.repeat) confirmKey = confirmOpen.value ? event.key : ''
    else if (confirmKey === event.key) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }
  window.addEventListener('keydown', guardRepeat, true)
  onBeforeUnmount(() => window.removeEventListener('keydown', guardRepeat, true))
}

// 画廊中的地点组编号只属于打开窗口时的数据库。其他建册入口不依赖画廊。
const databaseId = props.gallery?.databaseId
const missingDatabase = computed(() => props.gallery && filter.value?.placeGroupIds?.length &&
  (!databaseId || databaseId !== props.gallery.databaseId))
const hasCondition = computed(() => !!filter.value && Object.keys(filter.value).length > 0)
const canCreate = computed(() => !props.blocked && !missingDatabase.value && !busy.value && !blocked.value && !confirmOpen.value && !!name.value.trim() && valid.value && hasCondition.value)

const disabledReason = computed(() => {
  if (busy.value) return ''
  if (missingDatabase.value) return ui('读取照片失败')
  if (!valid.value && hasCondition.value) return ui('开始日期不能晚于结束日期')
  if (!hasCondition.value) return ui('请先设置收纳范围')
  if (!name.value.trim()) return ui('请填写相册名称')
  return ''
})

async function create() {
  if (!canCreate.value || !filter.value) return
  busy.value = true
  error.value = ''
  try {
    const desc = description.value.trim()
    const album = await createAlbumWithFilter({
      name: name.value.trim(),
      description: desc || null,
      filter: filter.value,
    }, filter.value.placeGroupIds?.length ? databaseId ?? undefined : undefined)
    if (databaseId !== props.gallery?.databaseId) return
    emit('done', album)
  } catch (e: any) {
    if (databaseId !== props.gallery?.databaseId) return
    // 通知可能迟到，仅重读核实；不能用新库的同号地点组再发一次。
    if (databaseId && e?.status === 412) void props.gallery?.fetchAll(true)
    else error.value = e?.message || ui('创建失败')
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

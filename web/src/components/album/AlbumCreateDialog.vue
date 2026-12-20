<template>
  <DialogShell title="新建相册" :width="560" :busy="busy" initial-focus=".sc-input" @close="emit('close')">
    <div @keydown.enter="onEnter">
      <AlbumFields
        v-model:name="name"
        v-model:description="description"
        v-model:filter="filter"
        v-model:valid="valid"
        :base-filter="EMPTY_BASE"
        name-placeholder="必填"
        all-text="不限地点，含无定位照片"
        reset-label="清空条件"
        show-date-span
        empty-soft
        preview-empty-text="请先设置收纳范围"
        empty-hint="先选一个范围（日期、城市或只收成片），不能建出收录全部照片的相册。"
      />
      <p v-if="error" class="ac-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">取消</button>
      <span class="tip-host" v-tooltip="disabledReason">
        <button type="button" class="ds-btn primary" :disabled="!canCreate" @click="create">{{ busy ? '正在创建…' : '创建' }}</button>
      </span>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
/**
 * 相册墙「新建相册」对话框：从空范围开始按条件创建相册，表单复用 AlbumFields。
 * 起止日期可留空或只填一头，地点只有「不限地点 / 指定城市」两种；至少要设一项条件，避免建出「全部照片」的相册。
 * 创建时 sourcePresetIds 为空（走 POST /api/albums），成功后由 createAlbumWithFilter 登记新建动画。
 */
import { computed, ref } from 'vue'
import AlbumFields from './AlbumFields.vue'
import DialogShell from './DialogShell.vue'
import type { AlbumSummary } from '../../utils/albumsApi'
import { createAlbumWithFilter, type PhotoFilter } from '../../utils/suggestionsApi'

const emit = defineEmits<{ (e: 'close'): void; (e: 'done', album: AlbumSummary): void }>()

const EMPTY_BASE: PhotoFilter = {}

const name = ref('')
const description = ref('')
const filter = ref<PhotoFilter | null>({})
const valid = ref(false)
const busy = ref(false)
const error = ref('')

const hasCondition = computed(() => !!filter.value && Object.keys(filter.value).length > 0)
const canCreate = computed(() => !busy.value && !!name.value.trim() && valid.value && hasCondition.value)

const disabledReason = computed(() => {
  if (busy.value) return ''
  if (!valid.value && hasCondition.value) return '开始日期不能晚于结束日期'
  if (!hasCondition.value) return '请先在下方设置收纳范围'
  if (!name.value.trim()) return '请填写相册名称'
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
    })
    emit('done', album)
  } catch (e: any) {
    error.value = e?.message || '没能创建相册'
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

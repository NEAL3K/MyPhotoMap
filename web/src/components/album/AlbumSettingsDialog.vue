<template>
  <DialogShell :title="ui('相册设置')" :width="980" :busy="busy" initial-focus=".sc-input" @close="emit('close')">
    <div @keydown.enter="onEnter">
      <AlbumFields
        v-model:name="name"
        v-model:description="description"
        v-model:filter="filter"
        v-model:valid="valid"
        v-model:cover-id="coverId"
        v-model:auto-cover-id="autoCoverId"
        v-model:cover-failed="coverFailed"
        v-model:cover-pending="coverPending"
        :cover-for="{ albumId: album.id }"
        :base-filter="album.filter"
        :reset-label="ui('回到原来的范围')"
        :range-hint="ui('此前手动加入、移出的照片不受影响，仅调整按条件收进的部分。')"
      />
      <p v-if="!album.filter" class="as-note">{{ ui('该相册没有收纳条件，仅含手动加入的照片。') }}</p>
      <p v-if="error" class="as-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">{{ ui('取消') }}</button>
      <button type="button" class="ds-btn primary" :disabled="!canSave" @click="save">{{ busy ? ui('正在保存…') : ui('保存') }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 相册设置：改名称、说明、封面；按条件收纳的相册还能改收纳范围（表单见 AlbumFields，建议确认也用它）。
 * 没有收纳范围的相册（合并出来的、手动建的）没有收纳范围一节。右侧列出的是实际成员，封面从中选。
 * 改了范围后，之前手动加入、移出的记录保持不变。只提交改过的字段。
 */
import { computed, ref } from 'vue'
import AlbumFields from './AlbumFields.vue'
import DialogShell from './DialogShell.vue'
import { filterSignature } from '../../utils/filterSummary'
import { updateAlbum, type AlbumSummary } from '../../utils/albumsApi'
import type { PhotoFilter } from '../../utils/suggestionsApi'

const props = defineProps<{ album: AlbumSummary }>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'saved', album: AlbumSummary): void }>()

const name = ref(props.album.name)
const description = ref(props.album.description ?? '')
const filter = ref<PhotoFilter | null>(props.album.filter)
const valid = ref(true)
const busy = ref(false)
const error = ref('')
const autoCoverId = ref<string | null>(null)
const coverPending = ref(false)
const coverFailed = ref(false)
const coverId = ref<string | null>(props.album.coverSelectedId)

// 范围是否和相册现有的不同：按规范化后的内容比较（键顺序、空列表不算差别）
const filterChanged = computed(() => !!props.album.filter && filterSignature(filter.value) !== filterSignature(props.album.filter))

const patch = computed(() => {
  const p: { name?: string; description?: string | null; filter?: PhotoFilter; coverPhotoId?: string | null; autoCoverId?: string } = {}
  if (name.value.trim() !== props.album.name) p.name = name.value.trim()
  if ((description.value.trim() || null) !== (props.album.description ?? null)) p.description = description.value.trim() || null
  if (filterChanged.value && filter.value) p.filter = filter.value
  if (coverFailed.value) return p
  if (autoCoverId.value) p.autoCoverId = autoCoverId.value
  else if (coverId.value !== props.album.coverSelectedId) p.coverPhotoId = coverId.value
  return p
})

const canSave = computed(() => !busy.value && !coverPending.value && !!name.value.trim() && valid.value)

async function save() {
  if (!canSave.value) return
  if (!Object.keys(patch.value).length) {
    emit('close') // 什么都没改
    return
  }
  busy.value = true
  error.value = ''
  try {
    emit('saved', await updateAlbum(props.album.id, patch.value))
  } catch (e: any) {
    error.value = e?.message || ui('保存失败')
    busy.value = false
  }
}

// 在名称、说明这类单行输入框里按回车就保存
function onEnter(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t instanceof HTMLInputElement && t.type === 'text') {
    e.preventDefault()
    save()
  }
}
</script>

<style scoped>
.as-note {
  margin: 14px 0 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--p-muted);
}

.as-error {
  margin: 12px 0 0;
  font-size: 13px;
  color: #b4472c;
}

:global(.dark .as-error) {
  color: #e48a6c;
}
</style>

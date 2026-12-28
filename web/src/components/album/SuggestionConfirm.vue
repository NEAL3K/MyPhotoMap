<template>
  <div class="sc">
    <AlbumFields
      v-model:name="name"
      v-model:description="description"
      v-model:filter="filter"
      v-model:changed="changed"
      v-model:valid="valid"
      v-model:cover-id="coverId"
      :cover-for="{}"
      :base-filter="baseFilter"
      compact
      require-dates
      :suggested-places-text="suggestedPlacesShort"
      :place-default-tab="baseFilter.placeGroupIds?.length ? 'groups' : 'tree'"
      :reset-label="ui('回到建议的范围')"
      :range-hint="ui('修改范围后将按新范围单独创建相册，不影响该建议所属的预设。')"
    >
      <template #intro>
        <p class="sc-reason">{{ reasonText }}</p>
      </template>
    </AlbumFields>

    <p v-if="error" class="sc-error" role="alert">{{ error }}</p>

    <div class="sc-actions">
      <button type="button" class="sg-btn" @click="emit('back')">{{ ui('返回') }}</button>
      <button type="button" class="sg-btn primary" :disabled="!canSubmit" @click="submit">{{ busy ? ui('正在收入…') : ui('收入相册') }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish } from '../../composables/uiText'
/**
 * 单条建议「收入相册」前的确认与微调：改名称、写一句说明、微调收纳范围（起止日期、地点范围、只收成片），
 * 实时预览会收进多少张（这一组表单见 AlbumFields，相册设置也用它）。
 * 没改范围时按建议确认；改了范围就按自定义的范围新建相册，不改动预设。
 */
import { computed, ref } from 'vue'
import AlbumFields from './AlbumFields.vue'
import type { AlbumSummary } from '../../utils/albumsApi'
import {
  suggestionReason,
  confirmSuggestion,
  type PresetParams,
  createAlbumWithFilter,
  type Draft,
  type DraftScope,
  type PhotoFilter,
} from '../../utils/suggestionsApi'

const props = defineProps<{ draft: Draft; params: PresetParams; scope: DraftScope }>()
const emit = defineEmits<{ (e: 'back'): void; (e: 'done', album: AlbumSummary): void }>()

// 表单的起点：建议的日期范围，加上建议的地点
const baseFilter: PhotoFilter = {
  dateFrom: props.draft.dateFrom,
  dateTo: props.draft.dateTo,
  ...(props.draft.suggestedFilter.placeGroupIds?.length ? { placeGroupIds: [...props.draft.suggestedFilter.placeGroupIds] } : {}),
  ...(props.draft.suggestedFilter.cities?.length ? { cities: [...props.draft.suggestedFilter.cities] } : {}),
}

const name = ref(props.draft.title)
const description = ref('')
const filter = ref<PhotoFilter | null>(null)
const changed = ref(false)
const valid = ref(true)
const busy = ref(false)
const error = ref('')
const coverId = ref<string | null>(null)

const reasonText = computed(() => suggestionReason(props.draft, props.params))

const suggestedPlacesShort = computed(() => {
  const f = props.draft.suggestedFilter
  const places = props.draft.metrics.topPlaces.map((p) => p.name)
  const count = f.placeGroupIds?.length ?? 0
  if (!count) return ''
  const head = places.slice(0, 2).join(isEnglish.value ? ', ' : '、')
  if (count > 2 || places.length > 2) return ui('{0} 等 {1} 处', head, count)
  return head || ui('{0} 处建议地点', count)
})

const canSubmit = computed(() => !busy.value && !!name.value.trim() && valid.value)

async function submit() {
  if (!canSubmit.value || !filter.value) return
  busy.value = true
  error.value = ''
  try {
    const desc = description.value.trim()
    let album: AlbumSummary
    const cover = coverId.value ? { coverPhotoId: coverId.value } : {}
    if (!changed.value) {
      const r = await confirmSuggestion({ ...props.scope, draftId: props.draft.draftId, name: name.value.trim(), ...(desc ? { description: desc } : {}), ...cover })
      album = r.album
    } else {
      album = await createAlbumWithFilter({ name: name.value.trim(), description: desc || null, filter: filter.value, ...cover })
    }
    emit('done', album)
  } catch (e: any) {
    error.value = e?.message || ui('收入相册失败')
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.sc {
  display: grid;
  gap: 16px;
}

.sc-reason {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--p-muted);
}

.sc-error {
  margin: 0;
  font-size: 13px;
  color: #b4472c;
}

:global(.dark .sc-error) {
  color: #e48a6c;
}

.sc-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
</style>

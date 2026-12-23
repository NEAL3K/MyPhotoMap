<template>
  <div class="pe-confirm" v-on="overlay">
    <div ref="panelRef" class="pe-confirm-panel bc" role="dialog" aria-modal="true" aria-label="批量确认推荐的地点" tabindex="-1">
      <h3 class="pe-confirm-title">批量确认</h3>
      <div class="bc-list">
        <label v-for="g in groups" :key="g.id" class="bc-row">
          <input v-model="checked" type="checkbox" :value="g.id" />
          <span class="pe-gthumb"><img v-if="g.photos[0]?.thumbnailUrl" :src="g.photos[0].thumbnailUrl" alt="" loading="lazy" draggable="false" /></span>
          <span class="bc-text">
            <span class="pe-gname">{{ g.suggestions[0].name || UNNAMED_PLACE }}</span>
            <span class="pe-gsub">{{ dayTitle(g.day) }} {{ clockRange(g.startTime, g.endTime) }} · {{ g.photoCount }} 张</span>
          </span>
          <span class="pe-cand-meta">{{ offsetText(g.suggestions[0].offsetMs) }}</span>
        </label>
      </div>
      <p v-if="error" class="pe-hint pe-err" role="alert">{{ error }}</p>
      <div class="pe-confirm-actions">
        <button type="button" class="act-btn quiet" :disabled="saving" @click="emit('close')">取消</button>
        <button type="button" class="act-btn primary" :disabled="saving || !checked.length" @click="save">保存</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 一次确认多段照片的推荐：每段用时间最近的那个，可以逐段去掉勾 */
import { onMounted, ref } from 'vue'
import { useOverlayDismiss } from '../../../composables/overlayDismiss'
import { fillPlaces, offsetText, suggestionPlace, UNNAMED_PLACE, type UnplacedGroup } from '../../../utils/placesApi'
import { clockRange, dayTitle } from './placeText'

const props = defineProps<{ groups: UnplacedGroup[] }>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'saved', previous: unknown[]): void }>()

const panelRef = ref<HTMLElement | null>(null)
const checked = ref(props.groups.map((g) => g.id))
const saving = ref(false)
const error = ref('')
onMounted(() => panelRef.value?.focus())
const overlay = useOverlayDismiss(() => { if (!saving.value) emit('close') })

async function save() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    const on = new Set(checked.value)
    const r = await fillPlaces(props.groups.filter((g) => on.has(g.id)).map((g) => ({ photoIds: g.photos.map((p) => p.id), place: suggestionPlace(g.suggestions[0]) })))
    emit('saved', r.previous)
  } catch (e: any) {
    error.value = `保存失败：${e?.message || String(e)}`
    saving.value = false
  }
}
</script>

<style scoped>
.bc {
  width: 520px;
  max-height: 100%;
  outline: none;
}

.bc-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.bc-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 4px;
  border-radius: 8px;
  cursor: pointer;
  content-visibility: auto;
  contain-intrinsic-height: 52px;
}

.bc-row:hover {
  background: color-mix(in srgb, var(--ui-bg-accented) 60%, transparent);
}

.bc-row input {
  width: 16px;
  height: 16px;
  accent-color: var(--ui-text-highlighted);
}

.bc-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
</style>

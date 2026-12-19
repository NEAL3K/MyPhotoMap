<template>
  <DialogShell :title="action === 'move' ? '移到新相册' : '复制成新相册'" :width="520" :busy="busy" initial-focus=".sc-input" @close="emit('close')">
    <div @keydown.enter="onEnter">
      <p class="sd-intro">{{ intro }}</p>
      <p v-if="emptiesSource" class="sd-warn">选中的是这本相册的全部照片，移走后原相册会变成空相册。</p>
      <AlbumFields v-model:name="name" v-model:description="description" :base-filter="null" />
      <p v-if="error" class="sd-error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" @click="emit('close')">取消</button>
      <button type="button" class="ds-btn primary" :disabled="!canSubmit" @click="submit">{{ busy ? '正在建立…' : action === 'move' ? '移到新相册' : '复制成新相册' }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
/**
 * 拆分的确认框：给新相册起名（默认「原相册名 · 拆分」）、写一句说明，然后建立新相册。
 * 名称和说明用相册设置、建议确认共用的表单（AlbumFields），以后表单里新增的设置项这里自然也有。
 * 「移到新相册」时原相册对这些照片记手动移出；「复制成新相册」时原相册不动。
 */
import { computed, ref } from 'vue'
import AlbumFields from './AlbumFields.vue'
import DialogShell from './DialogShell.vue'
import { splitAlbum, type AlbumSummary } from '../../utils/albumsApi'

const MAX_NAME = 100
const SUFFIX = ' · 拆分'

const props = defineProps<{
  album: AlbumSummary
  ids: string[]
  action: 'move' | 'copy'
  /** 原相册里一共有多少张（用来提示「全部移走」） */
  total: number
}>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'done', created: AlbumSummary, action: 'move' | 'copy', count: number): void }>()

// 原名太长时截短，免得加上后缀超过名称上限
const name = ref(props.album.name.slice(0, MAX_NAME - SUFFIX.length) + SUFFIX)
const description = ref('')
const busy = ref(false)
const error = ref('')

const intro = computed(() => props.action === 'move'
  ? `把选中的 ${props.ids.length} 张照片移到一本新相册，原相册里不再有它们。`
  : `把选中的 ${props.ids.length} 张照片复制成一本新相册，原相册保持不变。`)
const emptiesSource = computed(() => props.action === 'move' && props.ids.length >= props.total)
const canSubmit = computed(() => !busy.value && !!name.value.trim())

async function submit() {
  if (!canSubmit.value) return
  busy.value = true
  error.value = ''
  try {
    const created = await splitAlbum(props.album.id, props.ids, props.action, {
      name: name.value.trim(),
      description: description.value.trim() || null,
    })
    emit('done', created, props.action, props.ids.length)
  } catch (e: any) {
    error.value = `没能建立新相册：${e?.message || '未知错误'}。半途建起的新相册已撤回，可以再试一次。`
    busy.value = false
  }
}

// 在名称、说明这类单行输入框里按回车就确认
function onEnter(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t instanceof HTMLInputElement && t.type === 'text') {
    e.preventDefault()
    submit()
  }
}
</script>

<style scoped>
.sd-intro {
  margin: 0 0 14px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--p-text);
}

.sd-warn {
  margin: -6px 0 14px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--p-muted);
}

.sd-error {
  margin: 12px 0 0;
  font-size: 13px;
  color: #b4472c;
}

:global(.dark .sd-error) {
  color: #e48a6c;
}
</style>

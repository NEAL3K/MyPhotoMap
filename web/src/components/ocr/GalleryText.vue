<template>
  <DialogShell v-if="albums || error" :title="ui('按字找图')" :width="420" @close="cancel">
    <p v-if="error" role="alert">{{ error }}</p>
    <template v-else-if="albums?.length">
      <button v-for="album in albums" :key="album.id" type="button" class="choice"
        @click="choose(album.id)">{{ album.name }}</button>
    </template>
    <p v-else>{{ ui('尚未选择文字搜索范围') }}</p>
    <template #footer>
      <button type="button" class="ds-btn" @click="cancel">{{ ui('取消') }}</button>
      <button v-if="!error && !albums?.length" type="button" class="ds-btn primary" @click="settings">
        {{ ui('选择相册') }}
      </button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ui } from '../../composables/uiText'
import { usePhotosStore } from '../../stores/photos'
import DialogShell from '../album/DialogShell.vue'
import { manage, ocr, useTextEvents, type Search } from './api'
import { openAlbumSearch } from './gallerySearch'

const store = usePhotosStore()
const router = useRouter()
const albums = shallowRef<Search['albums']>()
const error = ref('')
let query = ''
let request = 0
let choosing = false

function cancel() {
  ++request
  choosing = false
  query = ''
  albums.value = undefined
  error.value = ''
}
function settings() {
  cancel()
  if (manage()) void router.push('/albums')
}
function receive(event: Event) {
  const value = (event as CustomEvent).detail?.query
  if (typeof value !== 'string' || store.writesInvalid || router.currentRoute.value.path !== '/gallery') return
  event.preventDefault()
  cancel()
  query = value
  void choose('auto')
}
watch(() => [store.databaseId, store.libraryRevision, store.writesInvalid], cancel, { flush: 'sync' })
useTextEvents(() => { if (albums.value && !choosing) void choose('refresh') })
async function choose(id: number | 'auto' | 'refresh') {
  const seq = ++request
  choosing = typeof id === 'number'
  try {
    // 选择期间可能从设置中移除了这本相册，跳转前重新确认。
    const list = await ocr<Search['albums']>('albums', { databaseId: store.databaseId })
    if (seq !== request || store.writesInvalid) return
    const selected = id === 'auto' && list.length === 1 ? list[0] : list.find(a => a.id === id)
    if (!selected) {
      albums.value = list
      return
    }
    await openAlbumSearch(router, store, selected.id, query, () => seq === request)
  } catch (e) {
    if (seq === request) error.value = (e as Error).message
  } finally {
    if (seq === request) choosing = false
  }
}
onMounted(() => {
  window.addEventListener('mpm-search-ocr', receive)
  document.documentElement.dataset.mpmSearchOcr = 'ready'
})
onBeforeUnmount(() => {
  delete document.documentElement.dataset.mpmSearchOcr
  window.removeEventListener('mpm-search-ocr', receive)
  cancel()
})
</script>

<style scoped>
.choice {
  display: block; width: 100%; padding: 10px 12px; text-align: left; overflow-wrap: anywhere;
  border: 0; border-radius: 8px; background: transparent; font: inherit; color: inherit; cursor: pointer;
}
.choice:hover, .choice:focus-visible { background: color-mix(in srgb, currentColor 8%, transparent); }
p { margin: 0; font-size: 15px; }
</style>

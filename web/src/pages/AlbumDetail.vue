<template>
  <AlbumPageShell :ambient-image="ambientImage">
    <AlbumInterior v-if="state === 'ready' && !waitingForPhotos" :photos="photos" :title="title" :album="album" :start-split="startSplit" @deleted="onDeleted" />

    <div v-else ref="noteEl" class="note">
      <template v-if="state === 'missing'">
        <p class="note-title">{{ ui('这本相册不存在了') }}</p>
        <RouterLink to="/albums" class="back">{{ ui('← 回到相册墙') }}</RouterLink>
      </template>
      <template v-else-if="state === 'ready' && store.error">
        <p class="note-title">{{ ui('读取失败') }}</p>
        <p class="note-text is-error">{{ store.error }}</p>
        <RouterLink to="/albums" class="back">{{ ui('← 回到相册墙') }}</RouterLink>
      </template>
      <template v-else-if="state === 'error'">
        <p class="note-title">{{ ui('读取失败') }}</p>
        <p class="note-text is-error">{{ error }}</p>
        <RouterLink to="/albums" class="back">{{ ui('← 回到相册墙') }}</RouterLink>
      </template>
      <p v-else class="note-text">{{ ui('读取中…') }}</p>
    </div>
  </AlbumPageShell>
</template>

<script setup lang="ts">
import { useFirstPage } from '../composables/firstPage'
import { ui } from '../composables/uiText'
/**
 * 相册内页：/albums/:id 是一本相册，/albums/loose 是散页。
 * 成员 id 从相册接口读，照片本身（缩略图、EXIF 等）取自照片库，再交给 AlbumInterior 渲染。
 * 相册在别处被改动、删除时自动刷新；在抬头的「⋯」菜单里删除后回到相册墙。
 */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import AlbumPageShell from '../components/album/AlbumPageShell.vue'
import AlbumInterior from '../components/album/AlbumInterior.vue'
import { useAppEvents } from '../composables/appEvents'
import { returnReaderFocus } from '../composables/readerFocus'
import { usePhotosStore, type Photo } from '../stores/photos'
import { AlbumNotFoundError, fetchAlbum, fetchMemberIds, type AlbumSummary } from '../utils/albumsApi'
import { setPendingDelete } from '../utils/pendingAlbumDelete'

const store = usePhotosStore()
const route = useRoute()
const router = useRouter()

// 地址里的 id：'loose' 或正整数；其他写法都当作找不到
const target = computed<number | 'loose' | null>(() => {
  const raw = String(route.params.id ?? '')
  if (raw === 'loose') return 'loose'
  return /^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : null
})

// 从相册墙的菜单选「拆分」进来时地址带 ?split=1：进入后直接切到选择状态，并把它从地址里去掉，刷新页面不会再次进入
const startSplit = route.query.split === '1'
if (startSplit) router.replace({ query: {} })

const state = ref<'loading' | 'ready' | 'missing' | 'error'>('loading')
const error = ref('')
const title = ref('')
const album = ref<AlbumSummary | null>(null) // 散页为 null
const memberIds = shallowRef<string[]>([])
const coverId = ref<string | null>(null)

const noteEl = ref<HTMLElement | null>(null)

let seq = 0
let gone = false // 这本相册刚被删除、正在回相册墙：不再读取，免得闪出“相册不存在”
let read: AbortController | undefined
onBeforeUnmount(() => {
  gone = true
  seq++
  read?.abort()
})
async function load(initial = false) {
  if (gone) return
  const mine = ++seq
  const id = target.value
  if (initial) state.value = 'loading'
  if (id == null) {
    state.value = 'missing'
    return
  }
  try {
    read?.abort()
    read = new AbortController()
    const [fetched, ids] = await Promise.all([
      id === 'loose' ? null : fetchAlbum(id, read.signal),
      fetchMemberIds(id, read.signal),
    ])
    if (mine !== seq || gone) return
    album.value = fetched
    title.value = fetched ? fetched.name : ui('散页')
    coverId.value = fetched?.coverPhotoId ?? null
    memberIds.value = ids
    if (initial && ids.length > 1000) {
      // 先匹配编号，下一帧再分组、排版。页面已离开时不挂载画布。
      void photos.value
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)))
      if (mine !== seq || gone) return
    }
    state.value = 'ready'
  } catch (e: any) {
    if (mine !== seq) return
    if (e instanceof AlbumNotFoundError) {
      // 正读着扉页时相册在别处被删：整个内页都换掉了，焦点交给「回到相册墙」
      const close = () => { state.value = 'missing' }
      if (document.querySelector('.album-reader')) returnReaderFocus(close, () => noteEl.value?.querySelector('a'), false)
      else close()
    } else if (state.value !== 'ready') {
      // 已经显示着内容时，刷新失败就保持现状
      error.value = e?.message || String(e)
      state.value = 'error'
    }
  }
}

// 在内页里删除了这本相册：回到相册墙，销毁动画由相册墙播
function onDeleted(deleted: AlbumSummary) {
  gone = true
  seq++ // 作废还在路上的读取
  setPendingDelete(deleted)
  router.push('/albums')
}

// 成员 id → 照片库里的照片；照片库里没有的（比如刚被移出图库）忽略
const photos = computed<Photo[]>(() => {
  // 列表换代时重建。编号不可变，只给当前成员保留响应式照片。
  const items = store.items
  const byId = new Map<string, number>()
  toRaw(items).forEach((p, i) => byId.set(p.id, i))
  const out: Photo[] = []
  for (const id of memberIds.value) {
    const index = byId.get(id)
    if (index !== undefined) out.push(items[index])
  }
  return out
})

// 看片台的封面微光：相册封面的缩略图；没有封面（散页）时用第一张成片，再没有就用第一张
const ambientImage = computed(() => {
  const list = photos.value
  const cover = album.value ? list.find(p => p.id === coverId.value) : list.find(p => p.isFinal === 1) ?? list[0]
  return cover?.thumbnailUrl
})

// 照片库还在读取时先不渲染内页，免得闪一下“相册是空的”
const waitingForPhotos = computed(() => store.loading && store.items.length === 0)

onMounted(() => {
  load(true)
  if (store.items.length === 0 && !store.loading) store.fetchAll()
})

// 在相册墙里点另一本相册时组件会复用，id 变了要重新读
watch(target, () => load(true))

// 散页随任何相册的变化而变；一本相册只关心自己（和被删除时的 404）
useAppEvents((e) => {
  if (e.type === 'albums-changed' && target.value !== 'loose' && e.albumId != null && e.albumId !== target.value) return
  load()
})

useFirstPage(() => state.value !== 'loading' && !store.loading)
</script>

<style scoped>
.note {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 0 20px;
  text-align: center;
}

.note-title {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
  color: var(--p-text);
}

.note-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.8;
  color: var(--p-muted);
}

.note-text.is-error {
  color: var(--ui-error, #e5484d);
}

.back {
  font-size: 14px;
  color: var(--p-text);
  text-decoration: underline;
  text-underline-offset: 4px;
}
</style>

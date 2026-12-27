<template>
  <AlbumMenu v-if="menu" :items="menuItems" :x="menu.x" :y="menu.y" :align="menu.align" :label="ui('相册菜单')"
    @select="onSelect" @close="menu = null" />

  <AlbumSettingsDialog v-if="dialog === 'settings' && target" :album="target" @close="closeDialog" @saved="onSaved" />

  <ConfirmDialog v-if="dialog === 'delete' && target" :title="ui('删除相册')" danger :confirm-label="ui('删除')" :busy-label="ui('正在删除…')"
    :message="deleteMessage" :busy="deleting" :error="deleteError" @cancel="closeDialog" @confirm="doDelete" />
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/**
 * 相册菜单和它打开的对话框：相册墙卡片的右键菜单、相册内页抬头的「⋯」共用。
 * 上层调 open(相册, 弹出位置) 打开菜单；选「相册设置」弹设置对话框，选「删除相册」弹确认框，选「拆分」通过 split 交给上层（要在相册内页里选照片）。
 * 保存、删除成功后通过 saved / deleted 告诉上层（列表的刷新另靠服务端的变更通知）。
 */
import { computed, nextTick, ref } from 'vue'
import AlbumMenu, { type AlbumMenuItem } from './AlbumMenu.vue'
import AlbumSettingsDialog from './AlbumSettingsDialog.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { deleteAlbum, type AlbumSummary } from '../../utils/albumsApi'

const emit = defineEmits<{
  (e: 'saved', album: AlbumSummary): void
  (e: 'deleted', album: AlbumSummary): void
  (e: 'split', album: AlbumSummary): void
}>()

// 空相册没有照片可拆，菜单里不出现「拆分」
const menuItems = computed<AlbumMenuItem[]>(() => [
  { key: 'settings', label: ui('相册设置') },
  ...(target.value && target.value.photoCount > 0 ? [{ key: 'split', label: ui('拆分') }] : []),
  { key: 'delete', label: ui('删除相册'), danger: true },
])

const target = ref<AlbumSummary | null>(null)
const menu = ref<{ x: number; y: number; align: 'left' | 'right' } | null>(null)
const dialog = ref<'settings' | 'delete' | null>(null)
let returnTo: HTMLElement | null = null // 打开菜单前焦点所在的元素，对话框关掉后还回去

function open(album: AlbumSummary, at: { x: number; y: number; align?: 'left' | 'right' }) {
  const a = document.activeElement as HTMLElement | null
  returnTo = a && a !== document.body ? a : null
  target.value = album
  dialog.value = null
  menu.value = { x: at.x, y: at.y, align: at.align ?? 'left' }
}

defineExpose({ open })

function onSelect(key: string) {
  menu.value = null
  if (key === 'split' && target.value) {
    emit('split', target.value) // 选照片在相册内页里进行，由上层决定怎么进入
    return
  }
  if (key === 'settings' || key === 'delete') {
    deleteError.value = ''
    dialog.value = key
  }
}

async function closeDialog() {
  dialog.value = null
  await nextTick()
  if (returnTo && returnTo.isConnected) returnTo.focus({ preventScroll: true })
}

function onSaved(album: AlbumSummary) {
  emit('saved', album)
  closeDialog()
}

// ---- 删除 ----
const deleting = ref(false)
const deleteError = ref('')

const deleteMessage = computed(() => {
  const a = target.value
  if (!a) return ''
  const n = a.photoCount
  return ui('删除「{0}」？{1}；如果它来自自动建议，建议会重新出现在列表里。', a.name, n ? ui('其中 {0} 张照片不会被删除', n) : ui('照片不会被删除'))
})

async function doDelete() {
  const a = target.value
  if (!a || deleting.value) return
  deleting.value = true
  deleteError.value = ''
  try {
    await deleteAlbum(a.id)
    dialog.value = null
    emit('deleted', a)
  } catch (e: any) {
    deleteError.value = e?.message || ui('删除失败')
  } finally {
    deleting.value = false
  }
}
</script>

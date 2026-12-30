import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { subscribeAiEvents, subscribeAppEvents, subscribeLibraryEvents } from '../../composables/appEvents'
import { ui } from '../../composables/uiText'
import { aiApi, immichProtocol, type AiCapabilities, type AiState, type ModelFile } from '../../utils/aiApi'
import { fetchAlbums, type AlbumSummary } from '../../utils/albumsApi'
import type { LibraryInfo } from '../library/types'
import { fileId, makeChoices } from './analysis'

export function useAnalysis() {
  const state = shallowRef<AiState>()
  const albums = shallowRef<AlbumSummary[]>([])
  const libraries = shallowRef<LibraryInfo[]>([])
  const choices = computed(() => makeChoices(albums.value, libraries.value))
  const capabilities = shallowRef<AiCapabilities | null>(null)
  const files = shallowRef<ModelFile[]>([])
  const statusError = ref('')
  const choiceError = ref('')
  const serviceError = ref('')
  const checking = ref(false)
  let read = 0, list = 0, probe = 0, closed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function refresh(syncService = false) {
    const id = ++read
    try {
      const next = await aiApi.status()
      if (id !== read) return
      const previous = state.value
      state.value = next
      statusError.value = ''
      if (syncService && previous && !checking.value &&
        (previous.address !== next.address || previous.source !== next.source ||
          JSON.stringify(previous.immich) !== JSON.stringify(next.immich))) void connect()
    } catch (e) {
      if (id === read) statusError.value = (e as Error).message
    }
  }

  async function loadChoices() {
    const id = ++list
    try {
      const [a, result] = await Promise.all([fetchAlbums(), fetch('/api/libraries')])
      if (!result.ok) throw new Error(ui('读取失败（{0}）', result.status))
      const data = await result.json()
      if (id !== list) return
      albums.value = a
      libraries.value = data.libraries
      choiceError.value = ''
    } catch (e) {
      if (id === list) choiceError.value = (e as Error).message
    }
  }

  // 独立服务不通过图库的 WebSocket 广播下载进度。仅下载期间重读清单，结束时重新确认设备和可用性。
  async function catalogue(id: number) {
    try {
      const result = await aiApi.models()
      if (id !== probe) return
      const finished = files.value.some(m => m.status === 'downloading' &&
        result.models.some(r => fileId(r) === fileId(m) && r.ready))
      files.value = result.models
      if (finished) return void connect()
      if (files.value.some(m => m.status === 'downloading')) timer = setTimeout(() => catalogue(id), 1200)
    } catch (e) {
      if (id !== probe) return
      files.value = []
      serviceError.value = (e as Error).message
    }
  }

  async function connect(automatic = false) {
    if (closed) return
    const id = ++probe
    clearTimeout(timer)
    checking.value = true
    serviceError.value = ''
    try {
      const caps = await (automatic ? aiApi.automatic() : aiApi.check())
      if (id !== probe) return
      capabilities.value = caps
      if (caps.protocolVersion === immichProtocol) files.value = []
      else await catalogue(id)
    } catch (e) {
      if (id !== probe) return
      capabilities.value = null
      files.value = []
      serviceError.value = (e as Error).message
    } finally {
      if (id === probe) checking.value = false
    }
  }

  async function reload() {
    await refresh()
    if (closed) return
    if (state.value?.configured) await connect()
    else {
      ++probe
      clearTimeout(timer)
      checking.value = false
      capabilities.value = null
      files.value = []
      serviceError.value = ''
    }
  }
  function reloadAll() {
    void loadChoices()
    void reload()
  }
  const offAi = subscribeAiEvents(e => {
    if (e.type === 'reconnected') reloadAll()
    else void refresh(true)
  })
  const offScope = subscribeAppEvents(e => {
    if (e.type === 'reconnected') return
    void loadChoices()
    void refresh()
  })
  const offLibrary = subscribeLibraryEvents(e => { if (e.type !== 'reconnected') void loadChoices() })
  watch(() => state.value && JSON.stringify(state.value.tasks.map(t => [t.status === 'running', t.error])), (_, before) => {
    if (before && !checking.value && state.value?.configured) void connect()
  })
  onMounted(() => {
    reloadAll()
    window.addEventListener('focus', reloadAll)
  })
  onBeforeUnmount(() => {
    closed = true
    ++read
    ++list
    ++probe
    clearTimeout(timer)
    window.removeEventListener('focus', reloadAll)
    offAi()
    offScope()
    offLibrary()
  })
  return { state, choices, files, capabilities, checking, serviceError, choiceError, statusError, connect, reloadAll, refresh }
}

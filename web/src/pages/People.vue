<template>
  <div class="people-page gallery-theme">
    <PageTopBar :title="ui('人物')" :map-theme="mapTheme" lang="zh" :show-lang="false" variant="page" />
    <div class="sky-band-stars" aria-hidden="true"></div>
    <main>
      <header class="head">
        <button type="button" class="icon-btn back" :aria-label="ui('返回画廊')" @click="leave">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        <h1>{{ ui('人物') }}</h1>
        <div v-if="status" class="head-end">
          <template v-if="!fresh">
            <span v-if="running" class="muted" role="status">{{ progress }}</span>
            <template v-else-if="failure">
              <span class="muted" role="status">{{ failure }}</span>
              <button type="button" class="btn" :disabled="busy" @click="resume">{{ ui('重试') }}</button>
            </template>
            <template v-else-if="!status.enabled">
              <span class="muted">{{ ui('识别已暂停') }}</span>
              <button type="button" class="btn" :disabled="busy" @click="resume">{{ ui('继续识别') }}</button>
            </template>
          </template>
          <button v-if="status.lastOp" type="button" class="icon-btn" v-tooltip.bottom="undoTip" :aria-label="undoTip" :disabled="busy" @click="undo(status.lastOp.id)">
            <UndoIcon />
          </button>
          <button v-if="!fresh" ref="moreRef" type="button" class="icon-btn" :aria-label="ui('更多')" aria-haspopup="menu" :aria-expanded="!!menu" @click="openMenu">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01" /></svg>
          </button>
        </div>
      </header>

      <p v-if="error && !status" class="empty" role="alert">{{ error }}</p>

      <!-- 第一次用：先连上识别服务，再选范围 -->
      <div v-else-if="fresh" class="landing">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20c.6-4 3.6-6 7.5-6s6.9 2 7.5 6" /></svg>
        <h2>{{ ui('按人物查看照片') }}</h2>
        <button v-if="status!.connected" type="button" class="btn primary" @click="scoping = true">{{ ui('选择识别范围') }}</button>
        <button v-else type="button" class="btn primary" @click="openSettings('people', 'address')">{{ ui('连接识别服务') }}</button>
      </div>

      <template v-else-if="status">
        <div class="tabs" role="tablist" :aria-label="ui('人物')">
          <button v-for="t in tabs" :id="`people-tab-${t.id}`" :key="t.id" type="button" role="tab" class="tab" :aria-selected="tab === t.id" @click="setTab(t.id)">
            {{ t.label }}<span class="tab-n">{{ t.n }}</span>
          </button>
        </div>
        <div role="tabpanel" :aria-labelledby="`people-tab-${tab}`">
          <PeoplePending v-if="tab === 'pending'" :people="known" @open="openPhoto" @notice="onNotice" @undo="undo" />
          <PeopleReview v-else-if="tab === 'review'" :people="known" @open="openPhoto" @notice="onNotice" />
          <PeopleKnown v-else-if="people" :people="known" />
        </div>
      </template>
    </main>

    <PhotoViewer v-model:photo-id="viewer.id" :photos="viewerPhotos" :face-ref="viewer.ref" />

    <AlbumMenu v-if="menu" :items="menuItems" :x="menu.x" :y="menu.y" align="right" :label="ui('更多')" @select="onMenu" @close="menu = null" />
    <div class="confirm-host">
      <PeopleScope v-if="scoping" :selected="status?.folders ?? []" @close="scoping = false" />
      <ConfirmDialog v-if="asking" :title="ask.title" :message="ask.message" :confirm-label="ask.confirm" :danger="asking === 'names'" :busy="busy" :error="askError"
        @confirm="runAsk" @cancel="asking = null" />
    </div>
    <AlbumToast :notice="notice" variant="album" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageTopBar from '../components/PageTopBar.vue'
import AlbumMenu, { type AlbumMenuItem } from '../components/album/AlbumMenu.vue'
import AlbumToast from '../components/album/AlbumToast.vue'
import ConfirmDialog from '../components/album/ConfirmDialog.vue'
import PhotoViewer from '../components/gallery/PhotoViewer.vue'
import PeopleKnown from '../components/people/PeopleKnown.vue'
import PeoplePending from '../components/people/PeoplePending.vue'
import PeopleReview from '../components/people/PeopleReview.vue'
import PeopleScope from '../components/people/PeopleScope.vue'
import { usePeoplePage } from '../components/people/usePeoplePage'
import UndoIcon from '../components/trash/UndoIcon.vue'
import { refreshStatus, usePeopleList } from '../composables/people'
import { openSettings } from '../composables/settingsControl'
import { isActive, useTasks } from '../composables/tasks'
import { ui } from '../composables/uiText'
import { displayError } from '../locales/errors'
import { analyseAgain, clearPeople, fetchPeople, pausePeople, startPeople } from '../utils/peopleApi'

/** 人物：逐组确认、核对没有归属的脸、按人物看照片 */
const router = useRouter()
const route = useRoute()
const { mapTheme, status, error, notice, notify, busy, undo, undoTip, viewer, viewerPhotos, openPhoto, onNotice } = usePeoplePage({
  escape: () => leave(),
  blocked: () => scoping.value || !!asking.value || !!menu.value,
})

const { data: people, load } = usePeopleList(fetchPeople)
onMounted(load)
const known = computed(() => people.value ?? [])

// 还没识别过，也没有确认过的人物
const fresh = computed(() => !!status.value && !status.value.enabled && !status.value.hasFaces && !status.value.counts.people)

// ---- 标签 ----
const TABS = ['pending', 'review', 'known'] as const
type Tab = (typeof TABS)[number]
const tab = computed<Tab>(() => TABS.find((t) => t === route.query.tab) ?? 'pending')
const tabs = computed(() => [
  { id: 'pending' as const, label: ui('待确认'), n: status.value!.counts.pending },
  { id: 'review' as const, label: ui('待核对'), n: status.value!.counts.review },
  { id: 'known' as const, label: ui('已确认'), n: status.value!.counts.people },
])
const setTab = (id: Tab) => void router.replace({ query: id === 'pending' ? {} : { tab: id } })

// ---- 识别的进度 ----
const { tasks } = useTasks()
const running = computed(() => tasks.value.find((t) => t.kind === 'faces' && isActive(t)))
const progress = computed(() => {
  const t = running.value
  return !t || t.status === 'queued' ? ui('排队中') : t.total ? ui('正在识别 {0} / {1}', t.processed, t.total) : ui('准备中…')
})
const failure = computed(() => {
  const last = tasks.value.find((t) => t.kind === 'faces')
  return status.value?.enabled && last?.status === 'failed' ? displayError(last.error || ui('未知错误')) : ''
})

async function act(work: () => Promise<unknown>): Promise<string> {
  if (busy.value) return ''
  busy.value = true
  try {
    await work()
    await refreshStatus()
    return ''
  } catch (e) {
    return (e as Error).message
  } finally {
    busy.value = false
  }
}
async function resume() {
  if (!status.value?.connected) return openSettings('people', 'address')
  const failed = await act(() => startPeople())
  if (failed) notify(failed, true)
}

// ---- 更多 ----
const scoping = ref(false)
const moreRef = ref<HTMLElement | null>(null)
const menu = ref<{ x: number; y: number } | null>(null)
function openMenu() {
  const r = moreRef.value!.getBoundingClientRect()
  menu.value = { x: r.right, y: r.bottom + 6 }
}
const menuItems = computed<AlbumMenuItem[]>(() => {
  const s = status.value!
  const items: AlbumMenuItem[] = []
  if (s.connected) items.push({ key: 'scope', label: ui('识别范围') })
  if (running.value) items.push({ key: 'pause', label: ui('暂停识别') })
  if (s.connected && s.hasFaces && !running.value) items.push({ key: 'again', label: ui('重新识别') })
  items.push({ key: 'service', label: ui('识别服务') })
  if (s.hasFaces) items.push({ key: 'faces', label: ui('清除识别结果') })
  if (s.counts.people || s.lastOp) items.push({ key: 'names', label: ui('清除人物'), danger: true })
  return items
})
async function onMenu(key: string) {
  menu.value = null
  if (key === 'scope') scoping.value = true
  else if (key === 'service') openSettings('people')
  else if (key === 'pause') {
    const failed = await act(pausePeople)
    if (failed) notify(failed, true)
  } else {
    askError.value = ''
    asking.value = key as Ask
  }
}

type Ask = 'again' | 'faces' | 'names'
const asking = ref<Ask | null>(null)
const askError = ref('')
const ask = computed(() =>
  asking.value === 'again'
    ? { title: ui('重新识别所选范围？'), message: ui('已确认的人物和更正会保留。'), confirm: ui('重新识别'), run: analyseAgain }
    : asking.value === 'faces'
      ? { title: ui('清除识别结果？'), message: ui('识别会暂停。已确认的人物和更正会保留。'), confirm: ui('清除'), run: () => clearPeople('faces') }
      : { title: ui('清除所有人物？'), message: ui('所有名字、确认和更正都会删除，无法恢复。照片不受影响。'), confirm: ui('清除'), run: () => clearPeople('names') })
async function runAsk() {
  askError.value = await act(ask.value.run)
  if (!askError.value) asking.value = null
}

function leave() {
  // 从画廊来的就后退，筛选条件和位置都还在
  if (router.options.history.state.back === '/gallery' || String(router.options.history.state.back ?? '').startsWith('/gallery?')) router.back()
  else void router.push('/gallery')
}
</script>

<style scoped src="../components/gallery/galleryTheme.css"></style>
<style scoped src="../components/people/people.css"></style>
<style scoped>
.tab-n {
  margin-left: 6px;
  color: var(--p-muted);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.landing {
  display: grid;
  justify-items: center;
  gap: 18px;
  padding: 18vh 0;
}

.landing svg {
  width: 64px;
  height: 64px;
  fill: none;
  stroke: var(--p-muted);
  stroke-width: 1.2;
  stroke-linecap: round;
}

.landing h2 {
  margin: 0;
  font-size: 24px;
  font-weight: 600;
}
</style>

<template>
  <div class="sg-root">
    <Transition name="sg-fade">
      <div v-if="open" class="sg-backdrop" aria-hidden="true" @click="close"></div>
    </Transition>

    <Transition name="sg-slide">
      <aside v-if="open" ref="panelRef" class="sg-panel" role="dialog" aria-modal="true" aria-labelledby="sg-title" tabindex="-1">
        <header class="sg-head">
          <button v-if="detail" type="button" class="sg-icon" :aria-label="ui('返回建议')" @click="detail = null">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <div class="sg-titles">
            <h2 id="sg-title">{{ detail ? ui('收入相册') : ui('建议') }}</h2>
            <p v-if="!detail && loaded" class="sg-sub">{{ subtitle }}</p>
            <p v-else-if="detail" class="sg-sub">{{ presetName(detail.draft.presetId) }}</p>
          </div>
          <button v-if="!detail" type="button" class="sg-btn ghost" aria-haspopup="dialog" :aria-expanded="managerOpen"
            v-tooltip.bottom="ui('整理识别规则：新建、修改、停用')" @click="managerOpen = true">{{ ui('管理预设') }}</button>
          <button type="button" class="sg-icon" :aria-label="ui('关闭建议')" @click="close">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>

        <!-- 单条建议：确认与微调 -->
        <div v-if="detail" class="sg-body">
          <SuggestionConfirm :key="detail.key" :draft="detail.draft" :params="detail.params" :scope="detail.scope" @back="detail = null" @done="onConfirmed" />
        </div>

        <div v-else ref="bodyRef" class="sg-body">
          <p v-if="error" class="sg-note is-error">{{ error }}</p>
          <p v-else-if="!loaded" class="sg-note">{{ ui('正在翻看照片…') }}</p>

          <template v-else>
            <!-- 没有常驻地：要求在外地的预设给不出建议 -->
            <div v-if="residenceMissing.length" class="sg-residence">
              <p>{{ ui('未设置常驻地，{0}无法筛选外地拍摄的照片。', residenceMissing.map((n) => isEnglish ? `“${n}”` : `「${n}」`).join(isEnglish ? ', ' : '')) }}</p>
              <p>{{ ui('可在左下角') }} <b>{{ ui('设置 → 图库 → 常驻地') }}</b> {{ ui('添加，完成后点击「重新查看」。') }}</p>
              <button type="button" class="sg-btn ghost small" @click="reload()">{{ ui('重新查看') }}</button>
            </div>

            <p v-if="!groups.length" class="sg-note">{{ ui('所有预设都停用了。打开「管理预设」启用一个，就会在这里给出建议。') }}</p>

            <section v-for="g in groups" :key="g.preset.id" class="sg-group" :data-fx="`sec:g${g.preset.id}`" :aria-labelledby="`sg-g-${g.preset.id}`">
              <div class="sg-group-head">
                <h3 :id="`sg-g-${g.preset.id}`">{{ presetName(g.preset.id) }}</h3>
                <span class="sg-group-count">{{ ui('{0} 次', g.drafts.length) }}</span>
                <span v-if="g.overridden" class="sg-tag">{{ ui('已调整') }}</span>
                <span class="sg-spacer"></span>
                <button type="button" class="sg-btn ghost small" :aria-expanded="!!gs(g.preset.id).editing"
                  :aria-controls="`sg-adj-${g.preset.id}`" @click="toggleAdjust(g)">{{ ui('调整条件') }}</button>
              </div>

              <!-- 层 1：这一类建议的临时条件 -->
              <div v-if="gs(g.preset.id).editing" :id="`sg-adj-${g.preset.id}`" class="sg-adjust">
                <p class="sg-adjust-hint">{{ ui('仅本次查看，不改动预设') }}</p>
                <PresetParamsFields v-model="gs(g.preset.id).params" compact />
                <p v-if="gs(g.preset.id).invalid" class="sg-inline-error">{{ gs(g.preset.id).invalid }}</p>
                <div class="sg-adjust-actions">
                  <button type="button" class="sg-btn ghost small" :disabled="!g.overridden && !gs(g.preset.id).dirty" @click="resetAdjust(g.preset.id)">{{ ui('重置条件') }}</button>
                  <template v-if="gs(g.preset.id).saveName == null">
                    <button type="button" class="sg-btn ghost small" :disabled="!g.overridden || !!gs(g.preset.id).invalid"
                      v-tooltip="ui('把这套条件另存为一个新的预设，原来的预设不变')" @click="gs(g.preset.id).saveName = ui('{0}（调整）', presetName(g.preset.id))">{{ ui('保存为新预设') }}</button>
                  </template>
                  <span v-else class="sg-save-row">
                    <input v-model="gs(g.preset.id).saveName" class="sg-input small" type="text" maxlength="50" :aria-label="ui('新预设的名称')"
                      @keydown.enter.prevent="saveAsPreset(g.preset.id)" @keydown.esc.stop.prevent="gs(g.preset.id).saveName = null" />
                    <button type="button" class="sg-btn small primary" :disabled="!gs(g.preset.id).saveName?.trim() || busy" @click="saveAsPreset(g.preset.id)">{{ ui('保存') }}</button>
                    <button type="button" class="sg-btn ghost small" @click="gs(g.preset.id).saveName = null">{{ ui('取消') }}</button>
                  </span>
                  <span v-if="gs(g.preset.id).loading" class="sg-loading">{{ ui('正在重新查找…') }}</span>
                </div>
              </div>

              <p v-if="g.notice && !NO_RESIDENCE(g.notice)" class="sg-note small">{{ g.notice }}</p>
              <p v-else-if="!g.drafts.length && !g.notice" class="sg-note small">
                {{ ui('当前条件下无匹配结果') }}<template v-if="g.overridden">{{ ui('，可放宽条件重试') }}</template>{{ isEnglish ? '.' : '。' }}
              </p>

              <ul class="sg-list" :class="{ dim: gs(g.preset.id).loading }">
                <li v-for="d in g.drafts" :key="d.draftId" class="sg-card" :data-fx="`card:${keyOf(g.preset.id, d.draftId)}`"
                  :class="{ picked: picked.has(keyOf(g.preset.id, d.draftId)), leaving: leaving.has(keyOf(g.preset.id, d.draftId)), returning: returning.has(keyOf(g.preset.id, d.draftId)) }"
                  :style="leaving.has(keyOf(g.preset.id, d.draftId)) ? { '--pull-i': leaving.get(keyOf(g.preset.id, d.draftId)) } : undefined"
                  :inert="leaving.has(keyOf(g.preset.id, d.draftId)) || returning.has(keyOf(g.preset.id, d.draftId))" tabindex="0" :aria-label="ui('{0}，{1}，{2} 张', d.title, formatRange(d.dateFrom, d.dateTo), d.photoCount)"
                  @keydown="onCardKey($event, g, d)">
                  <button type="button" class="sg-pick" role="checkbox" :aria-checked="picked.has(keyOf(g.preset.id, d.draftId))"
                    v-tooltip="picked.has(keyOf(g.preset.id, d.draftId)) ? ui('取消选中') : ui('选中，可批量收入或合并为一本')"
                    :aria-label="ui('选中「{0}」', d.title)" @click="togglePick(g, d)">
                    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
                      <rect x="2.5" y="2.5" width="15" height="15" rx="4" fill="none" stroke="currentColor" stroke-width="1.5" />
                      <path v-if="picked.has(keyOf(g.preset.id, d.draftId))" d="M6 10.2l2.6 2.6L14 7.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </button>

                  <button type="button" class="sg-thumbs" v-wall-thumbs="d.previewPhotoIds" tabindex="-1" aria-hidden="true" @click="openDetail(g, d)">
                    <span v-for="(u, i) in thumbs(d.previewPhotoIds)" :key="i" class="sg-thumb">
                      <img v-if="u" :src="u" alt="" loading="lazy" decoding="async" draggable="false" />
                    </span>
                  </button>

                  <div class="sg-card-txt">
                    <h4 class="sg-card-title">
                      <button type="button" class="sg-card-title-btn" tabindex="-1" @click="openDetail(g, d)">{{ d.title }}</button>
                    </h4>
                    <p class="sg-card-meta">
                      <span class="num">{{ formatRange(d.dateFrom, d.dateTo) }}</span>
                      <template v-if="d.cities.length"> · {{ d.cities.slice(0, 3).join(isEnglish ? ', ' : '、') }}</template>
                      · <span class="num">{{ d.photoCount }}</span> {{ photoUnit(d.photoCount) }}<template v-if="d.editedCount"> {{ ui('· 成片') }} <span class="num">{{ d.editedCount }}</span></template>
                    </p>
                    <p class="sg-card-reason">{{ suggestionReason(d, g.params) }}</p>
                    <div class="sg-card-actions">
                      <button type="button" class="sg-btn small" :disabled="busy || leaving.has(keyOf(g.preset.id, d.draftId))" @click="quickConfirm(g, d)">{{ ui('收入相册') }}</button>
                      <button type="button" class="sg-icon small" :aria-label="ui('忽略「{0}」', d.title)"
                        :disabled="busy" @click="dismiss(g, d)">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <path d="M3 3l18 18" /><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 8.5 4.5 9.5 7a13 13 0 0 1-2.6 3.6M6.4 6.4C4.4 7.8 3 9.8 2.5 12c1 2.5 4.5 7 9.5 7a9.6 9.6 0 0 0 5.5-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </li>
              </ul>

              <p v-if="g.hidden.coveredByAlbums || g.hidden.dismissed" class="sg-hidden-note">
                <template v-if="g.hidden.coveredByAlbums">{{ ui('另有 {0} 次已收进相册', g.hidden.coveredByAlbums) }}</template>
                <template v-if="g.hidden.coveredByAlbums && g.hidden.dismissed">{{ isEnglish ? ', ' : '，' }}</template>
                <template v-if="g.hidden.dismissed">{{ ui('{0} 次已忽略', g.hidden.dismissed) }}</template>
              </p>
            </section>

            <!-- 已忽略的建议 -->
            <section v-if="dismissed.length" class="sg-dismissed" data-fx="sec:dismissed">
              <button type="button" class="sg-fold" :aria-expanded="showDismissed" aria-controls="sg-dismissed-list" @click="showDismissed = !showDismissed">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" :class="{ turned: showDismissed }"><path d="M9 6l6 6-6 6" /></svg>
                {{ ui('已忽略的建议') }} <span class="num">{{ dismissed.length }}</span>
              </button>
              <ul v-if="showDismissed" id="sg-dismissed-list" class="sg-dis-list">
                <li v-for="r in dismissed" :key="r.id" class="sg-dis" tabindex="0" :aria-label="`${r.title}${isEnglish ? ', ' : '，'}${formatRange(r.dateFrom, r.dateTo)}`"
                  @keydown="onDismissedKey($event, r)">
                  <div class="sg-dis-txt">
                    <span class="sg-dis-title">{{ r.title }}</span>
                    <span class="sg-dis-meta"><span class="num">{{ formatRange(r.dateFrom, r.dateTo) }}</span> · {{ presetName(r.presetId) }}</span>
                  </div>
                  <button type="button" class="sg-icon small" :aria-label="ui('恢复「{0}」', r.title)" :disabled="busy" @click="restore(r)">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
                  </button>
                </li>
              </ul>
            </section>
          </template>
        </div>

        <!-- 多选后批量收入或合并 -->
        <footer v-if="!detail && picked.size" class="sg-foot" :class="{ naming: mergeName != null }">
          <template v-if="mergeName == null">
            <span class="sg-foot-txt">{{ ui('已选') }} <span class="num">{{ picked.size }}</span> {{ isEnglish && picked.size === 1 ? 'item' : ui('条') }}</span>
            <span class="sg-spacer"></span>
            <button type="button" class="sg-btn ghost small" @click="picked.clear()">{{ ui('取消选择') }}</button>
            <span class="tip-host" v-tooltip="mergeBlock || (picked.size < 2 ? ui('至少选两条') : '')">
              <button type="button" class="sg-btn small" :disabled="picked.size < 2 || !!mergeBlock" @click="startMerge">{{ ui('合并为一本') }}</button>
            </span>
            <button type="button" class="sg-btn small primary" :disabled="busy" @click="batchConfirm">
              {{ picked.size > 1 ? ui('批量收入 {0} 本', picked.size) : ui('收入相册') }}
            </button>
          </template>
          <template v-else>
            <p class="sg-foot-preview" aria-live="polite">
              <template v-if="mergePreviewLoading">{{ ui('正在统计将收进的照片…') }}</template>
              <template v-else-if="mergePreviewError">{{ mergePreviewError }}</template>
              <template v-else-if="mergePreview">
                <template v-if="isEnglish">{{ picked.size }} selected · {{ mergePreview.total }} unique {{ photoUnit(mergePreview.total) }}<template v-if="mergePreview.editedCount">, {{ mergePreview.editedCount }} edited</template></template>
                <template v-else>{{ ui('已选') }} <span class="num">{{ picked.size }}</span> {{ ui('条 · 将收进') }} <b class="num">{{ mergePreview.total }}</b> {{ ui('张（已去重') }}<template v-if="mergePreview.editedCount">{{ ui('，含成片') }} <span class="num">{{ mergePreview.editedCount }}</span> {{ ui('张') }}</template>）</template>
              </template>
            </p>
            <div class="sg-foot-row">
              <input ref="mergeInputRef" v-model="mergeName" class="sg-input" type="text" maxlength="100" :placeholder="ui('合并后的相册名称')"
                :aria-label="ui('合并后的相册名称')" @keydown.enter.prevent="doMerge" @keydown.esc.stop.prevent="cancelMerge" />
              <button type="button" class="sg-btn ghost small" @click="cancelMerge">{{ ui('取消') }}</button>
              <button type="button" class="sg-btn small primary" :disabled="!mergeName.trim() || busy" @click="doMerge">{{ ui('合并') }}</button>
            </div>
          </template>
        </footer>

        <Transition name="sg-fade">
          <div v-if="toast" :key="toast.id" class="sg-toast" :class="{ error: toast.error }" role="status" aria-live="polite"
            @mouseenter="pauseToast" @mouseleave="resumeToast">
            <span class="sg-toast-text">{{ toast.text }}</span>
            <button v-if="toast.undo" type="button" class="sg-toast-btn" :disabled="undoing" @click="undoToast(toast.undo)">{{ ui('撤销') }}</button>
            <RouterLink v-if="toast.albumId" :to="`/albums/${toast.albumId}`" class="sg-toast-link">{{ ui('查看') }}</RouterLink>
          </div>
        </Transition>
      </aside>
    </Transition>

    <PresetManagerModal v-if="managerOpen" @close="managerOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { ui, isEnglish, photoUnit, uiLabel } from '../../composables/uiText'
/**
 * 相册墙的「建议」面板：按预设分组列出自动找到的经历（草稿），可以——
 * - 对一类建议临时「调整条件」，实时重新查找（仅本次查看，不改动预设）；
 * - 点「收入相册」直接按建议范围收入，底部提示可「撤销」；点照片或标题打开确认页，微调名称与「收纳范围」后收入；
 * - 多选几条可以「批量收入」（各建一本）或「合并为一本」；「忽略」不想要的，在底部「已忽略的建议」里恢复。
 * 面板关着时也在后台读取，供相册墙入口显示条数和新建议提示。预设、建议、相册变化时自动刷新。
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import PresetManagerModal from './PresetManagerModal.vue'
import PresetParamsFields from './PresetParamsFields.vue'
import SuggestionConfirm from './SuggestionConfirm.vue'
import { matches } from '../../composables/shortcuts'
import { useWallThumbnails } from './useWallThumbnails'
import { deleteAlbum, formatRange, type AlbumSummary } from '../../utils/albumsApi'
import { playFlip, snapshotRects, type FxRects } from '../../utils/flipMove'
import { notifyAlbumUndo } from '../../utils/pendingAlbumUndo'
import {
  suggestionReason,
  batchConfirmSuggestions,
  checkParams,
  confirmSuggestion,
  createPreset,
  diffParams,
  dismissSuggestion,
  fetchDismissed,
  mergeSuggestions,
  NO_RESIDENCE,
  querySuggestions,
  restoreDismissed,
  useSuggestionEvents,
  type DismissedSuggestion,
  type Draft,
  type DraftScope,
  type PresetParams,
  type SuggestionGroup,
} from '../../utils/suggestionsApi'

const props = defineProps<{ open: boolean; wallReady: boolean; albums: AlbumSummary[] }>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'summary', s: { count: number; hasNew: boolean; loaded: boolean }): void
}>()

const { vWallThumbs, thumbById, invalidate } = useWallThumbnails()

// ---------- 数据 ----------
const base = ref<SuggestionGroup[]>([])
const dismissed = ref<DismissedSuggestion[]>([])
const loaded = ref(false)
const error = ref('')
const busy = ref(false)

type GroupState = {
  editing: boolean
  params: PresetParams // 正在调整的条件
  result: SuggestionGroup | null // 按调整后的条件查到的结果；没调整时为 null
  loading: boolean
  dirty: boolean // 条件和预设不同
  invalid: string | null
  saveName: string | null // 「保存为新预设」正在输入的名称
}
const gstate = reactive<Record<string, GroupState>>({})

function gs(id: string): GroupState {
  if (!gstate[id]) {
    const g = base.value.find((x) => x.preset.id === id)
    gstate[id] = { editing: false, params: { ...(g?.params as PresetParams) }, result: null, loading: false, dirty: false, invalid: null, saveName: null }
  }
  return gstate[id]
}

const baseOf = (id: string) => base.value.find((g) => g.preset.id === id)

/** 展示用：调整过条件的组用调整后的结果；已经被抽走的建议不算 */
const groups = computed(() =>
  base.value.map((g) => {
    const r = gstate[g.preset.id]?.result ?? g
    return exited.size ? { ...r, drafts: r.drafts.filter((d) => !exited.has(keyOf(g.preset.id, d.draftId))) } : r
  }),
)

/** 某一组草稿的出处：确认、合并、忽略时带上，草稿 id 才对得上 */
function scopeOf(id: string): DraftScope {
  const st = gstate[id]
  const b = baseOf(id)
  const ov = st?.result && b ? diffParams(b.params, st.params) : null
  return ov ? { presetId: id, overrides: ov } : { presetId: id }
}

let seq = 0
let disposed = false
let started = false
let pending: Promise<void> | undefined
let controller: AbortController | undefined
let refreshTimer: number | undefined
let dirty = false

// 首次自动读取和主动打开走同一个入口。真正的变更发生在读取中时，只补读一次。
function readNow(): Promise<void> {
  if (disposed) return Promise.resolve()
  if (pending) return pending
  started = true
  dirty = false
  controller = new AbortController()
  pending = readSuggestions(controller.signal).finally(() => {
    pending = undefined
    if (dirty && !disposed) return readNow()
  })
  return pending
}

// 本地操作与同一次写入的广播合并。首次读取前的变化自然会随首次查询取得。
function reload() {
  if (!started || disposed) return
  clearTimeout(refreshTimer)
  refreshTimer = window.setTimeout(() => {
    if (pending) dirty = true
    else void readNow()
  }, 120)
}

async function readSuggestions(signal: AbortSignal) {
  const mine = ++seq
  try {
    const [q, dis] = await Promise.all([querySuggestions({}, signal), fetchDismissed(undefined, signal)])
    if (mine !== seq) return
    // 刚收入的建议正被抽走：等它抽完、版面补好位，再换新数据，免得卡片中途凭空消失
    while (pulling) {
      await pulling
      if (mine !== seq) return
    }
    // 撤销收入后换新数据：回到列表的建议先藏着占位，其余卡片让出位置，再从左边滑回来（见 playReturn）
    const body = bodyRef.value
    const back = restoring && body && !lowMotion() ? newKeys(q.groups) : []
    if (back.length) restoring = false // 已经带着回来的建议换好了，后面的重新读取不必再播
    const before = back.length && body ? snapshotRects(body) : null
    for (const k of back) returning.add(k)
    invalidate()
    base.value = q.groups
    exited.clear()
    dismissed.value = dis
    error.value = ''
    loaded.value = true
    // 已删除 / 停用的预设，丢掉它的调整状态；其余调整过的组按新数据重新查一次
    for (const id of Object.keys(gstate)) {
      const b = baseOf(id)
      if (!b) delete gstate[id]
      else if (gstate[id].result || gstate[id].dirty) runAdjust(id, 0)
      else gstate[id].params = { ...b.params }
    }
    prunePicked()
    if (before && body) playReturn(body, before, back)
  } catch (e: any) {
    if (mine !== seq) return
    error.value = e?.message || String(e)
  }
}

/** 新数据里有、现在列表里没有的建议：撤销后回来的 */
function newKeys(groupsNew: SuggestionGroup[]): string[] {
  const now = new Set(groups.value.flatMap((g) => g.drafts.map((d) => keyOf(g.preset.id, d.draftId))))
  return groupsNew.flatMap((g) => g.drafts.map((d) => keyOf(g.preset.id, d.draftId))).filter((k) => !now.has(k))
}

watch(() => props.wallReady, (ready, _, onCleanup) => {
  if (!ready || started) return
  const timer = window.setTimeout(() => { if (!started) void readNow() }, 350)
  onCleanup(() => clearTimeout(timer))
})

useSuggestionEvents(events => {
  if (!started) return
  // 星级、标签只会通过相册收纳条件影响建议覆盖。成片标记直接影响识别。
  const relevant = events.some(e => e.type !== 'albums-changed' || !e.photos?.length ||
    e.photos.some(mark => 'isFinal' in mark || props.albums.some(a =>
      ('rating' in mark && a.filter?.rating != null) || ('userTags' in mark && a.filter?.tags?.length))))
  if (relevant) reload()
}, 0)

// ---------- 入口的条数与“新建议”提示 ----------
const SEEN_KEY = 'mpm:suggestions-seen'
function readSeen(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')
    return new Set(Array.isArray(v) ? v : [])
  } catch {
    return new Set()
  }
}
const seen = ref(readSeen())
const baseKeys = computed(() => base.value.flatMap((g) => g.drafts.map((d) => keyOf(g.preset.id, d.draftId))))
const baseCount = computed(() => base.value.reduce((n, g) => n + g.drafts.length, 0))

watch([() => props.open, baseKeys], ([o]) => {
  if (!o || !loaded.value) return
  const s = new Set(baseKeys.value)
  seen.value = s
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...s]))
  } catch { /* 存储不可用时忽略 */ }
})

watch(
  [baseCount, baseKeys, seen, loaded],
  () => emit('summary', { count: baseCount.value, hasNew: baseKeys.value.some((k) => !seen.value.has(k)), loaded: loaded.value }),
  { immediate: true },
)

const subtitle = computed(() => {
  const n = groups.value.reduce((s, g) => s + g.drafts.length, 0)
  return n ? ui('发现 {0} 次经历，确认后才会成为相册', n) : ui('暂时没有新的经历')
})

const residenceMissing = computed(() => groups.value.filter((g) => NO_RESIDENCE(g.notice)).map((g) => presetName(g.preset.id)))

// ---------- 缩略图与文字 ----------
const thumbs = (ids: string[]) => {
  const list = ids.slice(0, 3).map((id) => thumbById.get(id) ?? null)
  while (list.length < 3) list.push(null)
  return list
}
const keyOf = (presetId: string, draftId: string) => `${presetId}:${draftId}`
function presetName(id: string) {
  const p = baseOf(id)?.preset
  return p ? p.builtin ? uiLabel(p.name) : p.name : ui('已删除的预设')
}

// ---------- 层 1：调整条件 ----------
const timers = new Map<string, number>()
const ctrls = new Map<string, AbortController>()

function toggleAdjust(g: SuggestionGroup) {
  const st = gs(g.preset.id)
  st.editing = !st.editing
}

function runAdjust(id: string, delay = 400) {
  const st = gstate[id]
  const b = baseOf(id)
  if (!st || !b) return
  clearTimeout(timers.get(id))
  st.invalid = checkParams(st.params)
  const ov = diffParams(b.params, st.params)
  st.dirty = !!ov
  if (st.invalid) return
  if (!ov) {
    ctrls.get(id)?.abort()
    st.result = null
    st.loading = false
    prunePicked()
    return
  }
  st.loading = true
  timers.set(
    id,
    window.setTimeout(async () => {
      ctrls.get(id)?.abort()
      const c = new AbortController()
      ctrls.set(id, c)
      try {
        const r = await querySuggestions({ presetId: id, overrides: ov }, c.signal)
        if (ctrls.get(id) !== c) return
        st.result = r.groups[0] ?? null
        st.loading = false
        prunePicked()
      } catch (e: any) {
        if (ctrls.get(id) !== c || e?.name === 'AbortError') return
        st.loading = false
        st.invalid = e?.message || ui('重新查找失败')
      }
    }, delay),
  )
}

// 条件一改就（防抖后）重新查找
watch(
  () => Object.entries(gstate).map(([id, st]) => [id, JSON.stringify(st.params)] as const),
  (now, before) => {
    const prev = new Map(before ?? [])
    for (const [id, p] of now) if (prev.get(id) !== p) runAdjust(id)
  },
)

function resetAdjust(id: string) {
  const b = baseOf(id)
  const st = gstate[id]
  if (!b || !st) return
  st.params = { ...b.params }
  st.saveName = null
}

async function saveAsPreset(id: string) {
  const st = gstate[id]
  const name = st?.saveName?.trim()
  if (!st || !name || busy.value || checkParams(st.params)) return
  busy.value = true
  try {
    const p = await createPreset({ name, params: { ...st.params } })
    resetAdjust(id)
    st.editing = false
    say(ui('已保存为新预设「{0}」', p.name))
    reload()
  } catch (e: any) {
    say(e?.message || ui('保存失败'), true)
  } finally {
    busy.value = false
  }
}

// ---------- 层 2：单条确认 ----------
const detail = ref<{ key: string; draft: Draft; params: PresetParams; scope: DraftScope } | null>(null)

let listScroll = 0 // 点开单条确认前列表滚到哪了：收入后回到列表要看得见被抽走的那条
function openDetail(g: SuggestionGroup, d: Draft) {
  listScroll = bodyRef.value?.scrollTop ?? 0
  detail.value = { key: keyOf(g.preset.id, d.draftId), draft: d, params: g.params, scope: scopeOf(g.preset.id) }
  nextTick(() => panelRef.value?.focus())
}

async function quickConfirm(g: SuggestionGroup, d: Draft) {
  const key = keyOf(g.preset.id, d.draftId)
  if (busy.value || leaving.has(key)) return
  busy.value = true
  try {
    const r = await confirmSuggestion({ ...scopeOf(g.preset.id), draftId: d.draftId })
    picked.delete(key)
    say(ui('已收入相册「{0}」', r.album.name), false, r.album.id, { ids: [r.album.id], text: ui('已撤销「{0}」', r.album.name) })
    pullOut([key])
    reload()
  } catch (e: any) {
    say(e?.message || ui('收入相册失败'), true)
  } finally {
    busy.value = false
  }
}

function onConfirmed(album: AlbumSummary) {
  const key = detail.value?.key
  detail.value = null
  nextTick(() => {
    if (bodyRef.value) bodyRef.value.scrollTop = listScroll // 列表是重新挂载的，滚动位置要补回来
  })
  say(ui('已收入相册「{0}」', album.name), false, album.id, { ids: [album.id], text: ui('已撤销「{0}」', album.name) })
  if (key) pullOut([key]) // 这条建议被抽走，补位完成后才换新数据
  reload()
}

// ---------- 抽走：收入相册后，那几条建议从列表里被抽出去 ----------
// 卡片先微微抬起，再朝左边的相册墙滑出（滑到面板边缘被裁掉）并淡出。要等它们完全看不见了，才从列表里拿掉，
// 剩下的卡片和分组再用 FLIP 滑过去补位（同相册墙删除相册的补位）：滑出的卡片和上移的卡片任何时候都不会叠在一起。
// 合并多条时依次抽走，等最后一条也消失后一起补位。低动效：卡片淡出，其余直接到位。
const lowMotion = () => document.documentElement.dataset.motion === 'low'
const PULL_MS = 560 // 一条建议被抽走的时长
const PULL_GONE = 0.5 // 抽到这个比例时它已经完全透明（见 sg-pull 的关键帧），可以拿掉并补位
const PULL_STAGGER = 70 // 一次收入多条（合并）时的错开间隔
const leaving = reactive(new Map<string, number>()) // 正在被抽走的建议 -> 第几条
const exited = reactive(new Set<string>()) // 已经从列表里拿掉、等新数据的建议
let pulling: Promise<void> | null = null

function pullOut(keys: string[]) {
  const low = lowMotion()
  keys.forEach((k, i) => leaving.set(k, i))
  const gone = low ? 160 : PULL_MS * PULL_GONE + (keys.length - 1) * PULL_STAGGER
  const prev = pulling
  const mine: Promise<void> = new Promise<void>((res) => {
    window.setTimeout(async () => {
      await prev
      const body = bodyRef.value
      const before = body && !low ? snapshotRects(body) : null
      for (const k of keys) {
        exited.add(k)
        leaving.delete(k)
      }
      await nextTick()
      if (body && before) playFlip(body, before, { duration: 460, stagger: 16, maxStagger: 120 })
      res()
    }, gone)
  }).then(() => {
    if (pulling === mine) pulling = null
  })
  pulling = mine
}

// ---------- 撤销后滑回：和「抽走」时序相反 ----------
// 先让位：其余卡片（FLIP）滑开，空出这几条的位置（它们藏着占位）；位置空好后，它们依次从左边滑回来，
// 落回原位前微微抬起再放下。滑入的时长、错开间隔、曲线都取「抽走」的镜像。低动效：直接到位。
const RETURN_MS = PULL_MS * PULL_GONE // 一条建议滑回的时长，与抽走时「可见」的那一半对称
const returning = reactive(new Set<string>()) // 回到列表、等着滑回来的建议（先藏着）

async function playReturn(body: HTMLElement, before: FxRects, keys: string[]) {
  await nextTick()
  await playFlip(body, before, { duration: 460, stagger: 16, maxStagger: 120 })
  keys.forEach((k, i) => {
    const el = body.querySelector<HTMLElement>(`[data-fx="card:${k}"]`)
    if (!el) return
    const lift = { transform: 'translateY(-4px) scale(1.012)', boxShadow: '0 12px 28px var(--sg-pull-shadow)', opacity: 1 }
    const out = { transform: 'translate(-74%, -2px) rotate(-1.2deg) scale(1.012)', boxShadow: '0 12px 28px var(--sg-pull-shadow)', opacity: 0 }
    el.animate(
      [
        { ...out, easing: 'cubic-bezier(0.15, 0.55, 0.45, 0.95)' },
        { ...lift, offset: 0.64, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
        { transform: 'none', boxShadow: '0 0 0 transparent', opacity: 1 },
      ],
      { duration: RETURN_MS, delay: i * PULL_STAGGER, fill: 'backwards' },
    )
  })
  for (const k of keys) returning.delete(k)
}

// ---------- 多选与合并 ----------
const picked = reactive(new Map<string, { presetId: string; draft: Draft }>())
const mergeName = ref<string | null>(null)
const mergeInputRef = ref<HTMLInputElement>()
const mergePreview = ref<{ total: number; editedCount: number } | null>(null)
const mergePreviewLoading = ref(false)
const mergePreviewError = ref('')
let mergePreviewCtrl: AbortController | null = null

function togglePick(g: SuggestionGroup, d: Draft) {
  const k = keyOf(g.preset.id, d.draftId)
  if (picked.has(k)) picked.delete(k)
  else picked.set(k, { presetId: g.preset.id, draft: d })
}

function cancelMerge() {
  mergeName.value = null
  mergePreviewCtrl?.abort()
  mergePreview.value = null
  mergePreviewLoading.value = false
  mergePreviewError.value = ''
}

function prunePicked() {
  const live = new Set(groups.value.flatMap((g) => g.drafts.map((d) => keyOf(g.preset.id, d.draftId))))
  for (const k of [...picked.keys()]) if (!live.has(k)) picked.delete(k)
  if (picked.size < 2) cancelMerge()
}

/** 合并时草稿的出处：同一类时带上它的条件；跨类时各类都不能有临时调整 */
const mergeScope = computed<DraftScope | null>(() => {
  const ids = [...new Set([...picked.values()].map((p) => p.presetId))]
  if (ids.length === 1) return scopeOf(ids[0])
  return ids.some((id) => scopeOf(id).overrides) ? null : {}
})
const mergeBlock = computed(() => (picked.size >= 2 && !mergeScope.value ? ui('调整过条件的建议，只能和同一类的合并；先重置条件再试') : ''))

async function refreshMergePreview() {
  const scope = mergeScope.value
  if (mergeName.value == null || !scope || picked.size < 2) {
    mergePreviewCtrl?.abort()
    mergePreview.value = null
    mergePreviewLoading.value = false
    mergePreviewError.value = ''
    return
  }
  mergePreviewCtrl?.abort()
  const mine = (mergePreviewCtrl = new AbortController())
  mergePreviewLoading.value = true
  mergePreviewError.value = ''
  try {
    const items = [...picked.values()]
    const previewLabel = mergeName.value.trim() || items[0]?.draft.title || ui('合并相册')
    const r = await mergeSuggestions(
      { ...scope, draftIds: items.map((p) => p.draft.draftId), name: previewLabel, dryRun: true },
      mine.signal,
    )
    if (mine !== mergePreviewCtrl) return
    mergePreview.value = { total: r.preview.total, editedCount: r.preview.editedCount }
    mergePreviewLoading.value = false
  } catch (e: any) {
    if (mine !== mergePreviewCtrl || e?.name === 'AbortError') return
    mergePreviewError.value = e?.message || ui('统计张数失败')
    mergePreviewLoading.value = false
  }
}

watch(
  [() => mergeName.value !== null, () => [...picked.keys()].sort().join(','), mergeScope],
  ([naming, , scope]) => {
    if (!naming) return
    if (picked.size < 2 || !scope) {
      cancelMerge()
      return
    }
    refreshMergePreview()
  },
)

function startMerge() {
  const first = [...picked.values()].sort((a, b) => (a.draft.dateFrom < b.draft.dateFrom ? -1 : 1))[0]
  mergeName.value = first?.draft.title ?? ''
  nextTick(() => {
    mergeInputRef.value?.focus()
    mergeInputRef.value?.select()
  })
}

async function batchConfirm() {
  if (!picked.size || busy.value) return
  busy.value = true
  try {
    const entries = [...picked.entries()]
    const keys = entries.map(([k]) => k)
    const items = entries.map(([, v]) => ({ ...scopeOf(v.presetId), draftId: v.draft.draftId }))
    const r = await batchConfirmSuggestions(items)
    picked.clear()
    cancelMerge()
    const albums = r.items.map((x) => x.album)
    if (albums.length === 1) {
      say(ui('已收入相册「{0}」', albums[0].name), false, albums[0].id, { ids: [albums[0].id], text: ui('已撤销「{0}」', albums[0].name) })
    } else {
      say(ui('已收入 {0} 本相册', albums.length), false, undefined, { ids: albums.map((a) => a.id), text: ui('已撤销 {0} 本相册', albums.length) })
    }
    pullOut(keys)
    reload()
  } catch (e: any) {
    say(e?.message || ui('批量收入失败'), true)
  } finally {
    busy.value = false
  }
}

async function doMerge() {
  const name = mergeName.value?.trim()
  const scope = mergeScope.value
  if (!name || !scope || picked.size < 2 || busy.value) return
  busy.value = true
  try {
    const keys = [...picked.keys()]
    const r = await mergeSuggestions({ ...scope, draftIds: [...picked.values()].map((p) => p.draft.draftId), name })
    picked.clear()
    cancelMerge()
    say(ui('已合并为一本「{0}」', r.album.name), false, r.album.id, { ids: [r.album.id], text: ui('已撤销「{0}」', r.album.name) })
    pullOut(keys)
    reload()
  } catch (e: any) {
    say(e?.message || ui('合并失败'), true)
  } finally {
    busy.value = false
  }
}

// ---------- 忽略与恢复 ----------
const showDismissed = ref(false)

async function dismiss(g: SuggestionGroup, d: Draft) {
  if (busy.value) return
  busy.value = true
  try {
    await dismissSuggestion({ ...scopeOf(g.preset.id), draftId: d.draftId })
    picked.delete(keyOf(g.preset.id, d.draftId))
    say(ui('已忽略「{0}」，可在下方恢复', d.title))
    reload()
  } catch (e: any) {
    say(e?.message || ui('忽略失败'), true)
  } finally {
    busy.value = false
  }
}

async function restore(r: DismissedSuggestion) {
  if (busy.value) return
  busy.value = true
  try {
    await restoreDismissed(r.id)
    say(ui('已恢复「{0}」', r.title))
    reload()
  } catch (e: any) {
    say(e?.message || ui('恢复失败'), true)
  } finally {
    busy.value = false
  }
}

// ---------- 键盘 ----------
const panelRef = ref<HTMLElement>()
const bodyRef = ref<HTMLElement>()
let lastFocus: HTMLElement | null = null
const managerOpen = ref(false)

const plainKey = (e: KeyboardEvent) => !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat

/** 聚焦在一条建议上时：回车 直接收入，Shift+回车 打开确认页，空格 选中，X 忽略 */
function onCardKey(e: KeyboardEvent, g: SuggestionGroup, d: Draft) {
  if (!plainKey(e)) return
  const onCard = e.target === e.currentTarget
  if (onCard && e.key === 'Enter') {
    e.preventDefault()
    if (e.shiftKey) openDetail(g, d)
    else quickConfirm(g, d)
  } else if (onCard && e.key === ' ') {
    e.preventDefault()
    togglePick(g, d)
  } else if (matches(e, 'suggest.dismiss')) {
    e.preventDefault()
    dismiss(g, d)
  }
}

function onDismissedKey(e: KeyboardEvent, r: DismissedSuggestion) {
  if (!plainKey(e)) return
  if (matches(e, 'suggest.restore')) {
    e.preventDefault()
    restore(r)
  }
}

/** Esc：先退出单条确认，再关闭面板；「管理预设」打开时交给它自己处理 */
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || managerOpen.value || e.defaultPrevented) return
  if (document.querySelector('.help-tip-bubble')) return // 条件说明开着：这次 Esc 只收起它（HelpTip 自己处理）
  e.preventDefault()
  if (detail.value) detail.value = null
  else close()
}

// 常驻地、预设、相册变动与重连都会通知刷新。打开时沿用入口的结果，失败时才重试。
watch(
  () => props.open,
  (v, was) => {
    if (v) {
      if (!started || error.value) void readNow()
      lastFocus = document.activeElement as HTMLElement | null
      window.addEventListener('keydown', onKey, true)
      nextTick(() => panelRef.value?.focus())
    } else {
      window.removeEventListener('keydown', onKey, true)
      detail.value = null
      returning.clear()
      cancelMerge()
      picked.clear()
      // 调整条件只管这一次查看：关掉面板就回到预设本来的参数
      for (const id of Object.keys(gstate)) {
        ctrls.get(id)?.abort()
        clearTimeout(timers.get(id))
        delete gstate[id]
      }
      if (was) lastFocus?.focus?.()
    }
  },
  { immediate: true },
)

function close() {
  emit('update:open', false)
}

// ---------- 提示与撤销 ----------
type ToastUndo = { ids: number[]; text: string }
const toast = ref<{ id: number; text: string; error?: boolean; albumId?: number; undo?: ToastUndo; duration: number } | null>(null)
const undoing = ref(false)
let restoring = false // 正在撤销：期间换新数据时，回到列表的建议要播滑回动画
let toastTimer: number | null = null
let toastId = 0

function clearToastTimer() {
  if (toastTimer != null) {
    clearTimeout(toastTimer)
    toastTimer = null
  }
}

function scheduleToast(duration: number) {
  clearToastTimer()
  toastTimer = window.setTimeout(() => {
    toastTimer = null
    toast.value = null
  }, duration)
}

function pauseToast() {
  clearToastTimer()
}

function resumeToast() {
  if (!toast.value || undoing.value) return
  scheduleToast(toast.value.duration)
}

function say(text: string, isError = false, albumId?: number, undo?: ToastUndo) {
  const duration = undo || albumId ? 6000 : 3600
  toast.value = { id: ++toastId, text, error: isError, albumId, undo, duration }
  if (isError) reload() // 多半是建议已经变了：重新整理一遍
  scheduleToast(duration)
}

async function undoToast(undo: ToastUndo) {
  if (undoing.value) return
  undoing.value = true
  clearToastTimer()
  restoring = props.open
  notifyAlbumUndo('begin', undo.ids) // 相册墙先留住这几张卡片，等删掉后再播消失动画
  try {
    await Promise.all(undo.ids.map((id) => deleteAlbum(id)))
    notifyAlbumUndo('done', undo.ids)
    while (pulling) await pulling
    say(undo.text)
    reload()
  } catch (e: any) {
    notifyAlbumUndo('fail', undo.ids)
    say(e?.message || ui('撤销失败'), true)
  } finally {
    // 服务端的变更通知常常紧跟着再触发一次重新读取并顶掉上面这次：多留一会儿，让换数据的那一次也能播动画
    window.setTimeout(() => (restoring = false), 2000)
    undoing.value = false
  }
}

onBeforeUnmount(() => {
  disposed = true
  seq++
  clearTimeout(refreshTimer)
  controller?.abort()
  window.removeEventListener('keydown', onKey, true)
  for (const t of timers.values()) clearTimeout(t)
  for (const c of ctrls.values()) c.abort()
  mergePreviewCtrl?.abort()
  if (toastTimer != null) clearTimeout(toastTimer)
})
</script>

<style scoped>
.sg-root {
  --sg-shadow: -18px 0 48px rgba(40, 30, 10, 0.14);
  --sg-pull-shadow: rgba(40, 30, 10, 0.16);
}

:global(.dark .sg-root) {
  --sg-shadow: -18px 0 48px rgba(0, 0, 0, 0.5);
  --sg-pull-shadow: rgba(0, 0, 0, 0.5);
}

:global(.dark .sg-root input[type='date']),
:global(.dark .sg-root input[type='checkbox']) {
  color-scheme: dark;
}

.sg-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(20, 16, 10, 0.22);
}

:global(.dark .sg-backdrop) {
  background: rgba(0, 0, 0, 0.45);
}

.sg-panel {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 61;
  display: flex;
  flex-direction: column;
  width: min(560px, 100vw);
  color: var(--p-text);
  background: var(--sg-panel);
  border-left: 1px solid var(--p-line);
  box-shadow: var(--sg-shadow);
  outline: none;
}

/* ---- 顶栏 ---- */
.sg-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 22px 20px 14px 28px;
  border-bottom: 1px solid var(--p-line);
}

.sg-titles {
  flex: 1;
  min-width: 0;
}

.sg-head h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.sg-sub {
  margin: 2px 0 0;
  font-size: 13px;
  color: var(--p-muted);
}

.sg-body {
  flex: 1;
  overflow-y: auto;
  /* 滚动条槽常驻：收入一条后内容变短、滚动条消失时，列表宽度不变，剩下的卡片不会突然变宽（同相册墙） */
  scrollbar-gutter: stable;
  padding: 18px 28px 28px;
  overscroll-behavior: contain;
}

/* ---- 通用按钮（子组件共用） ---- */
.sg-root :deep(.sg-btn) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 0 14px;
  font-size: 14px;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 8px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.sg-root :deep(.sg-btn.small) {
  min-height: 32px;
  padding: 0 11px;
  font-size: 13px;
}

.sg-root :deep(.sg-btn.ghost) {
  background: transparent;
}

.sg-root :deep(.sg-btn:hover:not(:disabled)) {
  border-color: color-mix(in srgb, var(--p-text) 35%, transparent);
}

.sg-root :deep(.sg-btn.primary) {
  color: #fffaf0;
  background: var(--sg-accent);
  border-color: var(--sg-accent);
}

:global(.dark .sg-root .sg-btn.primary) {
  color: #1a1610;
}

.sg-root :deep(.sg-btn.primary:hover:not(:disabled)) {
  filter: brightness(1.06);
}

.sg-root :deep(.sg-btn.danger) {
  color: #b4472c;
  border-color: color-mix(in srgb, #b4472c 45%, transparent);
}

:global(.dark .sg-root .sg-btn.danger) {
  color: #e48a6c;
}

.sg-root :deep(.sg-btn:disabled) {
  opacity: 0.45;
  cursor: default;
}

.sg-root :deep(.sg-btn:focus-visible),
.sg-root :deep(.sg-icon:focus-visible) {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.sg-root :deep(.sg-icon) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36px;
  height: 36px;
  padding: 0;
  color: var(--p-muted);
  background: transparent;
  border: none;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}

.sg-root :deep(.sg-icon.small) {
  width: 32px;
  height: 32px;
}

.sg-root :deep(.sg-icon:hover:not(:disabled)) {
  color: var(--p-text);
  background: var(--sg-accent-soft);
}

.sg-root :deep(.sg-icon:disabled) {
  opacity: 0.4;
  cursor: default;
}

.sg-root :deep(.sg-input) {
  box-sizing: border-box;
  height: 34px;
  min-width: 0;
  padding: 0 10px;
  font-size: 14px;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 6px;
  outline: none;
}

.sg-root :deep(.sg-input.small) {
  height: 32px;
  width: 180px;
}

.sg-root :deep(.sg-input:focus-visible) {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.num {
  font-variant-numeric: tabular-nums;
}

.sg-spacer {
  flex: 1;
}

/* ---- 提示 ---- */
.sg-note {
  margin: 24px 0;
  font-size: 14px;
  color: var(--p-muted);
}

.sg-note.small {
  margin: 10px 0;
  font-size: 13px;
}

.sg-note.is-error,
.sg-inline-error {
  color: #b4472c;
}

:global(.dark .sg-note.is-error),
:global(.dark .sg-inline-error) {
  color: #e48a6c;
}

.sg-inline-error {
  margin: 10px 0 0;
  font-size: 13px;
}

.sg-residence {
  margin: 0 0 18px;
  padding: 14px 16px;
  font-size: 13px;
  line-height: 1.75;
  color: var(--p-text);
  background: var(--sg-accent-soft);
  border-radius: 10px;
}

.sg-residence p {
  margin: 0;
}

.sg-residence p + p {
  color: var(--p-muted);
}

.sg-residence b {
  font-weight: 600;
  color: var(--p-text);
}

.sg-residence .sg-btn {
  margin-top: 8px;
}

/* ---- 分组 ---- */
.sg-group + .sg-group {
  margin-top: 26px;
}

.sg-group-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--p-line);
}

.sg-group-head h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
}

.sg-group-count {
  font-size: 13px;
  color: var(--p-muted);
}

.sg-tag {
  padding: 1px 8px;
  font-size: 12px;
  color: var(--sg-accent);
  background: var(--sg-accent-soft);
  border-radius: 999px;
}

.sg-adjust {
  margin: 12px 0 4px;
  padding: 14px 16px;
  background: var(--sg-card);
  border: 1px dashed var(--p-line);
  border-radius: 10px;
}

.sg-adjust-hint {
  margin: 0 0 12px;
  font-size: 12px;
  color: var(--p-muted);
}

.sg-adjust-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}

.sg-save-row {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 8px;
}

.sg-loading {
  font-size: 12px;
  color: var(--p-muted);
}

.sg-list {
  display: grid;
  gap: 10px;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  transition: opacity 0.2s;
}

.sg-list.dim {
  opacity: 0.55;
}

/* ---- 一条建议 ---- */
.sg-card {
  position: relative;
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr);
  gap: 14px;
  padding: 12px 12px 12px 12px;
  background: var(--sg-card);
  border: 1px solid transparent;
  border-radius: 10px;
  outline: none;
  transition: border-color 0.15s, background-color 0.15s;
}

.sg-card:hover {
  border-color: var(--p-line);
}

.sg-card:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

/* ---- 收入相册后被抽走：先微微抬起，再朝左边的相册墙滑出（在面板边缘被裁掉）并淡出 ----
   动画走到 50% 时卡片已完全透明，脚本此刻才把它从列表里拿掉，剩下的再用 FLIP 补位（见 pullOut），
   所以滑出的卡片和上移的卡片不会在任何一帧里叠在一起。曲线分段：抬起时缓入缓出，滑出时加速 */
.sg-card.leaving {
  z-index: 1;
  pointer-events: none;
  animation: sg-pull 560ms linear forwards;
  animation-delay: calc(var(--pull-i, 0) * 70ms);
}

@keyframes sg-pull {
  0% {
    transform: none;
    box-shadow: 0 0 0 transparent;
    opacity: 1;
    animation-timing-function: cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  18% {
    transform: translateY(-4px) scale(1.012);
    box-shadow: 0 12px 28px var(--sg-pull-shadow);
    opacity: 1;
    animation-timing-function: cubic-bezier(0.55, 0.05, 0.85, 0.45);
  }
  50%,
  100% {
    transform: translate(-74%, -2px) rotate(-1.2deg) scale(1.012);
    box-shadow: 0 12px 28px var(--sg-pull-shadow);
    opacity: 0;
  }
}

/* 撤销后回到列表、等着滑回来的建议：先藏着占位（滑回的动画见 playReturn） */
.sg-card.returning {
  pointer-events: none;
  opacity: 0;
}

html[data-motion='low'] .sg-card.leaving {
  animation: sg-pull-fade 160ms linear forwards;
}

@keyframes sg-pull-fade {
  to {
    opacity: 0;
  }
}

.sg-card.picked {
  background: var(--sg-accent-soft);
  border-color: color-mix(in srgb, var(--sg-accent) 45%, transparent);
}

.sg-pick {
  position: absolute;
  top: 6px;
  left: 6px;
  z-index: 5;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  color: #fff;
  background: rgba(0, 0, 0, 0.28);
  border: none;
  border-radius: 8px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, background-color 0.15s;
}

.sg-card:hover .sg-pick,
.sg-card:focus-within .sg-pick,
.sg-card.picked .sg-pick,
.sg-root:has(.sg-card.picked) .sg-pick {
  opacity: 1;
}

.sg-card.picked .sg-pick {
  background: var(--sg-accent);
}

.sg-pick:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

@media (hover: none) {
  .sg-pick {
    opacity: 1;
  }
}

.sg-thumbs {
  position: relative;
  z-index: 0;
  display: block;
  height: 104px;
  padding: 0;
  background: none;
  border: none;
  cursor: pointer;
}

/* 三张缩略图微微错开叠放，呼应相册墙的相纸 */
.sg-thumb {
  position: absolute;
  top: 8px;
  left: 10px;
  width: 104px;
  height: 84px;
  padding: 3px;
  background: var(--card-paper, #fbf9f5);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08), 0 4px 12px rgba(0, 0, 0, 0.1);
  transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.sg-thumb:nth-child(1) {
  z-index: 3;
}

.sg-thumb:nth-child(2) {
  z-index: 2;
  transform: rotate(-5deg) translate(-6px, 2px);
}

.sg-thumb:nth-child(3) {
  z-index: 1;
  transform: rotate(5deg) translate(8px, -2px);
}

/* 悬停在照片或标题上时，两者联动给出可点反馈（散开 + 标题强调色）；悬停在卡片其他地方不触发 */
.sg-card:has(.sg-thumbs:hover, .sg-card-title-btn:hover) .sg-thumb:nth-child(2) {
  transform: rotate(-8deg) translate(-10px, 3px);
}

.sg-card:has(.sg-thumbs:hover, .sg-card-title-btn:hover) .sg-thumb:nth-child(3) {
  transform: rotate(8deg) translate(12px, -3px);
}

.sg-card:has(.sg-thumbs:hover, .sg-card-title-btn:hover) .sg-card-title-btn {
  color: var(--sg-accent);
}

.sg-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.sg-card-txt {
  min-width: 0;
}

.sg-card-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}

.sg-card-title-btn {
  display: inline;
  max-width: 100%;
  padding: 0;
  margin: 0;
  font: inherit;
  color: inherit;
  text-align: left;
  background: none;
  border: none;
  cursor: pointer;
  transition: color 0.15s;
}

.sg-card-meta {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--p-muted);
}

.sg-card-reason {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 1.65;
  color: var(--p-muted);
  opacity: 0.9;
}

.sg-card-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
}

.sg-hidden-note {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--p-muted);
}

/* ---- 已忽略 ---- */
.sg-dismissed {
  margin-top: 30px;
  padding-top: 8px;
  border-top: 1px solid var(--p-line);
}

.sg-fold {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 34px;
  padding: 0 6px 0 2px;
  font-size: 14px;
  color: var(--p-muted);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.sg-fold:hover {
  color: var(--p-text);
}

.sg-fold:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.sg-fold svg {
  transition: transform 0.2s;
}

.sg-fold svg.turned {
  transform: rotate(90deg);
}

.sg-dis-list {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}

.sg-dis {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 4px 6px 10px;
  border-radius: 8px;
  outline: none;
}

.sg-dis:hover {
  background: var(--sg-card);
}

.sg-dis:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -1px;
}

.sg-dis-txt {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.sg-dis-title {
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sg-dis-meta {
  font-size: 12px;
  color: var(--p-muted);
}

/* ---- 底栏：合并 ---- */
.sg-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 20px 14px 28px;
  border-top: 1px solid var(--p-line);
  background: var(--sg-panel);
}

.sg-foot.naming {
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
}

.sg-foot-preview {
  margin: 0;
  font-size: 12px;
  color: var(--p-muted);
}

.sg-foot-preview b {
  font-weight: 600;
  color: var(--sg-accent);
}

.sg-foot-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sg-foot-row .sg-input {
  flex: 1;
}

.sg-foot-txt {
  font-size: 14px;
}

/* ---- 操作结果提示 ---- */
.sg-toast {
  position: absolute;
  left: 50%;
  bottom: 76px;
  z-index: 10;
  width: max-content;
  white-space: nowrap;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: calc(100% - 40px);
  min-height: 40px;
  padding: 4px 16px;
  font-size: 14px;
  color: var(--p-text);
  background: var(--sg-panel);
  border: 1px solid var(--sg-accent);
  border-radius: 999px;
  box-shadow: 0 6px 22px rgba(0, 0, 0, 0.16);
  transform: translateX(-50%);
}

.sg-toast-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sg-toast.error {
  border-color: #b4472c;
}

.sg-toast-btn {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 0 6px;
  font: inherit;
  color: var(--sg-accent);
  white-space: nowrap;
  background: none;
  border: none;
  cursor: pointer;
  border-radius: 4px;
}

.sg-toast-btn:hover:not(:disabled) {
  text-decoration: underline;
}

.sg-toast-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.sg-toast-btn:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.sg-toast-link {
  color: var(--sg-accent);
  white-space: nowrap;
}

.sg-toast-link:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
  border-radius: 2px;
}

/* ---- 动效 ---- */
.sg-fade-enter-active,
.sg-fade-leave-active {
  transition: opacity 0.22s ease;
}

.sg-fade-enter-from,
.sg-fade-leave-to {
  opacity: 0;
}

/* 正在淡出的遮罩和面板不再接收点击，关掉后马上能点到下面的按钮 */
.sg-fade-leave-active,
.sg-slide-leave-active {
  pointer-events: none;
}

.sg-slide-enter-active,
.sg-slide-leave-active {
  transition: transform 0.32s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.32s ease;
}

.sg-slide-enter-from,
.sg-slide-leave-to {
  transform: translateX(40px);
  opacity: 0;
}

html[data-motion='low'] .sg-fade-enter-active,
html[data-motion='low'] .sg-fade-leave-active,
html[data-motion='low'] .sg-slide-enter-active,
html[data-motion='low'] .sg-slide-leave-active,
html[data-motion='low'] .sg-thumb,
html[data-motion='low'] .sg-card-title-btn,
html[data-motion='low'] .sg-list,
html[data-motion='low'] .sg-fold svg {
  transition: none;
}

/* ---- 窄屏：整屏，缩略图缩小 ---- */
/* 面板占满或接近占满屏幕时，盖过左下角的设置按钮（宽屏时它留在遮罩之上，方便去设置常驻地） */
@media (max-width: 640px) {
  .sg-backdrop {
    z-index: 600;
  }
  .sg-panel {
    z-index: 601;
  }
}

@media (max-width: 560px) {
  .sg-head {
    padding: 16px 12px 12px 18px;
  }
  .sg-body {
    padding: 14px 16px 24px;
  }
  .sg-foot {
    padding: 10px 12px 12px 16px;
  }
  .sg-card {
    grid-template-columns: 96px minmax(0, 1fr);
    gap: 10px;
  }
  .sg-thumbs {
    height: 80px;
  }
  .sg-thumb {
    width: 76px;
    height: 62px;
  }
}
</style>

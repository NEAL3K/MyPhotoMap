<template>
  <div class="sg-root" :data-pull="pullStyle">
    <Transition name="sg-fade">
      <div v-if="open" class="sg-backdrop" aria-hidden="true" @click="close"></div>
    </Transition>

    <Transition name="sg-slide">
      <aside v-if="open" ref="panelRef" class="sg-panel" role="dialog" aria-modal="true" aria-labelledby="sg-title" tabindex="-1">
        <header class="sg-head">
          <button v-if="detail" type="button" class="sg-icon" aria-label="返回建议" @click="detail = null">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <div class="sg-titles">
            <div class="sg-title-row">
              <h2 id="sg-title">{{ detail ? '收入相册' : '建议' }}</h2>
              <!-- 临时调试开关（只在开发模式出现）：选「抽走」的手感，选定后会删掉 -->
              <div v-if="DEV && !detail" class="sg-dev" role="group" aria-label="调试：收入后卡片被抽走的手感">
                <button type="button" :aria-pressed="pullStyle === 'slide'" @click="pullStyle = 'slide'">A 朝墙滑出</button>
                <button type="button" :aria-pressed="pullStyle === 'lift'" @click="pullStyle = 'lift'">B 原地抬起</button>
              </div>
            </div>
            <p v-if="!detail && loaded" class="sg-sub">{{ subtitle }}</p>
            <p v-else-if="detail" class="sg-sub">{{ detail.draft.presetName }} · {{ formatRange(detail.draft.dateFrom, detail.draft.dateTo) }}</p>
          </div>
          <button v-if="!detail" type="button" class="sg-btn ghost" aria-haspopup="dialog" :aria-expanded="managerOpen"
            v-tooltip.bottom="'整理识别规则：新建、修改、停用'" @click="managerOpen = true">管理预设</button>
          <button type="button" class="sg-icon" aria-label="关闭建议" @click="close">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>

        <!-- 单条建议：确认与微调 -->
        <div v-if="detail" class="sg-body">
          <SuggestionConfirm :key="detail.key" :draft="detail.draft" :scope="detail.scope" @back="detail = null" @done="onConfirmed" />
        </div>

        <div v-else ref="bodyRef" class="sg-body">
          <p v-if="error" class="sg-note is-error">{{ error }}</p>
          <p v-else-if="!loaded" class="sg-note">正在翻看照片…</p>

          <template v-else>
            <!-- 没有常驻地：要求在外地的预设给不出建议 -->
            <div v-if="residenceMissing.length" class="sg-residence">
              <p>还没有设置常驻地，{{ residenceMissing.map((n) => `「${n}」`).join('') }}暂时分不出哪些照片拍在外地。</p>
              <p>可以在左下角 <b>设置 → 图库 → 常驻地</b> 添加，添加好后回来看看。</p>
              <button type="button" class="sg-btn ghost small" @click="reload()">重新查看</button>
            </div>

            <p v-if="!groups.length" class="sg-note">所有预设都停用了。打开「管理预设」启用一个，就会在这里给出建议。</p>

            <section v-for="g in groups" :key="g.preset.id" class="sg-group" :data-fx="`sec:g${g.preset.id}`" :aria-labelledby="`sg-g-${g.preset.id}`">
              <div class="sg-group-head">
                <h3 :id="`sg-g-${g.preset.id}`">{{ g.preset.name }}</h3>
                <span class="sg-group-count">{{ g.drafts.length }} 次</span>
                <span v-if="g.overridden" class="sg-tag">已调整</span>
                <span class="sg-spacer"></span>
                <button type="button" class="sg-btn ghost small" :aria-expanded="!!gs(g.preset.id).editing"
                  :aria-controls="`sg-adj-${g.preset.id}`" @click="toggleAdjust(g)">调整条件</button>
              </div>

              <!-- 层 1：这一类建议的临时条件 -->
              <div v-if="gs(g.preset.id).editing" :id="`sg-adj-${g.preset.id}`" class="sg-adjust">
                <p class="sg-adjust-hint">仅本次查看，不改动预设</p>
                <PresetParamsFields v-model="gs(g.preset.id).params" compact />
                <p v-if="gs(g.preset.id).invalid" class="sg-inline-error">{{ gs(g.preset.id).invalid }}</p>
                <div class="sg-adjust-actions">
                  <button type="button" class="sg-btn ghost small" :disabled="!g.overridden && !gs(g.preset.id).dirty" @click="resetAdjust(g.preset.id)">重置条件</button>
                  <template v-if="gs(g.preset.id).saveName == null">
                    <button type="button" class="sg-btn ghost small" :disabled="!g.overridden || !!gs(g.preset.id).invalid"
                      v-tooltip="'把这套条件另存为一个新的预设，原来的预设不变'" @click="gs(g.preset.id).saveName = `${g.preset.name}（调整）`">保存为新预设</button>
                  </template>
                  <span v-else class="sg-save-row">
                    <input v-model="gs(g.preset.id).saveName" class="sg-input small" type="text" maxlength="50" aria-label="新预设的名称"
                      @keydown.enter.prevent="saveAsPreset(g.preset.id)" @keydown.esc.stop.prevent="gs(g.preset.id).saveName = null" />
                    <button type="button" class="sg-btn small primary" :disabled="!gs(g.preset.id).saveName?.trim() || busy" @click="saveAsPreset(g.preset.id)">保存</button>
                    <button type="button" class="sg-btn ghost small" @click="gs(g.preset.id).saveName = null">取消</button>
                  </span>
                  <span v-if="gs(g.preset.id).loading" class="sg-loading">正在重新查找…</span>
                </div>
              </div>

              <p v-if="g.notice && !NO_RESIDENCE(g.notice)" class="sg-note small">{{ g.notice }}</p>
              <p v-else-if="!g.drafts.length && !g.notice" class="sg-note small">
                按现在的条件没有找到<template v-if="g.overridden">，可以再放宽一些</template>。
              </p>

              <ul class="sg-list" :class="{ dim: gs(g.preset.id).loading }">
                <li v-for="d in g.drafts" :key="d.draftId" class="sg-card" :data-fx="`card:${keyOf(g.preset.id, d.draftId)}`"
                  :class="{ picked: picked.has(keyOf(g.preset.id, d.draftId)), leaving: leaving.has(keyOf(g.preset.id, d.draftId)) }"
                  :style="leaving.has(keyOf(g.preset.id, d.draftId)) ? { '--pull-i': leaving.get(keyOf(g.preset.id, d.draftId)) } : undefined"
                  :inert="leaving.has(keyOf(g.preset.id, d.draftId))" tabindex="0" :aria-label="`${d.title}，${formatRange(d.dateFrom, d.dateTo)}，${d.photoCount} 张`"
                  @keydown="onCardKey($event, g, d)">
                  <button type="button" class="sg-pick" role="checkbox" :aria-checked="picked.has(keyOf(g.preset.id, d.draftId))"
                    v-tooltip="picked.has(keyOf(g.preset.id, d.draftId)) ? '取消选中' : '选中，几条可合并为一本'"
                    :aria-label="`选中「${d.title}」`" @click="togglePick(g, d)">
                    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
                      <rect x="2.5" y="2.5" width="15" height="15" rx="4" fill="none" stroke="currentColor" stroke-width="1.5" />
                      <path v-if="picked.has(keyOf(g.preset.id, d.draftId))" d="M6 10.2l2.6 2.6L14 7.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
                    </svg>
                  </button>

                  <button type="button" class="sg-thumbs" tabindex="-1" aria-hidden="true" @click="openDetail(g, d)">
                    <span v-for="(u, i) in thumbs(d.previewPhotoIds)" :key="i" class="sg-thumb">
                      <img v-if="u" :src="u" alt="" loading="lazy" decoding="async" draggable="false" />
                    </span>
                  </button>

                  <div class="sg-card-txt">
                    <h4 class="sg-card-title">{{ d.title }}</h4>
                    <p class="sg-card-meta">
                      <span class="num">{{ formatRange(d.dateFrom, d.dateTo) }}</span>
                      <template v-if="d.cities.length"> · {{ d.cities.slice(0, 3).join('、') }}</template>
                      · <span class="num">{{ d.photoCount }}</span> 张<template v-if="d.editedCount"> · 成片 <span class="num">{{ d.editedCount }}</span></template>
                    </p>
                    <p class="sg-card-reason">{{ reasonOf(d) }}</p>
                    <div class="sg-card-actions">
                      <button type="button" class="sg-btn small" @click="openDetail(g, d)">收入相册</button>
                      <button type="button" class="sg-icon small" :aria-label="`忽略「${d.title}」`"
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
                <template v-if="g.hidden.coveredByAlbums">另有 {{ g.hidden.coveredByAlbums }} 次已收进相册</template>
                <template v-if="g.hidden.coveredByAlbums && g.hidden.dismissed">，</template>
                <template v-if="g.hidden.dismissed">{{ g.hidden.dismissed }} 次已忽略</template>
              </p>
            </section>

            <!-- 已忽略的建议 -->
            <section v-if="dismissed.length" class="sg-dismissed" data-fx="sec:dismissed">
              <button type="button" class="sg-fold" :aria-expanded="showDismissed" aria-controls="sg-dismissed-list" @click="showDismissed = !showDismissed">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" :class="{ turned: showDismissed }"><path d="M9 6l6 6-6 6" /></svg>
                已忽略的建议 <span class="num">{{ dismissed.length }}</span>
              </button>
              <ul v-if="showDismissed" id="sg-dismissed-list" class="sg-dis-list">
                <li v-for="r in dismissed" :key="r.id" class="sg-dis" tabindex="0" :aria-label="`${r.title}，${formatRange(r.dateFrom, r.dateTo)}`"
                  @keydown="onDismissedKey($event, r)">
                  <div class="sg-dis-txt">
                    <span class="sg-dis-title">{{ r.title }}</span>
                    <span class="sg-dis-meta"><span class="num">{{ formatRange(r.dateFrom, r.dateTo) }}</span> · {{ presetName(r.presetId) }}</span>
                  </div>
                  <button type="button" class="sg-icon small" :aria-label="`恢复「${r.title}」`" :disabled="busy" @click="restore(r)">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
                  </button>
                </li>
              </ul>
            </section>
          </template>
        </div>

        <!-- 多选后合并 -->
        <footer v-if="!detail && picked.size" class="sg-foot" :class="{ naming: mergeName != null }">
          <template v-if="mergeName == null">
            <span class="sg-foot-txt">已选 <span class="num">{{ picked.size }}</span> 条</span>
            <span class="sg-spacer"></span>
            <button type="button" class="sg-btn ghost small" @click="picked.clear()">取消选择</button>
            <span class="tip-host" v-tooltip="mergeBlock || (picked.size < 2 ? '至少选两条' : '')">
              <button type="button" class="sg-btn small primary" :disabled="picked.size < 2 || !!mergeBlock" @click="startMerge">合并为一本</button>
            </span>
          </template>
          <template v-else>
            <p class="sg-foot-preview" aria-live="polite">
              <template v-if="mergePreviewLoading">正在统计将收进的照片…</template>
              <template v-else-if="mergePreviewError">{{ mergePreviewError }}</template>
              <template v-else-if="mergePreview">
                已选 <span class="num">{{ picked.size }}</span> 条 · 将收进 <b class="num">{{ mergePreview.total }}</b> 张（已去重<template v-if="mergePreview.editedCount">，含成片 <span class="num">{{ mergePreview.editedCount }}</span> 张</template>）
              </template>
            </p>
            <div class="sg-foot-row">
              <input ref="mergeInputRef" v-model="mergeName" class="sg-input" type="text" maxlength="100" placeholder="合并后的相册名称"
                aria-label="合并后的相册名称" @keydown.enter.prevent="doMerge" @keydown.esc.stop.prevent="cancelMerge" />
              <button type="button" class="sg-btn ghost small" @click="cancelMerge">取消</button>
              <button type="button" class="sg-btn small primary" :disabled="!mergeName.trim() || busy" @click="doMerge">合并</button>
            </div>
          </template>
        </footer>

        <Transition name="sg-fade">
          <div v-if="toast" :key="toast.id" class="sg-toast" :class="{ error: toast.error }" role="status" aria-live="polite">
            <span class="sg-toast-text">{{ toast.text }}</span>
            <RouterLink v-if="toast.albumId" :to="`/albums/${toast.albumId}`" class="sg-toast-link">去看看</RouterLink>
          </div>
        </Transition>
      </aside>
    </Transition>

    <PresetManagerModal v-if="managerOpen" @close="managerOpen = false" />
  </div>
</template>

<script setup lang="ts">
/**
 * 相册墙的「建议」面板：按预设分组列出自动找到的经历（草稿），可以——
 * - 对一类建议临时「调整条件」，实时重新查找（仅本次查看，不改动预设）；
 * - 点开一条确认名称、微调「收纳范围」后收入相册；
 * - 多选几条「合并为一本」；「忽略」不想要的，在底部「已忽略的建议」里恢复。
 * 面板关着时也在后台读取，供相册墙入口显示条数和新建议提示。预设、建议、相册变化时自动刷新。
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import PresetManagerModal from './PresetManagerModal.vue'
import PresetParamsFields from './PresetParamsFields.vue'
import SuggestionConfirm from './SuggestionConfirm.vue'
import { matches } from '../../composables/shortcuts'
import { usePhotosStore } from '../../stores/photos'
import { formatRange, type AlbumSummary } from '../../utils/albumsApi'
import { playFlip, snapshotRects } from '../../utils/flipMove'
import {
  checkParams,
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

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  (e: 'update:open', v: boolean): void
  (e: 'summary', s: { count: number; hasNew: boolean; loaded: boolean }): void
}>()

const store = usePhotosStore()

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
async function reload() {
  const mine = ++seq
  try {
    const [q, dis] = await Promise.all([querySuggestions(), fetchDismissed()])
    if (mine !== seq) return
    // 刚收入的建议正被抽走：等它抽完、版面补好位，再换新数据，免得卡片中途凭空消失
    while (pulling) {
      await pulling
      if (mine !== seq) return
    }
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
  } catch (e: any) {
    if (mine !== seq) return
    error.value = e?.message || String(e)
  }
}

reload()
if (store.items.length === 0 && !store.loading) store.fetchAll()

useSuggestionEvents(() => reload())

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
  return n ? `发现 ${n} 次经历，确认后才会成为相册` : '暂时没有新的经历'
})

const residenceMissing = computed(() => groups.value.filter((g) => NO_RESIDENCE(g.notice)).map((g) => g.preset.name))

// ---------- 缩略图与文字 ----------
const thumbById = computed(() => {
  const m = new Map<string, string>()
  for (const p of store.items) if (p.thumbnailUrl) m.set(p.id, p.thumbnailUrl)
  return m
})
const thumbs = (ids: string[]) => {
  const list = ids.slice(0, 3).map((id) => thumbById.value.get(id) ?? null)
  while (list.length < 3) list.push(null)
  return list
}
const reasonOf = (d: Draft) => d.reason.replace(/^按「[^」]*」识别[：:]\s*/, '')
const keyOf = (presetId: string, draftId: string) => `${presetId}:${draftId}`
const presetName = (id: string) => baseOf(id)?.preset.name ?? '已删除的预设'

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
        st.invalid = e?.message || '没能重新查找'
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
    say(`已保存为新预设「${p.name}」`)
    reload()
  } catch (e: any) {
    say(e?.message || '没能保存', true)
  } finally {
    busy.value = false
  }
}

// ---------- 层 2：单条确认 ----------
const detail = ref<{ key: string; draft: Draft; scope: DraftScope } | null>(null)

let listScroll = 0 // 点开单条确认前列表滚到哪了：收入后回到列表要看得见被抽走的那条
function openDetail(g: SuggestionGroup, d: Draft) {
  listScroll = bodyRef.value?.scrollTop ?? 0
  detail.value = { key: keyOf(g.preset.id, d.draftId), draft: d, scope: scopeOf(g.preset.id) }
  nextTick(() => panelRef.value?.focus())
}

function onConfirmed(album: AlbumSummary) {
  const key = detail.value?.key
  detail.value = null
  nextTick(() => {
    if (bodyRef.value) bodyRef.value.scrollTop = listScroll // 列表是重新挂载的，滚动位置要补回来
  })
  say(`已收入相册「${album.name}」`, false, album.id)
  if (key) pullOut([key]) // 这条建议被抽走，补位完成后才换新数据
  reload()
}

// ---------- 抽走：收入相册后，那几条建议从列表里被抽出去 ----------
// 卡片先微微抬起，再朝左边的相册墙滑出（滑到面板边缘被裁掉）并淡出。要等它们完全看不见了，才从列表里拿掉，
// 剩下的卡片和分组再用 FLIP 滑过去补位（同相册墙删除相册的补位）：滑出的卡片和上移的卡片任何时候都不会叠在一起。
// 合并多条时依次抽走，等最后一条也消失后一起补位。低动效：卡片淡出，其余直接到位。
const PULL_MS = 560 // 一条建议被抽走的时长
const PULL_GONE = 0.5 // 抽到这个比例时它已经完全透明（见 sg-pull 的关键帧），可以拿掉并补位
const PULL_STAGGER = 70 // 一次收入多条（合并）时的错开间隔
const leaving = reactive(new Map<string, number>()) // 正在被抽走的建议 -> 第几条
const exited = reactive(new Set<string>()) // 已经从列表里拿掉、等新数据的建议
let pulling: Promise<void> | null = null

// 开发模式下的临时开关：A 朝墙滑出 / B 原地抬起淡出。选定后会删掉，只留一种
const DEV = import.meta.env.DEV
const PULL_KEY = 'mpm:sg-pull'
const pullStyle = ref<'slide' | 'lift'>(DEV && localStorage.getItem(PULL_KEY) === 'lift' ? 'lift' : 'slide')
watch(pullStyle, (v) => {
  try {
    localStorage.setItem(PULL_KEY, v)
  } catch { /* 存储不可用时忽略 */ }
})

function pullOut(keys: string[]) {
  const low = document.documentElement.dataset.motion === 'low'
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
const mergeBlock = computed(() => (picked.size >= 2 && !mergeScope.value ? '调整过条件的建议，只能和同一类的合并；先重置条件再试' : ''))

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
    const previewLabel = mergeName.value.trim() || items[0]?.draft.title || '合并相册'
    const r = await mergeSuggestions(
      { ...scope, draftIds: items.map((p) => p.draft.draftId), name: previewLabel, dryRun: true },
      mine.signal,
    )
    if (mine !== mergePreviewCtrl) return
    mergePreview.value = { total: r.preview.total, editedCount: r.preview.editedCount }
    mergePreviewLoading.value = false
  } catch (e: any) {
    if (mine !== mergePreviewCtrl || e?.name === 'AbortError') return
    mergePreviewError.value = e?.message || '没能统计张数'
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
    say(`已合并为一本「${r.album.name}」`, false, r.album.id)
    pullOut(keys)
    reload()
  } catch (e: any) {
    say(e?.message || '没能合并', true)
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
    say(`已忽略「${d.title}」，可在下方恢复`)
    reload()
  } catch (e: any) {
    say(e?.message || '没能忽略', true)
  } finally {
    busy.value = false
  }
}

async function restore(r: DismissedSuggestion) {
  if (busy.value) return
  busy.value = true
  try {
    await restoreDismissed(r.id)
    say(`已恢复「${r.title}」`)
    reload()
  } catch (e: any) {
    say(e?.message || '没能恢复', true)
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

/** 聚焦在一条建议上时：回车 收入相册，空格 选中，X 忽略 */
function onCardKey(e: KeyboardEvent, g: SuggestionGroup, d: Draft) {
  if (!plainKey(e)) return
  const onCard = e.target === e.currentTarget
  if (onCard && e.key === 'Enter') {
    e.preventDefault()
    openDetail(g, d)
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
  e.preventDefault()
  if (detail.value) detail.value = null
  else close()
}

// 打开时重新看一遍（常驻地在设置里改了不会发通知）
watch(
  () => props.open,
  (v, was) => {
    if (v) {
      if (was !== undefined) reload()
      lastFocus = document.activeElement as HTMLElement | null
      window.addEventListener('keydown', onKey, true)
      nextTick(() => panelRef.value?.focus())
    } else {
      window.removeEventListener('keydown', onKey, true)
      detail.value = null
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

// ---------- 提示 ----------
const toast = ref<{ id: number; text: string; error?: boolean; albumId?: number } | null>(null)
let toastTimer: number | null = null
let toastId = 0
function say(text: string, isError = false, albumId?: number) {
  if (toastTimer != null) clearTimeout(toastTimer)
  toast.value = { id: ++toastId, text, error: isError, albumId }
  if (isError) reload() // 多半是建议已经变了：重新整理一遍
  toastTimer = window.setTimeout(() => (toast.value = null), albumId ? 6000 : 3600)
}

onBeforeUnmount(() => {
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

/* 另一种手感（待主人选定后只留一种）：原地抬起、放大一点后淡出。
   抬起和放大加起来不超过卡片之间的 10px 间隙，不会压到相邻的卡片 */
.sg-root[data-pull='lift'] .sg-card.leaving {
  animation-name: sg-pull-lift;
}

@keyframes sg-pull-lift {
  0% {
    transform: none;
    box-shadow: 0 0 0 transparent;
    opacity: 1;
    animation-timing-function: cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  18% {
    transform: translateY(-6px) scale(1.02);
    box-shadow: 0 14px 30px var(--sg-pull-shadow);
    opacity: 1;
    animation-timing-function: ease-in;
  }
  50%,
  100% {
    transform: translateY(-6px) scale(1.03);
    box-shadow: 0 18px 36px var(--sg-pull-shadow);
    opacity: 0;
  }
}

html[data-motion='low'] .sg-card.leaving {
  animation: sg-pull-fade 160ms linear forwards;
}

@keyframes sg-pull-fade {
  to {
    opacity: 0;
  }
}

/* 临时调试开关（只在开发模式出现）：贴在标题旁的两个小按钮，不抢眼；选定后整块删掉 */
.sg-title-row {
  display: flex;
  align-items: center;
  gap: 14px;
}

.sg-dev {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.sg-dev button {
  min-height: 32px;
  padding: 0 10px;
  font-family: inherit;
  font-size: 12px;
  color: var(--p-muted);
  background: transparent;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  transition: color 0.15s, background-color 0.15s;
}

.sg-dev button:hover {
  color: var(--p-text);
}

.sg-dev button[aria-pressed='true'] {
  color: var(--p-text);
  background: color-mix(in srgb, var(--p-line) 70%, transparent);
}

.sg-dev button:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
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

.sg-card:hover .sg-thumb:nth-child(2) {
  transform: rotate(-8deg) translate(-10px, 3px);
}

.sg-card:hover .sg-thumb:nth-child(3) {
  transform: rotate(8deg) translate(12px, -3px);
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
  padding: 8px 16px;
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

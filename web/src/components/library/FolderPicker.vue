<template>
  <div class="lav-picker">
    <div class="lav-pathbar">
      <input
        ref="pathInputRef"
        v-model="pathInput"
        class="lav-path"
        :class="{ 'is-error': !!browseError }"
        type="text"
        :placeholder="ui('输入或粘贴路径，按回车跳转')"
        spellcheck="false"
        :aria-label="ui('文件夹路径')"
        @keydown.enter.prevent="jumpToInput"
        @input="browseError = ''"
      />
    </div>
    <p class="lav-err-slot" :role="browseError ? 'alert' : undefined">{{ browseError }}</p>

    <!-- 切换目录时保留旧列表并调暗，避免闪烁；仅首次加载时显示「加载中…」 -->
    <div ref="listRef" class="lav-list" :class="{ busy: loading && listing }" role="region" :aria-label="ui('文件夹列表')">
      <div v-if="!listing" class="lav-empty">{{ loading ? ui('加载中…') : '' }}</div>

      <template v-else>
        <!-- 第一行 ..：返回上一级；盘符根目录的 .. 回到「此电脑」，「此电脑」没有 .. -->
        <button
          v-if="canGoUp"
          type="button"
          class="lav-row lav-parent"
          :aria-label="ui('返回上一级')"
          @click="goUp"
        >
          <svg class="lav-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 14L4 9l5-5" />
            <path d="M4 9h10a6 6 0 0 1 6 6v4" />
          </svg>
          <span class="lav-name">..</span>
        </button>

        <template v-if="listing.shortcuts?.length">
          <div class="lav-grp">{{ ui('快捷位置') }}</div>
          <button
            v-for="s in listing.shortcuts"
            :key="'s:' + s.path"
            type="button"
            class="lav-row"
            v-tooltip="s.path"
            @click="openDir(s.path)"
          >
            <svg class="lav-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 11l9-8 9 8" />
              <path d="M5 10v10h14V10" />
            </svg>
            <span class="lav-name">{{ s.name }}</span>
            <svg class="lav-chev" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor"
              stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        </template>

        <div v-if="listing.shortcuts?.length && listing.entries.length" class="lav-grp">
          {{ listing.path === null ? ui('磁盘') : ui('文件夹') }}
        </div>

        <button
          v-for="e in listing.entries"
          :key="e.path"
          type="button"
          class="lav-row"
          @click="openDir(e.path)"
        >
          <svg v-if="listing.path === null" class="lav-ico" viewBox="0 0 24 24" width="16" height="16" fill="none"
            stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <rect x="3" y="7" width="18" height="10" rx="2" />
            <circle cx="17" cy="12" r="1" />
          </svg>
          <svg v-else class="lav-ico" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
            stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          </svg>
          <span class="lav-name" v-tooltip.overflow="e.name">{{ e.name }}</span>
          <span v-if="isCurrent(e.path)" class="lav-tag">{{ ui('当前位置') }}</span>
          <svg class="lav-chev" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor"
            stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>

        <div v-if="!listing.entries.length && listing.path !== null" class="lav-empty">
          {{ ui('这里没有子文件夹') }}
        </div>
      </template>
    </div>

    <div class="lav-foot">
      <span class="lav-sel" v-tooltip.overflow="canNext ? `${selectedPrefix}${selectedPath}` : blockedHere ? blockedHint : ''">
        <template v-if="canNext">{{ selectedPrefix }}<b>{{ selectedPath }}</b></template>
        <template v-else-if="blockedHere">{{ blockedHint }}</template>
        <template v-else>{{ emptyHint }}</template>
      </span>
      <button type="button" class="act-btn quiet" @click="emit('cancel')">{{ ui('取消') }}</button>
      <button type="button" class="act-btn primary" :disabled="!canNext" @click="emit('next', selectedPath)">
        {{ nextText }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { samePath } from '../../utils/folderPath'
import type { FsDirsResponse } from './types'
import './library-wizard.css'

/**
 * 选一个文件夹，返回路径。只管浏览和选择，不管选完做什么：
 * 「添加图库」「重新指定位置」都用它，底部提示、按钮文案、起始位置、不能选的位置由使用方传入。
 * 当前所在的文件夹就是「选中」的那个：进入哪个文件夹，选的就是它。
 */
const props = withDefaults(
  defineProps<{
    /** 起始文件夹；不存在时从往上最近一级还存在的文件夹开始。不传从「此电脑」（磁盘列表）开始 */
    startPath?: string | null
    /** 选中后底部显示的前缀，如「将扫描：」「改到：」 */
    selectedPrefix: string
    /** 还没选（在磁盘列表里）时底部的提示 */
    emptyHint: string
    /** 「下一步」按钮文案 */
    nextText: string
    /** 不能选的文件夹（如图库现在的位置）；列表里标「当前位置」，进入它时「下一步」不可点 */
    currentPath?: string | null
    /** 进入不能选的文件夹时底部的提示 */
    blockedHint?: string
  }>(),
  { startPath: null, currentPath: null, blockedHint: '' },
)

const emit = defineEmits<{
  (e: 'next', path: string): void
  (e: 'cancel'): void
  (e: 'update:folder', path: string): void
}>()

const listing = ref<FsDirsResponse | null>(null)
const loading = ref(true)
const browseError = ref('')
const pathInput = ref('')
const selectedPath = ref('')
const listRef = ref<HTMLDivElement>()
const pathInputRef = ref<HTMLInputElement>()

// 请求序号：连续快速点击时只采用最后一次请求的结果
let requestSeq = 0
let unmounted = false

type LoadResult = 'ok' | 'fail' | 'stale'

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json() as any
    return displayError(String(data?.message || data?.error || fallback))
  } catch {
    return fallback
  }
}

async function loadDir(target: string | null, nearest = false): Promise<LoadResult> {
  const seq = ++requestSeq
  loading.value = true
  browseError.value = ''

  let result: LoadResult = 'fail'
  let message = ''
  try {
    const url = '/api/fs/dirs' + (target ? `?path=${encodeURIComponent(target)}${nearest ? '&nearest=1' : ''}` : '')
    const res = await fetch(url)
    if (seq !== requestSeq || unmounted) return 'stale'

    if (res.ok) {
      const data = (await res.json()) as FsDirsResponse
      if (seq !== requestSeq || unmounted) return 'stale'
      listing.value = data
      const nextPath = data.path ?? ''
      selectedPath.value = nextPath
      pathInput.value = nextPath
      emit('update:folder', nextPath)
      result = 'ok'
    } else {
      message = await parseErrorMessage(res, ui('读取文件夹失败'))
      if (seq !== requestSeq || unmounted) return 'stale'
    }
  } catch {
    if (seq !== requestSeq || unmounted) return 'stale'
    message = ui('读取文件夹失败：无法连接到服务器')
  }

  loading.value = false
  if (result === 'ok') {
    await nextTick()
    if (listRef.value) listRef.value.scrollTop = 0
  } else {
    browseError.value = message
  }
  return result
}

// 是否在 Windows 盘符根目录（如 C:\），其 .. 是「此电脑」（磁盘列表）
const isDriveRoot = (p: string) => /^[a-zA-Z]:[\\/]?$/.test(p)

const upTarget = computed<string | null | undefined>(() => {
  const l = listing.value
  if (!l || l.path === null) return undefined
  if (l.parent !== null) return l.parent
  return isDriveRoot(l.path) ? null : undefined
})

const canGoUp = computed(() => upTarget.value !== undefined)
const isCurrent = (p: string) => !!props.currentPath && samePath(p, props.currentPath)
const blockedHere = computed(() => !loading.value && !!selectedPath.value && isCurrent(selectedPath.value))
const canNext = computed(
  () => !loading.value && !!listing.value && listing.value.path !== null && !!selectedPath.value && !blockedHere.value,
)

function openDir(target: string) {
  void loadDir(target)
}

function goUp() {
  const t = upTarget.value
  if (t !== undefined) void loadDir(t)
}

function jumpToInput() {
  const v = pathInput.value.trim()
  void loadDir(v || null)
}

onMounted(() => {
  emit('update:folder', '')
  void loadDir(props.startPath || null, true)
})

onUnmounted(() => {
  unmounted = true
})
</script>

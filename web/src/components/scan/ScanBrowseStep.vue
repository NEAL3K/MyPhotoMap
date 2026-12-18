<template>
    <div class="modal-content">
        <h2 class="modal-title">选择文件夹</h2>

        <!-- 当前路径 + 上一级 -->
        <div class="browse-pathbar">
            <div class="browse-path" v-tooltip.overflow="currentLabel">{{ currentLabel }}</div>
            <button type="button" class="modal-btn modal-btn-secondary browse-up" :disabled="!canGoUp || loading"
                @click="goUp">
                上一级
            </button>
        </div>

        <!-- 切换目录时保留旧列表并调暗，避免列表闪成「加载中」；只有首次加载才显示提示 -->
        <div ref="listRef" class="browse-list" :class="{ busy: loading && listing }">
            <div v-if="!listing" class="browse-hint">{{ loading ? '加载中…' : '' }}</div>

            <template v-else-if="listing">
                <!-- 根视图：快捷位置 -->
                <template v-if="listing.shortcuts?.length">
                    <div class="browse-group-title">快捷位置</div>
                    <button v-for="s in listing.shortcuts" :key="'s:' + s.path" type="button" class="browse-row"
                        v-tooltip="s.path" @click="open(s.path)">
                        <svg class="browse-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M3 11l9-8 9 8" />
                            <path d="M5 10v10h14V10" />
                        </svg>
                        <span class="browse-name">{{ s.name }}</span>
                    </button>
                </template>

                <div v-if="listing.shortcuts?.length && listing.entries.length" class="browse-group-title">
                    {{ listing.path === null ? '磁盘' : '文件夹' }}
                </div>

                <button v-for="e in listing.entries" :key="e.path" type="button" class="browse-row"
                    @click="open(e.path)">
                    <svg v-if="listing.path === null" class="browse-icon" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <rect x="3" y="14" width="18" height="6" rx="1.5" />
                        <path d="M5 14l2-9h10l2 9" />
                        <path d="M7 17h.01" />
                    </svg>
                    <svg v-else class="browse-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                    </svg>
                    <span class="browse-name" v-tooltip.overflow="e.name">{{ e.name }}</span>
                </button>

                <div v-if="!listing.entries.length && listing.path !== null" class="browse-hint">
                    此文件夹下没有子文件夹
                </div>
            </template>
        </div>

        <!-- 请求失败（如权限不足）：留在当前文件夹，只显示一行提示 -->
        <div v-if="error" class="browse-error">{{ error }}</div>

        <div class="modal-actions">
            <button type="button" class="modal-btn modal-btn-secondary" @click="$emit('back')">
                返回
            </button>
            <button type="button" class="modal-btn modal-btn-secondary" :disabled="!canSelect"
                @click="selectCurrent">
                选择此文件夹
            </button>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted } from 'vue'
import './scan-steps.css'
import type { FsDirsResponse } from './types'

const props = defineProps<{
    /** 起始路径：存在则从这里开始，不存在则向上找最近的存在的上级 */
    startPath: string
}>()

const emit = defineEmits<{
    (e: 'select', path: string): void
    (e: 'back'): void
}>()

const listing = ref<FsDirsResponse | null>(null)
const loading = ref(true)
const error = ref('')
const listRef = ref<HTMLDivElement>()

// 请求序号：连续快速点击时只采用最后一次请求的结果
let requestSeq = 0
let unmounted = false

type LoadResult = 'ok' | 'fail' | 'stale'

/** 加载某个目录（target 为 null 表示根视图）。silent 时失败不显示错误，用于起始路径回退 */
const load = async (target: string | null, silent = false): Promise<LoadResult> => {
    const seq = ++requestSeq
    loading.value = true
    error.value = ''

    let result: LoadResult = 'fail'
    let message = ''
    try {
        const url = '/api/fs/dirs' + (target ? `?path=${encodeURIComponent(target)}` : '')
        const res = await fetch(url)
        if (seq !== requestSeq || unmounted) return 'stale'

        if (res.ok) {
            listing.value = (await res.json()) as FsDirsResponse
            if (seq !== requestSeq || unmounted) return 'stale'
            result = 'ok'
        } else {
            try {
                const data = await res.json() as any
                message = data?.message || data?.error || '读取文件夹失败'
            } catch {
                message = '读取文件夹失败'
            }
            if (seq !== requestSeq || unmounted) return 'stale'
        }
    } catch {
        if (seq !== requestSeq || unmounted) return 'stale'
        message = '无法连接到服务器，请检查服务器是否正常运行'
    }

    loading.value = false
    if (result === 'ok') {
        // 新目录的列表从顶部开始看
        nextTick(() => { if (listRef.value) listRef.value.scrollTop = 0 })
    } else if (!silent) {
        error.value = message
    }
    return result
}

/** 字符串层面求上一级，用于起始路径不存在时逐级回退；到头返回 null */
const parentOfPath = (p: string): string | null => {
    const trimmed = p.replace(/[\\/]+$/, '')
    const i = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
    if (i < 0) return null
    const up = trimmed.slice(0, i)
    if (/^[a-zA-Z]:$/.test(up)) return up + '\\'
    return up === '' ? '/' : up
}

/** 起始路径：先试本身，失败则逐级向上，全部失败就显示根视图 */
const start = async () => {
    let candidate: string | null = props.startPath.trim() || null
    while (candidate) {
        const r = await load(candidate, true)
        if (r === 'ok' || r === 'stale') return
        candidate = parentOfPath(candidate)
    }
    await load(null)
}

onMounted(start)
onUnmounted(() => { unmounted = true })

// 是否在 Windows 盘符根目录（如 C:\），其「上一级」是磁盘列表
const isDriveRoot = (p: string) => /^[a-zA-Z]:[\\/]?$/.test(p)

/** 上一级的目标：undefined 表示无上一级，null 表示回到根视图 */
const upTarget = computed<string | null | undefined>(() => {
    const l = listing.value
    if (!l || l.path === null) return undefined
    if (l.parent !== null) return l.parent
    return isDriveRoot(l.path) ? null : undefined
})

const canGoUp = computed(() => upTarget.value !== undefined)
const canSelect = computed(() => !loading.value && !!listing.value && listing.value.path !== null)

const currentLabel = computed(() => {
    const l = listing.value
    if (!l) return '…'
    return l.path ?? '此电脑'
})

const open = (target: string) => { load(target) }

const goUp = () => {
    const t = upTarget.value
    if (t !== undefined) load(t)
}

const selectCurrent = () => {
    if (canSelect.value && listing.value?.path) emit('select', listing.value.path)
}

// 供父组件的键盘处理使用
defineExpose({ selectCurrent, canSelect })
</script>

<style scoped>
@import './scan-steps.css';

/* 当前路径条 */
.browse-pathbar {
    display: flex;
    align-items: stretch;
    gap: 8px;
    margin: 16px 0 12px;
}

.browse-path {
    flex: 1 1 auto;
    min-width: 0;
    padding: 8px 12px;
    background: rgba(0, 0, 0, 0.2);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    color: rgba(255, 255, 255, 0.85);
    font-size: 13px;
    font-family: 'Consolas', 'Monaco', monospace;
    line-height: 1.4;
    word-break: break-all;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.browse-up {
    flex-shrink: 0;
    padding: 0 14px;
    font-size: 14px;
    white-space: nowrap;
}

/* 子文件夹列表：固定高度，进出不同文件夹时弹窗不跳动 */
.browse-list {
    height: min(40vh, 360px);
    transition: opacity 0.15s ease;
    overflow-y: auto;
    margin-bottom: 12px;
    padding: 4px;
    background: rgba(0, 0, 0, 0.2);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 8px;
    box-sizing: border-box;
    scrollbar-width: thin;
    scrollbar-color: rgba(255, 255, 255, 0.25) transparent;
}

.browse-list.busy {
    opacity: 0.5;
    pointer-events: none;
}

.browse-list::-webkit-scrollbar {
    width: 6px;
}

.browse-list::-webkit-scrollbar-thumb {
    background: rgba(255, 255, 255, 0.25);
    border-radius: 3px;
}

.browse-list::-webkit-scrollbar-track {
    background: transparent;
}

.browse-group-title {
    padding: 8px 10px 4px;
    color: rgba(255, 255, 255, 0.5);
    font-size: 12px;
}

.browse-row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 10px;
    background: transparent;
    border: none;
    border-radius: 6px;
    color: rgba(255, 255, 255, 0.9);
    font-family: inherit;
    font-size: 15px;
    text-align: left;
    cursor: pointer;
    transition: background 0.15s ease;
}

.browse-row:hover {
    background: rgba(255, 255, 255, 0.12);
}

.browse-row:focus-visible {
    outline: 1px solid rgba(255, 255, 255, 0.5);
    outline-offset: -1px;
}

.browse-icon {
    flex-shrink: 0;
    width: 18px;
    height: 18px;
    color: rgba(255, 255, 255, 0.65);
}

.browse-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

/* 加载中 / 空文件夹 */
.browse-hint {
    padding: 36px 12px;
    text-align: center;
    color: rgba(255, 255, 255, 0.5);
    font-size: 14px;
}

/* 行内错误提示 */
.browse-error {
    background: rgba(239, 68, 68, 0.15);
    border: 1px solid rgba(239, 68, 68, 0.4);
    border-radius: 6px;
    padding: 8px 12px;
    margin-bottom: 12px;
    color: rgba(255, 255, 255, 0.95);
    font-size: 13px;
    word-break: break-all;
}
</style>

<template>
  <Teleport to="body">
    <Transition name="sd-fade">
      <div v-if="show" class="settings-dialog sd-overlay" v-on="overlay">
        <div ref="containerRef" class="sd-container" role="dialog" aria-modal="true" :aria-label="ui('设置')" tabindex="-1" @focusin="keys.remember">
          <header class="sd-top">
            <h2 class="sd-top-title">{{ ui('设置') }}</h2>
            <button type="button" class="sd-close" :aria-label="ui('关闭设置')" @click="close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div class="sd-layout">
            <aside class="sd-side">
              <div class="sd-search">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"
                  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
                <input v-model="query" type="text" :placeholder="ui('搜索设置')" spellcheck="false" :aria-label="ui('搜索设置')" />
              </div>
              <nav class="sd-nav" :aria-label="ui('设置分类')">
                <template v-for="g in groups" :key="g.label">
                  <p class="sd-group">{{ uiLabel(g.label) }}</p>
                  <button v-for="c in g.items" :key="c.id" type="button" class="sd-nav-btn"
                    :class="{ active: current === c.id }" :aria-current="current === c.id ? 'page' : undefined"
                    @click="current = c.id">
                    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
                      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <template v-if="c.id === 'general'">
                        <path d="M3 7h4m4 0h10M3 17h10m4 0h4" />
                        <circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" />
                      </template>
                      <template v-else-if="c.id === 'appearance'">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 3v18" />
                        <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" />
                      </template>
                      <template v-else-if="c.id === 'shortcuts'">
                        <rect x="2.5" y="6" width="19" height="12" rx="2" />
                        <path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8" />
                      </template>
                      <template v-else-if="c.id === 'library'">
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <circle cx="9" cy="10" r="1.6" />
                        <path d="M21 16l-5-5-8 8" />
                      </template>
                      <template v-else-if="c.id === 'ai'">
                        <circle cx="12" cy="8.5" r="3.8" />
                        <path d="M4.5 20c.6-4 3.6-6 7.5-6s6.9 2 7.5 6" />
                      </template>
                      <template v-else>
                        <circle cx="8" cy="15" r="4" />
                        <path d="M11 12l9-9" />
                        <path d="M16 7l3 3" />
                      </template>
                    </svg>
                    <span>{{ uiLabel(c.label) }}</span>
                  </button>
                </template>
                <p v-if="!visibleCategories.length" class="sd-empty">{{ ui('没有匹配的设置') }}</p>
              </nav>
              <p v-if="serverVersion" class="sd-version">{{ ui('版本 {0}', serverVersion) }}</p>
            </aside>

            <section class="sd-main">
              <div class="sd-scroll">
                <h2 class="sd-title">{{ uiLabel(currentLabel) }}</h2>
                <div class="sd-body">
                  <component :is="panes[current]" v-if="visibleCategories.length" />
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { englishLabel, ui, uiLabel } from '../../composables/uiText'
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch, type Component } from 'vue'
import { categories, type CategoryId, type SettingsCategory } from './registry'
import GeneralPane from './panes/GeneralPane.vue'
import AppearancePane from './panes/AppearancePane.vue'
import ShortcutsPane from './panes/ShortcutsPane.vue'
import LibraryPane from './panes/LibraryPane.vue'
import AiPane from './panes/AiPane.vue'
import ApiPane from './panes/ApiPane.vue'
import { lockPageScroll } from './useScrollLock'
import { clearSettingsFocus, settingsCategory } from '../../composables/settingsControl'
import { useOverlayDismiss } from '../../composables/overlayDismiss'
import { dialogKeys } from '../../composables/dialogKeys'
import { fetchServerVersion } from '../../utils/serverVersion'
import './settings.css'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

const panes: Record<CategoryId, Component> = {
  general: GeneralPane,
  appearance: AppearancePane,
  shortcuts: ShortcutsPane,
  library: LibraryPane,
  ai: AiPane,
  api: ApiPane,
}

const current = settingsCategory
const query = ref('')

const visibleCategories = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return categories
  // 切换界面语言时仍保留当前搜索结果和设置页。
  const matches = (label: string) => label.toLowerCase().includes(q) || englishLabel(label).toLowerCase().includes(q)
  return categories.filter(
    (c) =>
      matches(c.label) ||
      c.items.some((it) => matches(it.title) || it.keywords.some(matches)),
  )
})

// 侧栏按分组小标题归并（保持注册顺序）
const groups = computed(() => {
  const out: { label: string; items: SettingsCategory[] }[] = []
  for (const c of visibleCategories.value) {
    const last = out[out.length - 1]
    if (last && last.label === c.group) last.items.push(c)
    else out.push({ label: c.group, items: [c] })
  }
  return out
})

// 搜索后若当前分类被过滤掉，自动切到第一个匹配项
watch(visibleCategories, (list) => {
  if (list.length && !list.some((c) => c.id === current.value)) current.value = list[0].id
})

const currentLabel = computed(() => categories.find((c) => c.id === current.value)?.label ?? ui('设置'))

// 图库页里的扫描 / 重置模态框打开时，Esc 交给它们处理，不关闭下层的设置对话框
const childModalOpen = ref(false)
provide('settingsChildModalOpen', childModalOpen)

// 侧栏底部的版本号：以正在运行的后端为准，每次打开重新读取
const serverVersion = ref<string | null>(null)
async function loadServerVersion() {
  serverVersion.value = null
  serverVersion.value = await fetchServerVersion()
}

function close() {
  emit('update:show', false)
}
const overlay = useOverlayDismiss(close)

function onKeydown(e: KeyboardEvent) {
  if (props.show && !childModalOpen.value) keys.onKey(e)
}

// 打开期间锁定背景页面：画廊页滚动的是视口，遮罩只挡得住鼠标，挡不住滚轮穿透和键盘滚动
const containerRef = ref<HTMLElement>()
let unlockScroll: (() => void) | null = null
const keys = dialogKeys(() => containerRef.value, close)

// 空格 / 翻页 / 方向键默认滚动的是“焦点所在的滚动区域”；对话框外的目标一律不让它滚
const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'])
function guardScrollKeys(e: KeyboardEvent) {
  if (!SCROLL_KEYS.has(e.key) || e.defaultPrevented) return
  const t = e.target
  if (t instanceof HTMLElement) {
    // 对话框自己、叠在它上面的其他模态框、以及输入框 / 按钮等控件（空格要正常输入 / 点击）都不管
    if (containerRef.value?.contains(t) || t.closest('[role="dialog"]')) return
    if (t.isContentEditable || t.closest('input, textarea, select, button, a[href]')) return
  }
  e.preventDefault()
}

function lock() {
  if (unlockScroll) return
  unlockScroll = lockPageScroll()
  document.addEventListener('keydown', guardScrollKeys, true)
  keys.open()
  // 把焦点移进对话框：键盘滚动的目标随之落在对话框内
  nextTick(() => containerRef.value?.focus({ preventScroll: true }))
}

function unlock() {
  if (!unlockScroll) return
  unlockScroll()
  unlockScroll = null
  document.removeEventListener('keydown', guardScrollKeys, true)
  keys.close()
}

watch(
  () => props.show,
  (v) => {
    if (v) {
      query.value = ''
      loadServerVersion()
      lock()
    } else {
      clearSettingsFocus()
      unlock()
    }
  },
  { immediate: true },
)

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  unlock()
})
</script>

<style scoped>
.sd-overlay {
  position: fixed;
  inset: 0;
  /* 高于查看器（1000），低于重置模态框（1080）、地点 / 取消确认框（1100） */
  z-index: 1050;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
  /* 遮罩上的滚轮不往背景传 */
  overscroll-behavior: contain;
}

/* 版式参照 Claude Code 的设置页：顶部一条标题栏，下面左侧分类、右侧内容。
   「顶栏 + 侧栏」比右侧内容略深一档，对比度保持很小：
   - 日间：不透明，顶栏侧栏是米黄，右侧内容是更浅的暖白；
   - 夜间：不透明，顶栏侧栏是淡黑，右侧内容是中性深灰。
   --sd-base 是顶栏侧栏的底色，--sd-content 是右侧内容的底色。
   顶栏和侧栏里的文字、线条、悬停色统一用 --sd-chrome-* 变量，日夜各定义一套 */
.sd-container {
  --sd-base: #f1eee6;
  --sd-chrome-tint: transparent;
  --sd-chrome-line: #e2ddd1;
  --sd-chrome-text: var(--ui-text-muted);
  --sd-chrome-strong: var(--ui-text-highlighted);
  --sd-chrome-hover: #e4dfd3;
  --sd-chrome-field: #faf8f3;
  --sd-content: #faf8f3;

  display: flex;
  flex-direction: column;
  width: min(1120px, 94vw);
  height: min(800px, 92vh);
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid #d6d0c3;
  background: var(--sd-base);
  color: var(--ui-text);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
}

/* 焦点是程序移进来的（为了让键盘滚动留在对话框内），不画焦点环 */
.sd-container:focus {
  outline: none;
}

:global(html.dark .sd-container) {
  --sd-base: #18181a;
  --sd-chrome-tint: transparent;
  --sd-chrome-line: rgba(255, 255, 255, 0.08);
  --sd-chrome-text: #a1a1a8;
  --sd-chrome-strong: #f4f4f5;
  --sd-chrome-hover: rgba(255, 255, 255, 0.1);
  --sd-chrome-field: rgba(255, 255, 255, 0.07);
  --sd-content: #1f1f22;
  border-color: var(--sd-chrome-line);
}

/* 主题自带的 --ui-* 是偏冷的灰（日间）和偏蓝的深蓝灰（夜间），右侧内容区在这里重定义：
   日间换成暖灰，夜间换成中性灰，里面的控件才和面板底色同一色调 */
.sd-main {
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;
}

:global(html.dark .sd-main) {
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
}

.sd-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  padding: 12px 14px 12px 24px;
  border-bottom: 1px solid var(--sd-chrome-line);
  background: var(--sd-chrome-tint);
}

.sd-top-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--sd-chrome-strong);
}

.sd-close {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.sd-close:hover {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.sd-close:focus-visible,
.sd-nav-btn:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

.sd-layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

.sd-side {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 272px;
  flex-shrink: 0;
  padding: 16px 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
  border-right: 1px solid var(--sd-chrome-line);
  background: var(--sd-chrome-tint);
  box-sizing: border-box;
}

.sd-search {
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: var(--sd-ctl-h);
  padding: 0 9px;
  border: 1px solid var(--sd-chrome-line);
  border-radius: var(--sd-r-ctl);
  background: var(--sd-chrome-field);
  color: var(--sd-chrome-text);
}

.sd-search:focus-within {
  border-color: var(--sd-chrome-text);
}

.sd-search input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sd-chrome-strong);
  font-size: var(--sd-fs-body);
}

.sd-search input::placeholder {
  color: var(--sd-chrome-text);
}

.sd-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sd-group {
  margin: 14px 10px 4px;
  font-size: var(--sd-fs-cap);
  color: var(--sd-chrome-text);
}

.sd-group:first-child {
  margin-top: 4px;
}

.sd-nav-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.sd-nav-btn:hover {
  color: var(--sd-chrome-strong);
}

.sd-nav-btn.active {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.sd-empty {
  margin: 8px 6px;
  font-size: var(--sd-fs-cap);
  color: var(--sd-chrome-text);
}

/* 贴在侧栏底部；侧栏放不下时排在分类之后随侧栏滚动，不盖住分类 */
.sd-version {
  flex-shrink: 0;
  margin: auto 10px 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--sd-chrome-text);
  user-select: text;
}

.sd-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--sd-content);
}

.sd-scroll {
  scrollbar-gutter: stable;
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 22px 36px 32px;
  box-sizing: border-box;
}

.sd-title {
  margin: 0 0 4px;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-title);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

/* 进出场 */
.sd-fade-enter-active,
.sd-fade-leave-active {
  transition: opacity 0.2s ease;
}

.sd-fade-enter-active .sd-container,
.sd-fade-leave-active .sd-container {
  transition: transform 0.2s ease;
}

.sd-fade-enter-from,
.sd-fade-leave-to {
  opacity: 0;
}

.sd-fade-enter-from .sd-container,
.sd-fade-leave-to .sd-container {
  transform: scale(0.96) translateY(8px);
}

/* 窄屏：侧栏变为顶部横向标签 */
@media (max-width: 640px) {
  .sd-top {
    padding: 8px 10px 8px 16px;
  }

  .sd-layout {
    flex-direction: column;
  }

  .sd-side {
    width: auto;
    padding: 12px;
    border-right: 0;
    border-bottom: 1px solid var(--sd-chrome-line);
    overflow-y: visible;
  }

  .sd-nav {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .sd-group {
    display: none;
  }

  .sd-scroll {
    padding: 16px 16px 20px;
  }
}

/* 低动效：无动画 */
:global(html[data-motion='low'] .sd-fade-enter-active),
:global(html[data-motion='low'] .sd-fade-leave-active),
:global(html[data-motion='low'] .sd-fade-enter-active .sd-container),
:global(html[data-motion='low'] .sd-fade-leave-active .sd-container),
:global(html[data-motion='low'] .sd-nav-btn),
:global(html[data-motion='low'] .sd-close) {
  transition: none;
}
</style>

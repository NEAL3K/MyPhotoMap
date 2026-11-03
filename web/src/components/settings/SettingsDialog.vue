<template>
  <Teleport to="body">
    <Transition name="sd-fade">
      <div v-if="show" class="settings-dialog sd-overlay" @click.self="close">
        <div class="sd-container" role="dialog" aria-modal="true" aria-label="设置">
          <header class="sd-top">
            <h2 class="sd-top-title">设置</h2>
            <button type="button" class="sd-close" aria-label="关闭设置" title="关闭" @click="close">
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
                <input v-model="query" type="text" placeholder="搜索设置" spellcheck="false" aria-label="搜索设置" />
              </div>
              <nav class="sd-nav" aria-label="设置分类">
                <template v-for="g in groups" :key="g.label">
                  <p class="sd-group">{{ g.label }}</p>
                  <button v-for="c in g.items" :key="c.id" type="button" class="sd-nav-btn"
                    :class="{ active: current === c.id }" :aria-current="current === c.id ? 'page' : undefined"
                    @click="current = c.id">
                    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
                      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <template v-if="c.id === 'appearance'">
                        <circle cx="12" cy="12" r="9" />
                        <path d="M12 3v18" />
                        <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" />
                      </template>
                      <template v-else-if="c.id === 'library'">
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <circle cx="9" cy="10" r="1.6" />
                        <path d="M21 16l-5-5-8 8" />
                      </template>
                      <template v-else>
                        <circle cx="8" cy="15" r="4" />
                        <path d="M11 12l9-9" />
                        <path d="M16 7l3 3" />
                      </template>
                    </svg>
                    <span>{{ c.label }}</span>
                  </button>
                </template>
                <p v-if="!visibleCategories.length" class="sd-empty">没有匹配的设置</p>
              </nav>
            </aside>

            <section class="sd-main">
              <div class="sd-scroll">
                <h2 class="sd-title">{{ currentLabel }}</h2>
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
import { computed, onBeforeUnmount, onMounted, provide, ref, watch, type Component } from 'vue'
import { categories, type CategoryId, type SettingsCategory } from './registry'
import AppearancePane from './panes/AppearancePane.vue'
import LibraryPane from './panes/LibraryPane.vue'
import ApiPane from './panes/ApiPane.vue'
import './settings.css'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

const panes: Record<CategoryId, Component> = {
  appearance: AppearancePane,
  library: LibraryPane,
  api: ApiPane,
}

const current = ref<CategoryId>('appearance')
const query = ref('')

const visibleCategories = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return categories
  return categories.filter(
    (c) =>
      c.label.toLowerCase().includes(q) ||
      c.items.some((it) => it.title.toLowerCase().includes(q) || it.keywords.some((k) => k.toLowerCase().includes(q))),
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

const currentLabel = computed(() => categories.find((c) => c.id === current.value)?.label ?? '设置')

// 图库页里的扫描 / 重置模态框打开时，Esc 交给它们处理，不关闭下层的设置对话框
const childModalOpen = ref(false)
provide('settingsChildModalOpen', childModalOpen)

function close() {
  emit('update:show', false)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.show && !childModalOpen.value) close()
}

watch(
  () => props.show,
  (v) => {
    if (v) query.value = ''
  },
)

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.sd-overlay {
  position: fixed;
  inset: 0;
  /* 高于设置按钮（500），低于扫描 / 重置模态框（1000） */
  z-index: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
}

/* 版式参照 Claude Code 的设置页：顶部一条标题栏，下面左侧分类、右侧内容。
   「顶栏 + 侧栏」比右侧内容略深一档，对比度保持很小：
   - 日间：半透明毛玻璃（86%），透出后面米黄色的页面，这就是日间米黄色的来源，不要把透明度调高；
     顶栏和侧栏在上面叠一层淡淡的 --ui-bg-accented 色调，右侧内容不叠；
   - 夜间：不透明，顶栏侧栏是淡黑，右侧内容是中性深灰。
   顶栏和侧栏里的文字、线条、悬停色统一用 --sd-chrome-* 变量，日夜各定义一套 */
.sd-container {
  --sd-base: rgb(from var(--ui-bg) r g b / 0.86);
  --sd-chrome-tint: rgb(from var(--ui-bg-accented) r g b / 0.4);
  --sd-chrome-line: var(--ui-border);
  --sd-chrome-text: var(--ui-text-muted);
  --sd-chrome-strong: var(--ui-text-highlighted);
  --sd-chrome-hover: var(--ui-bg-accented);
  --sd-chrome-field: var(--ui-bg);
  --sd-content: transparent;

  display: flex;
  flex-direction: column;
  width: min(960px, 94vw);
  height: min(720px, 92vh);
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid var(--ui-border-accented);
  background: var(--sd-base);
  color: var(--ui-text);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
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

/* 夜间主题的 --ui-* 是偏蓝的深蓝灰，右侧内容区在这里换成中性灰，里面的控件才不带蓝调 */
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
  font-family: var(--font-kaiti);
  font-size: 17px;
  font-weight: 700;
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

.sd-layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

.sd-side {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 224px;
  flex-shrink: 0;
  padding: 16px 12px;
  overflow-y: auto;
  border-right: 1px solid var(--sd-chrome-line);
  background: var(--sd-chrome-tint);
  box-sizing: border-box;
}

.sd-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border: 1px solid var(--sd-chrome-line);
  border-radius: 8px;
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
  font-size: 14px;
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
  font-size: 12.5px;
  color: var(--sd-chrome-text);
  opacity: 0.75;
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
  font-family: var(--font-kaiti);
  font-size: 16px;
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
  font-size: 12.5px;
  color: var(--sd-chrome-text);
}

.sd-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--sd-content);
}

.sd-scroll {
  height: 100%;
  overflow-y: auto;
  padding: 22px 36px 32px;
  box-sizing: border-box;
}

.sd-title {
  margin: 0 0 4px;
  font-family: var(--font-kaiti);
  font-size: 22px;
  font-weight: 700;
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

/* 低动效：无动画、关闭毛玻璃（日间改用不透明底色；夜间本来就不透明） */
:global(html[data-motion='low'] .sd-fade-enter-active),
:global(html[data-motion='low'] .sd-fade-leave-active),
:global(html[data-motion='low'] .sd-fade-enter-active .sd-container),
:global(html[data-motion='low'] .sd-fade-leave-active .sd-container),
:global(html[data-motion='low'] .sd-nav-btn),
:global(html[data-motion='low'] .sd-close) {
  transition: none;
}

:global(html[data-motion='low']:not(.dark) .sd-container) {
  --sd-base: var(--ui-bg);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
</style>

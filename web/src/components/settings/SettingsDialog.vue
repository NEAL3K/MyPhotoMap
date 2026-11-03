<template>
  <Teleport to="body">
    <Transition name="sd-fade">
      <div v-if="show" class="settings-dialog sd-overlay" @click.self="close">
        <div class="sd-container" role="dialog" aria-modal="true" aria-label="设置">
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
              <button v-for="c in visibleCategories" :key="c.id" type="button" class="sd-nav-btn"
                :class="{ active: current === c.id }" :aria-current="current === c.id ? 'page' : undefined"
                @click="current = c.id">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8"
                  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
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
              <p v-if="!visibleCategories.length" class="sd-empty">没有匹配的设置</p>
            </nav>
          </aside>

          <section class="sd-main">
            <header class="sd-head">
              <h2 class="sd-title">{{ currentLabel }}</h2>
              <button type="button" class="sd-close" aria-label="关闭设置" title="关闭" @click="close">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                  stroke-linecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </header>
            <div class="sd-body">
              <component :is="panes[current]" v-if="visibleCategories.length" />
            </div>
          </section>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch, type Component } from 'vue'
import { categories, type CategoryId } from './registry'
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

.sd-container {
  display: flex;
  width: min(820px, 92vw);
  height: min(560px, 88vh);
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid var(--ui-border-accented);
  background: rgb(from var(--ui-bg) r g b / 0.86);
  color: var(--ui-text);
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
}

.sd-side {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 200px;
  flex-shrink: 0;
  padding: 16px 12px;
  border-right: 1px solid var(--ui-border);
  background: rgb(from var(--ui-bg-accented) r g b / 0.4);
  box-sizing: border-box;
}

.sd-search {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 8px;
  background: var(--ui-bg);
  color: var(--ui-text-muted);
}

.sd-search:focus-within {
  border-color: var(--ui-text-muted);
}

.sd-search input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ui-text-highlighted);
  font-size: 14px;
}

.sd-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sd-nav-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--font-kaiti);
  font-size: 16px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.sd-nav-btn:hover {
  color: var(--ui-text-highlighted);
}

.sd-nav-btn.active {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.sd-empty {
  margin: 8px 6px;
  font-size: 12.5px;
  color: var(--ui-text-muted);
}

.sd-main {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.sd-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px 8px 28px;
}

.sd-title {
  margin: 0;
  font-family: var(--font-kaiti);
  font-size: 22px;
  font-weight: 700;
  color: var(--ui-text-highlighted);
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
  color: var(--ui-text-muted);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.sd-close:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.sd-body {
  flex: 1;
  overflow-y: auto;
  padding: 0 28px 20px;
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
  .sd-container {
    flex-direction: column;
  }

  .sd-side {
    width: auto;
    padding: 12px;
    gap: 8px;
    border-right: 0;
    border-bottom: 1px solid var(--ui-border);
  }

  .sd-nav {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .sd-head {
    padding: 12px 12px 4px 16px;
  }

  .sd-body {
    padding: 0 16px 16px;
  }
}

/* 低动效：无动画、关闭毛玻璃 */
:global(html[data-motion='low'] .sd-fade-enter-active),
:global(html[data-motion='low'] .sd-fade-leave-active),
:global(html[data-motion='low'] .sd-fade-enter-active .sd-container),
:global(html[data-motion='low'] .sd-fade-leave-active .sd-container),
:global(html[data-motion='low'] .sd-nav-btn),
:global(html[data-motion='low'] .sd-close) {
  transition: none;
}

:global(html[data-motion='low'] .sd-container) {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  background: var(--ui-bg);
}
</style>

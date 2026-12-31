<template>
  <nav class="side-nav" :aria-label="ui('主导航')">
    <template v-for="it in items" :key="it.to">
      <hr v-if="it.line" />
      <RouterLink :to="it.to" class="item" :class="{ two: it.label === '重复与相似' && !isEnglish }" :aria-current="isCurrent(it.to) ? 'page' : undefined">
        <svg :viewBox="it.box ?? '0 0 24 24'" aria-hidden="true"><path :d="it.icon" /></svg>
        <span>{{ nameOf(it.label) }}</span>
      </RouterLink>
    </template>
  </nav>
</template>

<script setup lang="ts">
/** 所有页面共用的左侧导航，由 App.vue 放在路由视图外面。宽度是 styles.css 的 --nav-w，各页自己按它让出左边。最下面的进度和「设置」在 SettingsCenter.vue */
import { isEnglish, ui } from '../../composables/uiText'
import { RouterLink, useRoute } from 'vue-router'

type Label = '画廊' | '相册' | '足迹' | '年度画册' | '人物' | '选片夹' | '重复与相似' | '地点' | '图库'
const items: { to: string; label: Label; icon: string; box?: string; line?: boolean }[] = [
  { to: '/gallery', label: '画廊', icon: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM9.6 9a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0zM4 17l5-4 3 3 4-5 5 5' },
  { to: '/albums', label: '相册', icon: 'M5.5 7h13A2.5 2.5 0 0 1 21 9.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-9A2.5 2.5 0 0 1 5.5 7zM6 3.5h12M8 12h8' },
  { to: '/map', label: '足迹', icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM16 12a4 9 0 1 1-8 0 4 9 0 0 1 8 0zM3 12h18' },
  // 书的外形按 20 × 20 画
  { to: '/yearbook', label: '年度画册', box: '0 -2 20 20', icon: 'M10 3.2C8.2 1.9 5.4 1.4 1.8 1.6v11.2c3.6-.2 6.4.3 8.2 1.6 1.8-1.3 4.6-1.8 8.2-1.6V1.6C14.6 1.4 11.8 1.9 10 3.2zm0 0v11.2' },
  { to: '/people', label: '人物', line: true, icon: 'M13.1 8a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 0 1 7.2 0zM3 20c.4-3.9 3-6 6.5-6s6.1 2.1 6.5 6M16 4.8a3.4 3.4 0 0 1 0 6.4M18 14.4c1.9.8 3 2.6 3.2 5.1' },
  { to: '/picks', label: '选片夹', icon: 'M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2.2 2.4h7.2A2.5 2.5 0 0 1 21 9.9v7.6a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5zM8.8 13.7l2.2 2.2 4.2-4.3' },
  { to: '/compare', label: '重复与相似', icon: 'M5.5 3h8A2.5 2.5 0 0 1 16 5.5v8a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 3 13.5v-8A2.5 2.5 0 0 1 5.5 3zM19.5 8.2a2.5 2.5 0 0 1 1.5 2.3v8a2.5 2.5 0 0 1-2.5 2.5h-8a2.5 2.5 0 0 1-2.3-1.5M3.5 13.5l3.5-3.5 3 3 2-2 4 4' },
  { to: '/places', label: '地点', icon: 'M12 21.5s7-6.3 7-11.7a7 7 0 1 0-14 0c0 5.4 7 11.7 7 11.7zM14.5 9.8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z' },
  { to: '/library', label: '图库', icon: 'M5 4h14a2 2 0 0 1 2 2v2.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM5 13.5h14a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2.5a2 2 0 0 1 2-2zM7 7.2h.01M7 16.7h.01M11 7.2h6M11 16.7h6' },
]

// 导航只有 84px 宽：放不下的英文用短的，「重复与相似」在两个词之间换行
const SHORT: Partial<Record<Label, string>> = { '选片夹': 'Picks', '重复与相似': 'Duplicates' }
const nameOf = (label: Label) => isEnglish.value ? SHORT[label] ?? ui(label) : label === '重复与相似' ? '重复\n与相似' : label

const route = useRoute()
// 垃圾桶、相册内页、某一个人算在所属的那一项里
const isCurrent = (to: string) => route.path === to || route.path.startsWith(to + '/')
</script>

<style scoped src="./navItem.css"></style>
<style scoped>
.side-nav {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 20;
  width: var(--nav-w);
  display: flex;
  flex-direction: column;
  gap: 6px;
  /* 下面留给进度和「设置」 */
  padding: 12px 8px 150px;
  overflow: hidden auto;
  scrollbar-width: none;
  border-right: 1px solid color-mix(in srgb, var(--gray-text) 8%, transparent);
  background: color-mix(in srgb, var(--gray-bg) 97%, var(--gray-text));
  transition: background-color 0.4s ease;
}

.item.two {
  min-height: 78px;
  line-height: 1.2;
  text-align: center;
}

.item.two span {
  max-width: none;
  white-space: pre-line;
}

hr {
  flex: none;
  width: 34px;
  margin: 2px auto;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--gray-text) 15%, transparent);
}

/* 相册的抽屉、弹窗打开时，导航和页面一起变暗、不能点 */
:global(html:has(.sg-backdrop, .pm-backdrop) .side-nav)::after {
  content: '';
  position: fixed;
  inset: 0 auto 0 0;
  width: var(--nav-w);
  background: rgb(20 16 10 / 26%);
}

:global(html.dark:has(.sg-backdrop, .pm-backdrop) .side-nav)::after {
  background: rgb(0 0 0 / 45%);
}

/* 与 styles.css 里 --nav-w 收窄的宽度一致 */
@media (max-width: 800px) {
  .side-nav {
    gap: 4px;
    padding: 8px 3px 130px;
  }

  hr {
    width: 24px;
  }
}

@media (max-height: 760px) {
  .side-nav {
    gap: 2px;
  }

  .item.two {
    min-height: 66px;
  }
}

html[data-motion='low'] .side-nav {
  transition: none;
}
</style>

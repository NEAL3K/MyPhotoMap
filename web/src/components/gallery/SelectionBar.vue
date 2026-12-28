<template>
  <Transition name="sel-bar" @after-leave="releaseBar">
    <div v-if="selectMode" ref="bar" class="sel-bar" role="toolbar" :aria-label="ui('批量操作')">
      <!-- 张数与全选按钮的文字叠放一份隐藏的最长写法占位，数字或文字变化时操作条不左右移动 -->
      <span class="sel-count sel-fixed">
        <span class="sel-ghost" aria-hidden="true">{{ ui('已选 {0} 张', total) }}</span>
        <span>{{ ui('已选 {0} 张', count) }}</span>
      </span>
      <button class="pill" :disabled="!total" @click="emit('all')">
        <span class="sel-fixed">
          <span class="sel-ghost" aria-hidden="true">{{ ui('取消全选') }}</span>
          <span>{{ allSelected ? ui('取消全选') : ui('全选') }}</span>
        </span>
      </button>
      <slot />
      <button class="pill" @click="emit('exit')">{{ ui('取消') }}</button>
    </div>
  </Transition>
</template>
<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { selectionBar } from './selectionBarLayout'

defineProps<{ selectMode: boolean; total: number; count: number; allSelected: boolean }>()
const emit = defineEmits<{ all: []; exit: [] }>()

const bar = ref<HTMLElement>()
// v-if 关闭时模板引用先清空，等实际退场再让齿轮回到原位。
watch(bar, el => {
  if (el) selectionBar.value = el
})
function releaseBar(el: Element) {
  if (selectionBar.value === el) selectionBar.value = undefined
}
onBeforeUnmount(() => { selectionBar.value = undefined })
</script>
<style scoped src="./selectionWidth.css"></style>
<style scoped>
/* 选择模式底部的批量操作条：固定在视口底部居中，高于照片流与时间轴，低于查看器 */
.sel-bar {
  position: fixed;
  /* 居中于“去掉滚动条的视口”：查看器锁定滚动期间滚动条消失，向左补回一半宽度（见 useScrollLock） */
  left: calc(50% - var(--scroll-lock-w, 0px) / 2);
  bottom: calc(24px + env(safe-area-inset-bottom, 0px));
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 10px;
  /* left: 50% 定位下，收缩宽度默认只能用到视口右半边：按内容取宽，放不下时才换行 */
  width: max-content;
  flex-wrap: wrap;
  justify-content: center;
  --sel-safe-x: max(env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px));
  max-width: calc(100vw - 32px - 2 * var(--sel-safe-x));
  padding: 8px 14px;
  border: 1px solid var(--g-float-border);
  /* 单行时是胶囊形，窄窗口换行后不会变成椭圆 */
  border-radius: 28px;
  background: var(--g-float-bg);
  backdrop-filter: blur(16px) saturate(1.2);
  box-shadow: var(--g-shadow-hover);
  transform: translateX(-50%);
}

/* 操作条里的按钮跟随浮层配色，不用页面上带蓝调的底色 */
.sel-bar :deep(.pill:not(.danger)) {
  border-color: var(--g-float-border);
  background: var(--g-float-hover);
  white-space: nowrap;
}

.sel-count {
  padding-right: 4px;
  font-family: var(--font-kaiti);
  font-size: 16px;
  color: var(--g-text);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 选择器相对触发按钮定位，所以按钮与选择器共用一个相对定位的容器 */
:deep(.sel-anchor) {
  position: relative;
}

.sel-bar-enter-active,
.sel-bar-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.sel-bar-enter-from,
.sel-bar-leave-to {
  opacity: 0;
  transform: translate(-50%, 12px);
}

</style>
<style scoped src="./galleryPills.css"></style>

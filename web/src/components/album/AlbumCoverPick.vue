<template>
  <!-- 封面：相册墙上的样子和当前状态；在预览网格里点一张照片设定 -->
  <section ref="sectionEl" class="cv" :aria-label="ui('封面')" tabindex="-1">
    <h3>{{ ui('封面') }}</h3>
    <div class="cv-row">
      <AlbumStack class="cv-stack stack-host" :urls="urls" :empty="!urls.length" />
      <div class="cv-text" aria-live="polite">
        <span>{{ state }}</span>
        <span class="cv-hint">{{ hint }}</span>
        <button v-if="repick" type="button" class="cv-reset" :disabled="disabled" @click="reset">{{ canReset ? ui('改回自动挑选') : ui('重新挑选封面') }}</button>
        <button v-else type="button" class="cv-reset" :class="{ 'is-hidden': !canReset }" :tabindex="canReset ? 0 : -1" @click="reset">{{ coverResetLabel() }}</button>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ui, coverResetLabel } from '../../composables/uiText'
/** AlbumFields 里的封面一节：宽版放在表单栏，紧凑版放在顶部的预览里 */
import { ref } from 'vue'
import AlbumStack from './AlbumStack.vue'

defineProps<{
  /** 叠放的几张缩略图，第一张是封面 */
  urls: (string | null)[]
  state: string
  hint: string
  canReset: boolean
  repick?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ (e: 'reset'): void }>()

// 恢复自动后按钮随即隐藏，焦点先挪到这一节上，免得掉回页面、键盘用户从头再走
const sectionEl = ref<HTMLElement | null>(null)
function reset() {
  sectionEl.value?.focus({ preventScroll: true })
  emit('reset')
}
</script>

<style scoped>
.cv {
  display: grid;
  gap: 6px;
  outline: none;
  /* AlbumStack 的相纸颜色和投影由使用它的页面给（相册墙同值） */
  --card-paper: #fbf9f5;
  --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.06), 0 8px 24px rgba(0, 0, 0, 0.08);
}

html.dark .cv {
  --card-paper: #181816;
  --card-shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 8px 24px rgba(0, 0, 0, 0.5);
}

h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--p-muted);
}

.cv-row {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 112px;
}

.cv-stack {
  flex: none;
  width: 128px;
  margin: 6px 10px; /* 展开时两张相纸向两侧探出，不超出这圈留白和右边的间距 */
  --stack-scale: 0.5; /* 约为相册墙相纸宽度的一半 */
}

.cv-text {
  display: grid;
  justify-items: start;
  gap: 2px;
  min-width: 0;
  font-size: 15px;
  color: var(--p-text);
}

/* 说明预留两行，有没有原因提示都不挤动下面的内容 */
.cv-hint {
  min-height: 39px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--p-muted);
}

.cv-reset {
  min-height: 32px;
  padding: 0 6px 0 0;
  font-size: 13px;
  color: var(--sg-accent);
  background: none;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.cv-reset.is-hidden {
  visibility: hidden;
}

.cv-reset:hover {
  text-decoration: underline;
}

.cv-reset:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}
</style>

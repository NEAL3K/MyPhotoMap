<template>
  <!-- 取消任务前的确认：全局只挂一份（在设置中心里），齿轮菜单和图库管理都用它 -->
  <Teleport to="body">
    <div class="settings-dialog tcc-host" :class="{ on: !!task }">
      <LibraryConfirm :show="!!task" :title="copy.title" :confirm-text="copy.confirm" :busy="busy" :error="error"
        @confirm="confirm" @cancel="close">
        <p>{{ copy.body }}</p>
      </LibraryConfirm>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import LibraryConfirm from '../library/LibraryConfirm.vue'
import { cancelAsk, cancelCopy, cancelTask } from '../../composables/tasks'
import '../settings/settings.css'

const busy = ref(false)
const error = ref('')

// 关闭时文案保持，淡出期间不跳变
const last = ref(cancelAsk.value)
watch(cancelAsk, (t) => {
  if (t) last.value = t
  error.value = ''
})
const task = computed(() => cancelAsk.value)
const copy = computed(() => (last.value ? cancelCopy(last.value) : { title: '', body: '', confirm: '' }))

function close() {
  if (!busy.value) cancelAsk.value = null
}

async function confirm() {
  const t = cancelAsk.value
  if (!t) return
  busy.value = true
  error.value = ''
  try {
    await cancelTask(t.id)
    cancelAsk.value = null
  } catch (e: any) {
    error.value = e?.message || '取消失败'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
/* 高于图库对话框（900）和扫描对话框（1000） */
.tcc-host {
  --sd-base: #f1eee6;
  --sd-chrome-line: #e2ddd1;
  --sd-chrome-strong: var(--ui-text-highlighted);
  --sd-content: #faf8f3;

  position: fixed;
  inset: 0;
  z-index: 1100;
  pointer-events: none;
}

.tcc-host.on {
  pointer-events: auto;
}

:global(html.dark .tcc-host) {
  --sd-base: #18181a;
  --sd-chrome-line: rgba(255, 255, 255, 0.08);
  --sd-chrome-strong: #f4f4f5;
  --sd-content: #1f1f22;
}
</style>

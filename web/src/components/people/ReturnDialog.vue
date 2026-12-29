<template>
  <ConfirmDialog :title="ui('回到此操作之后？')" :confirm-label="undoText(preview.ops)" :busy="busy" :error="error" @confirm="emit('confirm')" @cancel="emit('close')">
    <div class="return">
      <p>{{ total }}</p>
      <ol class="ops">
        <li v-for="op in preview.ops" :key="op.id">
          <span class="what">{{ whatText(op) }}</span>
          <HistoryWho :op="op" />
        </li>
      </ol>
      <div class="kept">
        <span class="what">{{ whatText(preview.keep) }}</span>
        <HistoryWho :op="preview.keep" />
        <span class="tag">{{ ui('保留') }}</span>
      </div>
    </div>
  </ConfirmDialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import type { ReturnPreview } from '../../utils/peopleApi'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import HistoryWho from './HistoryWho.vue'
import { undoText, whatText } from './historyText'

/** 回到某一步之后：列出会一起撤销的每一步，最近的在上，最下面是留着的这一步 */
const props = defineProps<{ preview: ReturnPreview; busy?: boolean; error?: string }>()
const emit = defineEmits<{ (e: 'confirm'): void; (e: 'close'): void }>()

// 旧记录里推不出人数、张数的不写
const total = computed(() => {
  const { ops, people, photos } = props.preview
  return [ui('共 {0} 步', ops.length), people !== null && ui('{0} 位人物', people), photos !== null && ui('{0} 张照片', photos)].filter(Boolean).join(' · ')
})
</script>

<style scoped>
.return {
  --avatar: 30px;
  font-family: var(--font-kaiti);
  color: var(--p-text);
}

.ops {
  max-height: min(300px, 38vh);
  margin: 10px 0 0;
  padding: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  list-style: none;
}

.ops li,
.kept {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  min-height: 42px;
}

.kept {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--p-line);
}

.tag {
  margin-left: auto;
  color: var(--p-muted);
}
</style>

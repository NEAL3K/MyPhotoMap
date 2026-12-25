<template>
  <p v-if="error" class="pe-hint pe-err" role="alert">{{ error }}</p>
  <!-- 不能保存时仍要能聚焦、悬停，才读得到原因，所以用 aria-disabled -->
  <button v-tooltip="blocked" type="button" class="act-btn primary pe-save" :disabled="saving" :aria-disabled="blocked ? 'true' : undefined"
    :aria-description="blocked || undefined" @click="!blocked && emit('save')">保存</button>
</template>

<script setup lang="ts">
defineProps<{ blocked: string; saving: boolean; error: string }>()
const emit = defineEmits<{ (e: 'save'): void }>()
</script>

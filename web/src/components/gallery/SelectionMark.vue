<template>
  <span class="select-mark" :class="{ on: selected || partial, plain }" aria-hidden="true">
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor"
        stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path :d="partial ? 'M4 8h8' : 'M3 8.5l3.2 3.2L13 5'" /></svg>
  </span>
</template>
<script setup lang="ts">
defineProps<{
    selected: boolean
    /** 一组连拍 / 包围里只选了其中几张 */
    partial?: boolean
    /** 写在日期旁边，不压在照片上 */
    plain?: boolean
}>()
</script>
<style scoped>
.select-mark {
    position: absolute;
    top: 8px;
    left: 8px;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    box-sizing: border-box;
    border: 2px solid rgba(255, 255, 255, 0.92);
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.28);
    color: transparent;
    pointer-events: none;
    transition: background-color 0.15s, border-color 0.15s, color 0.15s;
}

.select-mark.plain {
    position: static;
}

/* 浅色页面上看不见白边，换成深色的空心圈 */
html:not(.dark) .select-mark.plain:not(.on) {
    border-color: var(--g-text-muted);
    background: none;
}

.select-mark.on {
    border-color: var(--g-accent, #a8812a);
    background: var(--g-accent, #a8812a);
    color: #fff;
}

html.dark .select-mark.on {
    color: #05070f;
}

</style>

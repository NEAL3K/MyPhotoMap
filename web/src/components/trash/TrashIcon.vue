<template>
  <svg overflow="visible" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path style="transform-origin: 4px 7px" d="M4 7h16M9 7V4.5h6V7" />
    <path d="M6 7l1 13h10l1-13" :fill="filled ? 'currentColor' : 'none'" />
    <path d="M10 11v5M14 11v5" :stroke="filled ? 'var(--tool-inverse)' : 'currentColor'" />
  </svg>
</template>

<script setup lang="ts">
defineProps<{ filled?: boolean }>()
</script>

<template>
  <div class="mini-nokey">
    <svg
      class="mini-nokey-icon"
      width="28"
      height="28"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z" />
      <path d="M9 4v14M15 6v14" />
    </svg>
    <p class="mini-nokey-text">{{ ui('没有 Mapbox 密钥，地图不显示') }}</p>
    <button type="button" class="mini-nokey-link" @click="openSettings('api', 'mapbox')">{{ ui('去设置') }}</button>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { openSettings } from '../../composables/settingsControl'
</script>

<style scoped>
.mini-nokey {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 12px;
  text-align: center;
  font-size: 13px;
  line-height: 1.4;
  color: inherit;
}

.mini-nokey-icon {
  opacity: 0.55;
  flex-shrink: 0;
}

.mini-nokey-text {
  margin: 0;
}

.mini-nokey-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  min-height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ui-link);
  font-size: 13px;
  cursor: pointer;
  transition: opacity 0.2s ease;
}

.mini-nokey-link:hover {
  opacity: 0.82;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.mini-nokey-link:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 1px;
}

html[data-motion='low'] .mini-nokey-link {
  transition: none;
}
</style>

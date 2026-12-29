<template>
  <span v-if="names" class="who">
    <PersonAvatar :cover="to!.cover" :name="names[1] ?? names[0]" />
    <span v-if="names[0]" class="name old">{{ names[0] }}</span>
    <svg v-if="names[0] && names[1]" class="arrow" viewBox="0 0 24 24" role="img" :aria-label="ui('改名')"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
    <span v-if="names[1]" class="name">{{ names[1] }}</span>
  </span>
  <span v-else-if="from.length || to" class="who">
    <span v-for="p in from.slice(0, SHOWN)" :key="p.id" class="person">
      <PersonAvatar :cover="p.cover" :name="p.name" />
      <span :class="p.name ? 'name' : 'sr-only'">{{ p.name ?? ui('未命名') }}</span>
    </span>
    <span v-if="from.length > SHOWN" class="more">+{{ from.length - SHOWN }}</span>
    <svg v-if="from.length && to" class="arrow" viewBox="0 0 24 24" role="img" :aria-label="ui('移到')"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
    <span v-if="to" class="person">
      <PersonAvatar :cover="to.cover" :name="to.name" />
      <span :class="to.name ? 'name' : 'sr-only'">{{ to.name ?? ui('未命名') }}</span>
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ui } from '../../composables/uiText'
import type { HistoryOp } from '../../utils/peopleApi'
import PersonAvatar from './PersonAvatar.vue'

/** 一次操作涉及谁：当时的头像和名字，从谁到谁 */
const props = defineProps<{ op: HistoryOp }>()
const SHOWN = 6
const names = computed(() => (props.op.detail?.to && props.op.detail.names) || null)
const from = computed(() => props.op.detail?.from ?? [])
const to = computed(() => props.op.detail?.to ?? null)
</script>

<style scoped>
.who {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
}

.person {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.name {
  min-width: 0;
  color: var(--p-text);
  overflow-wrap: anywhere;
}

.name.old,
.more {
  color: var(--p-muted);
}

.arrow {
  flex: none;
  width: 20px;
  height: 20px;
  fill: none;
  stroke: var(--p-muted);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
</style>

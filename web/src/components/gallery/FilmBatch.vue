<template>
  <template v-for="frame in frames" :key="frame.index">
    <slot :item="frame.current ?? frame.cover" :index="frame.index" :active="!!frame.current"
      :count="frame.members?.length" :trashed="frameInTrash(frame, marks)" />
  </template>
</template>

<script setup lang="ts" generic="T extends { id: string }">
import { frameInTrash, type FilmFrame } from './useFilmFrames'

defineProps<{ frames: FilmFrame<T>[]; marks: ReadonlySet<string> }>()
</script>

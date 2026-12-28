<template>
  <section>
    <ul v-if="people.length" class="known">
      <li v-for="p in people" :key="p.id">
        <RouterLink :to="`/gallery/people/${p.id}`" class="card">
          <PersonAvatar :cover="p.cover" :name="p.name" />
          <span class="name">{{ p.name }}</span>
          <span class="muted">{{ ui('{0} 张', p.photoCount) }}</span>
        </RouterLink>
      </li>
    </ul>
    <p v-else class="empty">{{ ui('没有已确认的人物') }}</p>
  </section>
</template>

<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { ui } from '../../composables/uiText'
import type { PersonSummary } from '../../utils/peopleApi'
import PersonAvatar from './PersonAvatar.vue'

defineProps<{ people: PersonSummary[] }>()
</script>

<style scoped src="./people.css"></style>
<style scoped>
.known {
  --avatar: 128px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
  gap: 28px 12px;
  margin: 0;
  padding: 8px 0;
  list-style: none;
}

.card {
  display: grid;
  justify-items: center;
  gap: 2px;
  padding: 12px 6px;
  border-radius: 14px;
  color: inherit;
  text-align: center;
  text-decoration: none;
}

.card:hover {
  background: var(--g-surface);
}

.card:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 2px;
}

.name {
  max-width: 100%;
  margin-top: 10px;
  overflow: hidden;
  font-size: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 740px) {
  .known {
    --avatar: 92px;
    grid-template-columns: repeat(auto-fill, minmax(108px, 1fr));
  }
}
</style>

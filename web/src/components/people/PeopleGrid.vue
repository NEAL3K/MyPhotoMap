<template>
  <section class="pane">
    <div ref="scrollRef" class="pane-scroll">
      <ul v-if="shown.length" class="people" :class="{ selecting: selected.size }">
        <li v-for="p in shown" :key="p.id" class="person" :class="{ selected: selected.has(String(p.id)) }">
          <button type="button" class="card" :data-person="p.id" :aria-label="label(p)" :aria-pressed="selected.size ? selected.has(String(p.id)) : undefined"
            @click="selected.size ? toggle(p, $event.shiftKey) : emit('person', p.id)">
            <PersonAvatar :cover="p.cover" :name="p.name" />
            <span v-if="p.name" class="name" v-tooltip.overflow="p.name">{{ p.name }}</span>
            <span class="n">{{ ui('{0} 张', p.photoCount) }}</span>
          </button>
          <button type="button" class="mark" :aria-label="ui('选择 {0}', label(p))" :aria-pressed="selected.has(String(p.id))" @click="toggle(p, $event.shiftKey)">
            <SelectionMark :selected="selected.has(String(p.id))" />
          </button>
        </li>
      </ul>
      <p v-else class="empty">{{ query ? ui('没有找到「{0}」', query) : empty }}</p>
    </div>

    <div v-if="picked.length" class="pane-bar">
      <span class="muted">{{ ui('已选 {0} 位', picked.length) }}</span>
      <button type="button" class="act-btn quiet" @click="clear">{{ ui('取消选择') }}</button>
      <button type="button" class="act-btn" :disabled="busy" @click="hide">{{ hidden ? ui('取消隐藏') : ui('隐藏') }}</button>
      <button v-if="picked.length > 1" type="button" class="act-btn primary" :disabled="busy" @click="emit('merge', picked)">{{ ui('合并') }}</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { usePeopleActions, type Notify } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { selectCard } from '../../utils/gallerySelection'
import { hidePeople, type PersonSummary } from '../../utils/peopleApi'
import SelectionMark from '../gallery/SelectionMark.vue'
import PersonAvatar from './PersonAvatar.vue'

/** 人物总览：代表脸和张数，点开看一个人，勾选几位一起合并或隐藏 */
const props = defineProps<{ people: PersonSummary[]; query: string; hidden?: boolean; empty: string; notify: Notify }>()
const emit = defineEmits<{ (e: 'person', id: number): void; (e: 'merge', ids: number[]): void }>()
const { busy, run } = usePeopleActions(props.notify)

const shown = computed(() => {
  const q = props.query.trim().toLowerCase()
  return q ? props.people.filter((p) => p.name?.toLowerCase().includes(q)) : props.people
})
const label = (p: PersonSummary) => `${p.name ?? ui('未命名')} ${ui('{0} 张', p.photoCount)}`

const selected = ref(new Set<string>())
const picked = computed(() => props.people.filter((p) => selected.value.has(String(p.id))).map((p) => p.id))
let anchor: string | null = null
function toggle(p: PersonSummary, shift: boolean) {
  selected.value = selectCard(selected.value, shown.value.map((x) => String(x.id)), String(p.id), anchor, shift)
  anchor = String(p.id)
}
function clear(): boolean {
  const any = picked.value.length > 0
  selected.value = new Set()
  return any
}
// 合并、隐藏以后不在这里的，不再算选中
watch(() => props.people, (now) => {
  const ids = new Set(now.map((p) => String(p.id)))
  if ([...selected.value].some((id) => !ids.has(id))) selected.value = new Set([...selected.value].filter((id) => ids.has(id)))
})

async function hide() {
  const n = picked.value.length
  if (await run(() => hidePeople(picked.value, !props.hidden), props.hidden ? ui('已取消隐藏 {0} 位人物', n) : ui('已隐藏 {0} 位人物', n))) clear()
}

const scrollRef = ref<HTMLElement | null>(null)
watch(() => props.query, () => { if (scrollRef.value) scrollRef.value.scrollTop = 0 })
defineExpose({
  clear,
  /** 从一个人返回时，焦点回到这个人 */
  focus: (id: number) => scrollRef.value?.querySelector<HTMLElement>(`[data-person="${id}"]`)?.focus({ preventScroll: true }),
})
</script>

<style scoped src="./people-pane.css"></style>
<style scoped>
.pane-scroll {
  padding-top: 24px;
}

.people {
  --avatar: var(--people-avatar, 112px);
  --g-accent: var(--sg-accent);
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--people-cell, 136px), 1fr));
  gap: var(--people-gap, 14px 8px);
  margin: 0;
  padding: 0;
  list-style: none;
}

.person {
  position: relative;
  content-visibility: auto;
  contain-intrinsic-size: auto 170px;
}

.card {
  display: flex;
  flex-direction: column;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  padding: 10px 6px;
  border: 0;
  border-radius: 12px;
  background: none;
  color: var(--ui-text);
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.card:hover,
.person.selected .card {
  background: var(--ui-bg-accented);
}

.person.selected :deep(.avatar) {
  box-shadow: 0 0 0 3px var(--sg-accent);
}

.name {
  max-width: 100%;
  margin-top: 9px;
  overflow: hidden;
  color: var(--ui-text-highlighted);
  font-size: var(--sd-fs-name);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.n {
  margin-top: 3px;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
}

.card > .avatar + .n {
  margin-top: 9px;
}

.mark {
  position: absolute;
  top: 4px;
  left: calc(50% - var(--people-avatar, 112px) / 2 - 8px);
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  opacity: 0;
  cursor: pointer;
}

/* 圆点压在头像边上，用实底才看得清 */
.mark :deep(.select-mark:not(.on)) {
  border-color: var(--ui-text-muted);
  background: var(--ui-bg);
}

.person:hover .mark,
.mark:focus-visible,
.selecting .mark {
  opacity: 1;
}

/* 触屏没有悬停，勾选框一直显示 */
@media (hover: none) {
  .mark {
    opacity: 1;
  }
}

.card:focus-visible,
.mark:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: -2px;
}

@media (max-width: 760px) {
  .pane-scroll {
    padding-top: 12px;
  }
  .people {
    --avatar: 84px;
    grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
    gap: 8px 4px;
  }
  .mark {
    left: calc(50% - 50px);
  }
}

html[data-motion='low'] .card {
  transition: none;
}
</style>

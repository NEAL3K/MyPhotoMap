<template>
  <div class="photo-people">
    <h2>{{ ui('人物') }}</h2>
    <p v-if="p.error.value && !data" class="muted" role="alert">{{ p.error.value }}</p>
    <template v-else-if="data">
      <ul class="rows">
        <li v-for="f in data.faces" :key="f.ref" class="row" :class="{ active: f.ref === p.active.value }">
          <button type="button" class="who" :aria-expanded="f.ref === p.active.value" @click="p.active.value = f.ref === p.active.value ? null : f.ref">
            <PersonAvatar :cover="f.ref" :name="f.name" />
            <span :class="{ muted: f.state !== 'confirmed' }">{{ faceLabel(f) }}</span>
          </button>
          <div v-if="f.ref === p.active.value" class="acts">
            <template v-if="f.state === 'suggested'">
              <button type="button" class="act primary" :disabled="busy" @click="p.confirm(f)">{{ ui('是「{0}」', f.name!) }}</button>
              <button type="button" class="act" :disabled="busy" @click="p.reject(f)">{{ ui('不是「{0}」', f.name!) }}</button>
              <button type="button" class="act" :disabled="busy" @click="p.openPick(f)">{{ ui('改为…') }}</button>
            </template>
            <template v-else-if="f.state === 'confirmed'">
              <button type="button" class="act" :disabled="busy" @click="p.openPick(f)">{{ ui('改为…') }}</button>
              <button type="button" class="act" :disabled="busy" @click="p.reject(f)">{{ ui('不是「{0}」', f.name!) }}</button>
              <RouterLink :to="`/gallery/people/${f.personId}`" class="act" @click="emit('leave')">{{ ui('查看照片') }}</RouterLink>
            </template>
            <template v-else>
              <button type="button" class="act primary" :disabled="busy" @click="p.openPick(f)">{{ ui('确认人物') }}</button>
              <button v-if="f.state === 'grouped'" type="button" class="act" :disabled="busy" @click="p.split(f)">{{ ui('另分一组') }}</button>
            </template>
            <p v-for="n in f.not" :key="n.id" class="not">
              <span>{{ ui('已排除「{0}」', n.name) }}</span>
              <button type="button" class="act" :disabled="busy" @click="p.allow(f, n.id)">{{ ui('取消排除') }}</button>
            </p>
          </div>
        </li>
        <!-- 只知道照片里有这个人，画面上没有对应的脸 -->
        <li v-for="m in data.loose" :key="m.ref" class="row">
          <div class="who still">
            <PersonAvatar :cover="null" :name="m.name" />
            <span>{{ m.name }}</span>
            <button v-if="!m.lost" type="button" class="act end" :disabled="busy" @click="p.settle(m, false)">{{ ui('去掉') }}</button>
          </div>
          <div v-if="m.lost" class="acts">
            <p class="not">{{ ui('照片有变化，还有「{0}」吗？', m.name) }}</p>
            <button type="button" class="act primary" :disabled="busy" @click="p.settle(m, true)">{{ ui('有') }}</button>
            <button type="button" class="act" :disabled="busy" @click="p.settle(m, false)">{{ ui('没有') }}</button>
          </div>
        </li>
      </ul>
      <p v-if="!data.faces.length && !data.loose.length" class="muted">{{ data.analysed ? ui('没有找到人脸') : ui('还没识别这张照片') }}</p>
      <button type="button" class="act add" :disabled="busy" @click="p.openPick(null)">{{ ui('添加人物') }}</button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ui } from '../../composables/uiText'
import PersonAvatar from './PersonAvatar.vue'
import { faceLabel, type ViewerPeople } from './useViewerPeople'

/** 大图右侧卡片的「人物」：从左到右列出每张脸，点开一张来确认或更正 */
const props = defineProps<{ people: ViewerPeople }>()
const emit = defineEmits<{ (e: 'leave'): void }>()
const p = props.people
const data = computed(() => p.data.value)
const busy = computed(() => p.busy.value)
</script>

<style scoped>
.photo-people {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 20px 14px 18px;
  scrollbar-width: thin;
  scrollbar-gutter: stable;
  scrollbar-color: var(--c-scroll) transparent;
  font-family: var(--font-kaiti);
}

h2 {
  margin: 0 8px 12px;
  color: var(--c-title);
  font-size: 19px;
  font-weight: 600;
}

.muted {
  color: var(--v-text-muted);
}

p.muted {
  margin: 0 8px 14px;
  font-size: 15px;
}

.rows {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  border-radius: 12px;
}

.row.active {
  background: var(--c-link-bg);
}

.who {
  --avatar: 42px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 7px 8px;
  border: none;
  border-radius: 12px;
  background: none;
  color: var(--c-value);
  font-family: inherit;
  font-size: 17px;
  text-align: left;
}

button.who {
  cursor: pointer;
}

.row:not(.active) button.who:hover {
  background: var(--c-link-bg);
}

.acts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 4px 8px 12px;
}

.act {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  min-height: 34px;
  padding: 0 13px;
  border: 1px solid var(--v-border);
  border-radius: 999px;
  background: none;
  color: var(--c-value);
  font-family: inherit;
  font-size: 15px;
  text-decoration: none;
  cursor: pointer;
}

.act:hover:not(:disabled) {
  border-color: currentColor;
}

.act.primary {
  border-color: var(--sg-accent);
  background: var(--sg-accent);
  color: #fffaf0;
}

html.dark .act.primary {
  color: #1a1610;
}

.act:disabled {
  opacity: 0.5;
  cursor: default;
}

.act.end {
  margin-left: auto;
}

.act.add {
  margin: 10px 8px 0;
}

.not {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  margin: 0;
  color: var(--v-text-muted);
  font-size: 15px;
}

.who:focus-visible,
.act:focus-visible {
  outline: 2px solid var(--v-text);
  outline-offset: 1px;
}
</style>

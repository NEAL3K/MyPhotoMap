<template>
  <section class="card" role="region" :aria-label="ui('重复与相似 详情')">
    <header>
      <h5>{{ ui('重复与相似') }}</h5><HelpTip :text="DUP_TIP" />
      <button type="button" class="close" :aria-label="ui('收起详情卡片')" @click="emit('close')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </header>

    <div class="line">
      <span class="name">{{ ui('扫描后更新') }}<HelpTip :text="AUTO_TIP" /></span>
      <em v-if="all">{{ on === views.length ? ui('全部 {0} 个图库', on) : on ? ui('{0} / {1} 个图库', on, views.length) : '' }}</em>
      <template v-if="one">
        <button v-if="one.task" type="button" class="act-btn" @click="askCancel(one.task)">{{ ui('停止') }}</button>
        <button v-else-if="one.actionable" type="button" class="act-btn" @click="updateDup(libs)">{{ ui('更新') }}</button>
      </template>
      <AiSwitch :on="on === views.length" :some="on > 0" :label="ui('扫描后更新重复与相似')" @change="emit('auto', libs, $event)" />
    </div>

    <!-- 一个图库：两项各写进度 -->
    <div v-if="one" class="items">
      <div v-for="x in one.items" :key="x.kind" class="item">
        <span class="name">{{ x.name }}<small>{{ x.text }}<AiTick v-if="x.state === 'done'" /></small></span>
        <RowMenu :items="recheckMenu(one, x.kind)" />
        <span class="bar" :class="{ idle: x.progress === null }" aria-hidden="true"><i :style="{ width: `${(x.progress ?? 0) * 100}%` }" /></span>
      </div>
    </div>

    <!-- 几个图库：每个图库一行 -->
    <div v-else class="many">
      <div v-for="v in views" :key="v.root" class="line">
        <span class="name" v-tooltip.overflow="v.name">{{ v.name }}</span>
        <em v-tooltip="v.tip">{{ v.short }}<AiTick v-if="v.state === 'done'" /></em>
        <button v-if="v.task" type="button" class="act-btn row-act" @click="askCancel(v.task)">{{ ui('停止') }}</button>
        <button v-else-if="v.actionable" type="button" class="act-btn row-act" @click="updateDup([v])">{{ ui('更新') }}</button>
        <AiSwitch :on="v.auto" :label="ui('{0}：扫描后更新重复与相似', v.name)" @change="emit('auto', libs.filter(l => l.root === v.root), $event)" />
      </div>
    </div>

    <footer v-if="all && gaps.length > 1">
      <button type="button" class="act-btn" @click="updateDup(libs)">{{ ui('全部更新') }}</button>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/** 关系图里「重复与相似」的卡片。一个图库时写这个图库的情况，「全部图库」时每个图库一行 */
import { computed } from 'vue'
import { AUTO_TIP, DUP_TIP, dupViews, recheckMenu, updateDup } from '../../composables/duplicates'
import { askCancel } from '../../composables/tasks'
import AiSwitch from '../ai/AiSwitch.vue'
import AiTick from '../ai/AiTick.vue'
import HelpTip from '../settings/HelpTip.vue'
import RowMenu from './RowMenu.vue'
import type { LibraryInfo } from './types'

const props = defineProps<{ libs: LibraryInfo[]; all: boolean }>()
const emit = defineEmits<{ close: []; auto: [libs: LibraryInfo[], on: boolean] }>()
const views = computed(() => dupViews(props.libs))
const one = computed(() => (props.all ? undefined : views.value[0]))
const on = computed(() => views.value.filter((v) => v.auto).length)
const gaps = computed(() => views.value.filter((v) => v.actionable && !v.task))
</script>

<style scoped>
.card {
  padding: 14px 18px 16px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 12px;
  background: var(--ui-bg);
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--pf-btn, var(--sd-fs-body));
  box-shadow: 0 6px 20px rgb(0 0 0 / 8%);
}
:global(html.dark .card.lgv-card) {
  border-color: #3a3a41;
  background: #27272a;
  box-shadow: 0 8px 24px rgb(0 0 0 / 42%);
}
header { display: flex; align-items: center; min-height: 32px; margin-bottom: 4px; }
h5 { margin: 0; font-size: var(--sd-fs-name); font-weight: 600; }
.close {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  margin: -2px -8px 0 auto;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--ui-text-muted);
  cursor: pointer;
}
.close:hover { background: var(--ui-bg-accented); color: var(--ui-text-highlighted); }
.close:focus-visible { outline: 2px solid var(--ui-text-muted); outline-offset: 1px; }
.close svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
.line { display: flex; align-items: center; gap: 12px; min-height: 42px; }
.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }
small { display: block; color: var(--ui-text-muted); font-size: var(--sd-fs-cap); }
em { color: var(--ui-text-muted); font-size: var(--sd-fs-cap); font-style: normal; font-variant-numeric: tabular-nums; white-space: nowrap; }
.act-btn { flex: none; }
.row-act { margin: 4px 0; }
.bar { display: block; height: 4px; margin: 6px 0 4px; border-radius: 9px; background: color-mix(in srgb, var(--ui-text-highlighted) 12%, transparent); overflow: hidden; }
.bar.idle { visibility: hidden; }
.bar i { display: block; height: 100%; border-radius: 9px; background: var(--sg-accent); transition: width 0.22s linear; }
.many { max-height: 220px; margin-right: -18px; padding-right: 8px; overflow-y: auto; scrollbar-gutter: stable; scrollbar-width: thin; }
.item { display: grid; grid-template-columns: minmax(0, 1fr) 32px; align-items: center; margin-top: 8px; }
.item .bar { grid-column: 1 / 3; }
footer { display: flex; gap: 10px; margin-top: 8px; }
html[data-motion='low'] .bar i { transition: none; }
</style>

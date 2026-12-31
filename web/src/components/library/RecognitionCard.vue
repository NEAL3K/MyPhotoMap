<template>
  <section class="card" role="region" :aria-label="ui('{0} 维护详情', title)">
    <header>
      <template v-if="node === 'ai'"><h5>{{ title }}</h5><HelpTip :text="ui(AI_GROUP_TIP)" /></template>
      <button v-else type="button" class="back" @click="emit('select', 'ai')">{{ ui('‹ 智能识别') }}</button>
      <AiNotice />
      <button type="button" class="close" :aria-label="ui('收起详情卡片')" @click="emit('close')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </header>

    <!-- 总的一张：三项各一行 -->
    <template v-if="node === 'ai'">
      <div v-for="x in items" :key="x.f.task" class="line">
        <button type="button" class="name open" @click="emit('select', x.f.task)">{{ ui(taskNames[x.f.task]) }}</button>
        <em :class="{ missing: x.none && x.none.progress === null }">{{ x.none ? x.none.short : all ? scopeText(x) : x.view?.short }}<AiTick v-if="!all && x.view?.done" /></em>
        <ModelGet v-if="x.none" :feature="x.f" @error="$event && showResult($event, true)" />
        <AiSwitch v-else :on="x.on === x.rows.length" :some="x.on > 0" :label="ui(taskNames[x.f.task])" @change="turn(x, $event)" />
      </div>
    </template>

    <template v-else-if="one">
      <div class="line big">
        <span class="name">{{ title }}<HelpTip :text="ui(taskTips[node])" /></span>
        <ModelGet v-if="one.none" :feature="one.f" @error="$event && showResult($event, true)" />
        <AiSwitch v-else :on="one.on === one.rows.length" :some="one.on > 0" :label="title" @change="turn(one, $event)" />
      </div>
      <p v-if="one.none || !all">
        <AiProgressText v-if="one.view?.eta" :text="one.view.text" :short="one.view.short" :eta="one.view.eta" />
        <template v-else>{{ (one.none ?? one.view)?.text }}<AiTick v-if="one.view?.done" /></template>
      </p>
      <span v-if="progress !== null" class="bar" aria-hidden="true"><i :style="{ width: `${progress * 100}%` }" /></span>
      <!-- 几个图库：每个图库一行 -->
      <div v-if="all && !one.none" class="many">
        <div v-for="{ lib, row } in one.rows" :key="keyOf(lib)" class="line">
          <span class="name" v-tooltip.overflow="nameOf(lib)">{{ nameOf(lib) }}</span>
          <em v-tooltip="row.enabled ? libraryView(one.f, row).text : ''">{{ libraryView(one.f, row).short }}<AiTick v-if="libraryView(one.f, row).done" /></em>
          <AiSwitch :on="row.enabled" :label="`${nameOf(lib)}${isEnglish ? ': ' : '：'}${title}`" @change="actAi(() => aiApi.setSwitch(one!.f.task, [row.root], $event))" />
        </div>
      </div>
      <footer v-if="!all">
        <button type="button" class="act-btn" @click="openSettings('ai')">{{ ui('更换模型…') }}</button>
        <button v-if="single && retryLabel(one.f, single.row)" type="button" class="act-btn" @click="actAi(() => aiApi.retry(one!.f.task, [single!.row.root]))">{{ retryLabel(one.f, single.row) }}</button>
        <button type="button" class="lib-danger-link" :disabled="!single || !clearCount(single.row)" @click="clearing = true">{{ ui('清除识别结果') }}</button>
      </footer>
    </template>

    <ClearResults v-if="clearing && one && single" :task="one.f.task" :root="single.row.root" :name="nameOf(single.lib)" :count="clearCount(single.row)" @close="clearing = false" />
  </section>
</template>

<script setup lang="ts">
/** 关系图里「智能识别」和它三项的卡片。一个图库时写这个图库的情况，「全部图库」时每个图库一行 */
import { computed, ref, watch } from 'vue'
import { aiState } from '../../composables/ai'
import { openSettings } from '../../composables/settingsControl'
import { isEnglish, ui } from '../../composables/uiText'
import { showResult } from '../../composables/useNotice'
import { aiApi } from '../../utils/aiApi'
import AiNotice from '../ai/AiNotice.vue'
import AiProgressText from '../ai/AiProgressText.vue'
import AiSwitch from '../ai/AiSwitch.vue'
import AiTick from '../ai/AiTick.vue'
import ClearResults from '../ai/ClearResults.vue'
import ModelGet from '../ai/ModelGet.vue'
import { actAi } from '../ai/connection'
import { taskNames } from '../ai/models'
import { AI_GROUP_TIP, AI_TASKS, clearCount, featureOf, libraryView, modelView, retryLabel, rowOf, taskTips } from '../ai/status'
import HelpTip from '../settings/HelpTip.vue'
import type { AiNode } from './aiWires'
import { keyOf, nameOf, type LibraryInfo } from './types'

const props = defineProps<{ node: AiNode; /** 范围内的图库 */ libs: LibraryInfo[]; all: boolean }>()
const emit = defineEmits<{ select: [node: AiNode]; close: [] }>()

const title = computed(() => props.node === 'ai' ? ui('智能识别') : ui(taskNames[props.node]))
const items = computed(() => AI_TASKS.flatMap((task) => {
  const f = featureOf(aiState.value, task)
  if (!f) return []
  const rows = props.libs.flatMap((lib) => {
    const row = rowOf(f, lib)
    return row ? [{ lib, row }] : []
  })
  if (!rows.length) return []
  return [{ f, rows, on: rows.filter((r) => r.row.enabled).length, none: modelView(f), view: props.all ? null : libraryView(f, rows[0].row) }]
}))
type Item = (typeof items.value)[number]
const one = computed(() => items.value.find((x) => x.f.task === props.node))
const single = computed(() => (props.all ? undefined : one.value?.rows[0]))
const progress = computed(() => (one.value?.none ?? one.value?.view)?.progress ?? null)

const scopeText = (x: Item) => x.on === x.rows.length && x.on > 1 ? ui('全部 {0} 个图库', x.on) : x.on ? ui('{0} / {1} 个图库', x.on, x.rows.length) : ''
const turn = (x: Item, on: boolean) => void actAi(() => aiApi.setSwitch(x.f.task, x.rows.map((r) => r.row.root), on))

const clearing = ref(false)
watch([() => props.node, () => single.value?.row.root], () => { clearing.value = false })
</script>

<style scoped>
.card {
  --lib-danger-fs: var(--sd-fs-body);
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

header {
  display: flex;
  align-items: center;
  min-height: 32px;
  margin-bottom: 4px;
}

h5 {
  margin: 0;
  font-size: var(--sd-fs-name);
  font-weight: 600;
}

.back {
  margin-left: -4px;
  padding: 4px;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
}

.back:hover {
  color: var(--ui-text-highlighted);
}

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

.notice + .close {
  margin-left: 8px;
}

.close:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.close svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
}

.line {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 42px;
}

.name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.open {
  padding: 6px 0;
  border: 0;
  background: none;
  color: inherit;
  font-size: inherit;
  text-align: left;
  cursor: pointer;
}

.open:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.big .name {
  font-size: var(--sd-fs-name);
  font-weight: 600;
}

em,
p {
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-cap);
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

p {
  margin: 0 0 10px;
}

.bar {
  display: block;
  height: 4px;
  margin: -2px 0 14px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--ui-text-highlighted) 12%, transparent);
  overflow: hidden;
}

.bar i {
  display: block;
  height: 100%;
  border-radius: 9px;
  background: var(--sg-accent);
  transition: width 0.3s linear;
}

.many {
  max-height: 210px;
  margin-right: -10px;
  padding-right: 10px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

footer {
  display: flex;
  align-items: center;
  gap: 10px;
}

footer .lib-danger-link {
  margin-left: auto;
}

.back:focus-visible,
.close:focus-visible,
.open:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

/* 窄的窗口里卡片不挡住「智能识别」的方块，连接的提示放到标题下面 */
@media (max-width: 1699px) {
  header {
    flex-wrap: wrap;
  }

  .notice {
    order: 1;
    flex-basis: 100%;
    margin: 2px 0 4px;
  }

  .notice + .close {
    margin-left: auto;
  }

  .line {
    gap: 8px;
    min-height: 36px;
  }

  .line .name {
    flex: 1 0 auto;
  }

  em {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 旁边的「下载」已经说明了，留出位置给名称 */
  em.missing {
    display: none;
  }
}

html[data-motion='low'] .bar i {
  transition: none;
}
</style>

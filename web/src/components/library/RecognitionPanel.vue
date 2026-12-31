<template>
  <section v-if="items.length" class="panel" :aria-label="ui('智能识别')">
    <header>
      <h3>{{ ui('智能识别') }}</h3>
      <HelpTip :text="ui(AI_GROUP_TIP)" />
      <AiNotice />
    </header>
    <div class="cells">
      <div v-for="{ f, row, view } in items" :key="f.task" class="cell" :data-task="f.task">
        <i class="dot" :class="view.tone" aria-hidden="true" />
        <span class="name">{{ ui(taskNames[f.task]) }}<HelpTip :text="ui(taskTips[f.task])" /></span>
        <AiProgressText v-if="view.eta" class="desc timed" :text="view.text" :short="view.short" :eta="view.eta" />
        <span v-else class="desc" v-tooltip.overflow="view.text">{{ view.text }}<AiTick v-if="view.done" /></span>
        <span v-if="row.state === 'missing'" class="act"><ModelGet :feature="f" @error="$event && showResult($event, true)" /></span>
        <AiSwitch v-else class="act large" :on="row.enabled" :label="ui(taskNames[f.task])"
          @change="actAi(() => aiApi.setSwitch(f.task, [row.root], $event))" />
        <RowMenu class="menu" :items="menuOf(f, row)" />
        <span v-if="view.progress !== null" class="bar" aria-hidden="true"><i :style="{ width: `${view.progress * 100}%` }" /></span>
      </div>
    </div>
    <ClearResults v-if="clearing" v-bind="clearing" @close="clearing = null" />
  </section>
</template>

<script setup lang="ts">
/** 图库页列表最下面的一整行：这个图库的人物识别、搜图、文本识别 */
import { computed, ref } from 'vue'
import { useAi } from '../../composables/ai'
import { openSettings } from '../../composables/settingsControl'
import { ui } from '../../composables/uiText'
import { showResult } from '../../composables/useNotice'
import { aiApi, type AiFeature, type AiLibraryStatus, type AiTask } from '../../utils/aiApi'
import AiNotice from '../ai/AiNotice.vue'
import AiProgressText from '../ai/AiProgressText.vue'
import AiSwitch from '../ai/AiSwitch.vue'
import AiTick from '../ai/AiTick.vue'
import ClearResults from '../ai/ClearResults.vue'
import ModelGet from '../ai/ModelGet.vue'
import { actAi } from '../ai/connection'
import { taskNames } from '../ai/models'
import { AI_GROUP_TIP, clearCount, featureOf, AI_TASKS, libraryView, retryLabel, rowOf, taskTips } from '../ai/status'
import HelpTip from '../settings/HelpTip.vue'
import RowMenu, { type RowMenuItem } from './RowMenu.vue'
import { nameOf, type LibraryInfo } from './types'

const props = defineProps<{ library: LibraryInfo }>()
const { state } = useAi()
const items = computed(() => AI_TASKS.flatMap((task) => {
  const f = featureOf(state.value, task)
  const row = f && rowOf(f, props.library)
  return row ? [{ f, row, view: libraryView(f, row) }] : []
}))

const clearing = ref<{ task: AiTask; root: string | null; name: string; count: number } | null>(null)
function menuOf(f: AiFeature, row: AiLibraryStatus): RowMenuItem[] {
  const count = clearCount(row)
  return [
    { label: ui('更换模型…'), action: () => openSettings('ai') },
    ...(retryLabel(f, row) ? [{ label: retryLabel(f, row), action: () => void actAi(() => aiApi.retry(f.task, [row.root])) }] : []),
    { divider: true },
    { label: ui('清除识别结果…'), danger: true, disabled: !count, disabledTip: ui('还没有识别结果'),
      action: () => { clearing.value = { task: f.task, root: row.root, name: nameOf(props.library), count } } },
  ]
}
</script>

<style scoped>
.panel {
  grid-column: 1 / -1;
}

header {
  display: flex;
  align-items: center;
  min-height: 24px;
  margin-bottom: 6px;
}

h3 {
  margin: 0;
  font-size: var(--sd-fs-cap);
  font-weight: 400;
  letter-spacing: 0.05em;
  color: var(--ui-text-muted);
}

/* 三项和上面三个框左右对齐 */
.cells {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(max(min(260px, 100%), (100% - 112px) / 3), 1fr));
  align-items: start;
  column-gap: 56px;
}

.cell {
  display: grid;
  grid-template-columns: 13px minmax(0, 1fr) auto 32px;
  align-items: center;
  gap: 1px 15px;
  padding: 8px 0;
}

.dot {
  grid-area: 1 / 1;
  width: 10px;
  height: 10px;
  margin: 0 1px;
  border-radius: 50%;
  background: var(--ui-text-muted);
}

.dot.ok {
  background: var(--sd-ok);
}

.dot.warn {
  background: var(--sd-warn);
}

.name {
  grid-area: 1 / 2;
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

.desc {
  grid-area: 2 / 2;
  overflow: hidden;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-text-muted);
}

.act {
  grid-area: 1 / 3 / span 2;
}

.desc.timed {
  grid-column: 2 / 4;
}

/* 开关和菜单始终与名称对齐，开始或暂停时不随进度文字上下移动。 */
.act.large {
  grid-row: 1;
}

.menu {
  grid-area: 1 / 4;
}

.bar {
  grid-area: 3 / 2 / 4 / 4;
  height: 4px;
  margin-top: 7px;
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

/* 窗口窄时说明占满一行，下载放到说明下面，不和名称挤在一起 */
@media (max-width: 1699px) {
  .desc,
  .desc.timed,
  .timed ~ .bar {
    grid-column: 2 / 5;
  }

  .cell > .act:not(.large) {
    grid-area: 3 / 2 / 4 / 5;
    justify-self: start;
    margin-top: 6px;
  }
}

/* 从别处点过来时闪一下 */
.panel.found {
  animation: found 2.4s ease-out;
}

@keyframes found {
  0%, 60% { box-shadow: 0 0 0 2px var(--sg-accent); }
  100% { box-shadow: 0 0 0 2px transparent; }
}

html[data-motion='low'] .bar i {
  transition: none;
}
</style>

<template>
  <section v-if="view" id="duplicates" class="panel" :aria-label="ui('重复与相似')">
    <header>
      <h3>{{ ui('重复与相似') }}</h3>
      <HelpTip :text="DUP_TIP" />
      <span class="auto">{{ ui('扫描后更新') }}<HelpTip :text="AUTO_TIP" /></span>
      <AiSwitch class="large" :on="view.auto" :label="ui('{0}：扫描后更新重复与相似', view.name)" @change="setDupAuto([library], $event)" />
      <button v-if="view.task" type="button" class="act-btn" @click="askCancel(view.task)">{{ ui('停止') }}</button>
      <button v-else-if="view.actionable" type="button" class="act-btn" @click="updateDup([library])">{{ ui('更新') }}</button>
    </header>
    <div class="cells">
      <div v-for="x in view.items" :key="x.kind" class="cell">
        <i class="dot" :class="x.tone" aria-hidden="true" />
        <span class="name">{{ x.name }}</span>
        <span class="desc" v-tooltip.overflow="x.text">{{ x.text }}<AiTick v-if="x.state === 'done'" /></span>
        <RowMenu class="menu" :items="recheckMenu(view, x.kind)" />
        <span v-if="x.progress !== null" class="bar" aria-hidden="true"><i :style="{ width: `${x.progress * 100}%` }" /></span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
/** 图库页列表里和「智能识别」同级的一行：文件完全相同、画面相似各核对到哪。开关和更新同时管这两项，放在标题旁边 */
import { computed } from 'vue'
import { AUTO_TIP, DUP_TIP, dupView, recheckMenu, setDupAuto, updateDup } from '../../composables/duplicates'
import { askCancel } from '../../composables/tasks'
import AiSwitch from '../ai/AiSwitch.vue'
import AiTick from '../ai/AiTick.vue'
import HelpTip from '../settings/HelpTip.vue'
import RowMenu from './RowMenu.vue'
import type { LibraryInfo } from './types'

const props = defineProps<{ library: LibraryInfo }>()
const view = computed(() => dupView(props.library))
</script>

<style scoped>
.panel { grid-column: 1 / -1; }
/* 从直达地址过来时闪一下 */
.panel.found { animation: found 2.4s ease-out; }
@keyframes found {
  0%, 60% { box-shadow: 0 0 0 2px var(--sg-accent); }
  100% { box-shadow: 0 0 0 2px transparent; }
}

header {
  display: flex;
  align-items: center;
  /* 「更新」出现、消失时高度不变 */
  min-height: 38px;
  margin: -5px 0 1px;
}

h3 {
  margin: 0;
  font-size: var(--sd-fs-cap);
  font-weight: 400;
  letter-spacing: 0.05em;
  color: var(--ui-text-muted);
}

.auto {
  display: inline-flex;
  align-items: center;
  margin: 0 8px 0 30px;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-highlighted);
}

/* 和上面的框、下面智能识别的各项左右对齐 */
.cells {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(max(min(260px, 100%), (100% - 112px) / 3), 1fr));
  align-items: start;
  column-gap: 56px;
}

.cell {
  display: grid;
  grid-template-columns: 13px minmax(0, 1fr) auto 32px;
  grid-template-rows: auto auto 11px;
  align-items: center;
  gap: 1px 15px;
  padding: 8px 0 0;
}

.dot {
  grid-area: 1 / 1;
  width: 10px;
  height: 10px;
  margin: 0 1px;
  border-radius: 50%;
  background: var(--ui-text-muted);
}
.dot.ok { background: var(--sd-ok); }
.dot.warn { background: var(--sd-warn); }

.name {
  grid-area: 1 / 2;
  overflow: hidden;
  font-size: var(--sd-fs-name);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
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

header .act-btn { margin-left: 16px; }

.menu { grid-area: 1 / 4 / 3 / 5; }

.bar {
  grid-area: 3 / 2 / 4 / 5;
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
  transition: width 0.22s linear;
}
html[data-motion='low'] .bar i { transition: none; }
</style>

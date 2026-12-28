<template>
  <div class="ppf" :class="{ compact }">
    <!-- 天数 -->
    <div class="f">
      <div class="f-main">
        <span class="f-name">
          <span class="f-label" :id="`${uid}-days`">{{ ui('天数') }}</span>
          <HelpTip :text="ui('首尾两天均计入')" />
        </span>
        <span class="f-inputs" role="group" :aria-labelledby="`${uid}-days`">
          <input class="num" type="number" inputmode="numeric" min="1" max="366" step="1" :value="numText(modelValue.minDays)"
            :aria-label="ui('最少几天')" @input="setInt('minDays', $event)" />
          <span class="f-unit">{{ isEnglish ? 'to' : ui('到') }}</span>
          <input class="num" type="number" inputmode="numeric" min="1" max="366" step="1" :value="numText(modelValue.maxDays)"
            :placeholder="ui('不限')" :aria-label="ui('最多天数，留空表示不限')" @input="setNullableInt('maxDays', $event)" />
          <span class="f-unit">{{ ui('天') }}</span>
        </span>
      </div>
    </div>

    <!-- 中间可空 -->
    <div class="f">
      <div class="f-main">
        <span class="f-name">
          <label class="f-label" :for="`${uid}-gap`">{{ ui('中间可空') }}</label>
          <HelpTip :text="ui('允许间隔的无拍摄天数，不超过此值仍归为同一次')" />
        </span>
        <span class="f-inputs">
          <input :id="`${uid}-gap`" class="num" type="number" inputmode="numeric" min="0" max="30" step="1"
            :value="numText(modelValue.maxGapDays)" @input="setInt('maxGapDays', $event)" />
          <span class="f-unit">{{ isEnglish && modelValue.maxGapDays === 1 ? 'day' : ui('天') }}</span>
        </span>
      </div>
    </div>

    <!-- 最少张数 -->
    <div class="f">
      <div class="f-main">
        <span class="f-name">
          <label class="f-label" :for="`${uid}-min`">{{ ui('至少拍了') }}</label>
        </span>
        <span class="f-inputs">
          <input :id="`${uid}-min`" class="num" type="number" inputmode="numeric" min="1" step="1"
            :value="numText(modelValue.minPhotos)" @input="setInt('minPhotos', $event)" />
          <span class="f-unit">{{ photoUnit(modelValue.minPhotos) }}</span>
        </span>
      </div>
    </div>

    <!-- 只找外地 -->
    <div class="f">
      <label class="f-main check">
        <input type="checkbox" :checked="modelValue.awayOnly" @change="set('awayOnly', ($event.target as HTMLInputElement).checked)" />
        <span class="f-label">{{ ui('只找外地') }}</span>
      </label>
    </div>

    <!-- 地点范围 -->
    <div class="f">
      <div class="f-main">
        <span class="f-name">
          <label class="check">
            <input type="checkbox" :checked="modelValue.maxSpreadMeters != null" @change="toggleSpread" />
            <span class="f-label">{{ ui('集中在一处') }}</span>
          </label>
          <HelpTip :text="ui('未勾选时按天识别（如旅行）；勾选后按地点范围识别（如展会、演出）')" />
        </span>
        <span v-if="modelValue.maxSpreadMeters != null" class="f-inputs">
          <input class="num wide" type="number" inputmode="numeric" min="1" max="100000" step="50"
            :value="numText(modelValue.maxSpreadMeters)" :aria-label="ui('照片集中在多少米以内')" @input="setSpread" />
          <span class="f-unit">{{ ui('米以内') }}</span>
        </span>
      </div>
    </div>

    <!-- 拍摄密度 -->
    <div class="f">
      <div class="f-main">
        <span class="f-name">
          <label class="check">
            <input type="checkbox" :checked="modelValue.denseWindowHours != null" @change="toggleDense" />
            <span class="f-label">{{ ui('拍得很密') }}</span>
          </label>
          <HelpTip :text="ui('筛选在指定时段内密集拍摄的活动')" />
        </span>
        <span v-if="modelValue.denseWindowHours != null" class="f-inputs">
          <input class="num" type="number" inputmode="decimal" min="0.5" max="72" step="0.5"
            :value="numText(modelValue.denseWindowHours)" :aria-label="ui('在几小时之内')" @input="setDenseHours" />
          <span class="f-unit">{{ isEnglish && modelValue.denseWindowHours === 1 ? 'hour, at least' : ui('小时内至少') }}</span>
          <input class="num" type="number" inputmode="numeric" min="1" step="1" :value="numText(modelValue.denseMinPhotos)"
            :aria-label="ui('至少拍了几张')" @input="setDensePhotos" />
          <span class="f-unit">{{ photoUnit(modelValue.denseMinPhotos) }}</span>
        </span>
      </div>
    </div>

    <!-- 只看成片 -->
    <div class="f">
      <div class="f-main">
        <span class="f-name">
          <label class="check">
            <input type="checkbox" :checked="modelValue.editedOnly" @change="set('editedOnly', ($event.target as HTMLInputElement).checked)" />
            <span class="f-label">{{ ui('只看成片') }}</span>
          </label>
          <HelpTip :text="ui('仅按成片判定；收入相册时仍一并收入直出照片')" />
        </span>
      </div>
    </div>

    <!-- 命名 -->
    <div v-if="showNaming" class="f">
      <div class="f-main">
        <span class="f-label f-name" :id="`${uid}-naming`">{{ ui('起名方式') }}</span>
        <span class="seg" role="radiogroup" :aria-labelledby="`${uid}-naming`">
          <button v-for="n in namings" :key="n.v" type="button" class="seg-btn" role="radio"
            :aria-checked="modelValue.naming === n.v" :class="{ on: modelValue.naming === n.v }" @click="set('naming', n.v)">{{ n.label }}</button>
        </span>
      </div>
      <p class="f-help">{{ modelValue.naming === 'city_ym' ? ui('如「东京 · 京都 2025年8月」') : ui('如「国际会展中心 2025年10月3–4日」') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui, photoUnit, isEnglish } from '../../composables/uiText'
/**
 * 预设参数表单：「调整条件」和「管理预设」共用。只编辑一组固定参数，需要解释的项在名称旁放「?」（写在 label 外面，点它不会改动勾选）。
 * 输入框清空时：必填项写成 NaN（由 checkParams 给出提示），可不限的项写成 null
 */
import HelpTip from '../settings/HelpTip.vue'
import type { PresetParams } from '../../utils/suggestionsApi'

const props = defineProps<{ modelValue: PresetParams; showNaming?: boolean; compact?: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: PresetParams): void }>()

const uid = `ppf-${Math.random().toString(36).slice(2, 8)}`
const namings = [
  { v: 'city_ym' as const, get label() { return ui('城市 + 年月') } },
  { v: 'venue_date' as const, get label() { return ui('地点 + 日期') } },
]

function set<K extends keyof PresetParams>(k: K, v: PresetParams[K]) {
  emit('update:modelValue', { ...props.modelValue, [k]: v })
}

const numText = (v: number | null) => (v == null || Number.isNaN(v) ? '' : String(v))
const read = (e: Event) => (e.target as HTMLInputElement).value.trim()

function setInt(k: 'minDays' | 'maxGapDays' | 'minPhotos', e: Event) {
  const t = read(e)
  set(k, t === '' ? NaN : Number(t))
}
function setNullableInt(k: 'maxDays', e: Event) {
  const t = read(e)
  set(k, t === '' ? null : Number(t))
}
function toggleSpread(e: Event) {
  set('maxSpreadMeters', (e.target as HTMLInputElement).checked ? 800 : null)
}
function setSpread(e: Event) {
  const t = read(e)
  set('maxSpreadMeters', t === '' ? NaN : Number(t))
}
function toggleDense(e: Event) {
  const on = (e.target as HTMLInputElement).checked
  emit('update:modelValue', { ...props.modelValue, denseWindowHours: on ? 3 : null, denseMinPhotos: on ? 30 : null })
}
function setDenseHours(e: Event) {
  const t = read(e)
  set('denseWindowHours', t === '' ? NaN : Number(t))
}
function setDensePhotos(e: Event) {
  const t = read(e)
  set('denseMinPhotos', t === '' ? NaN : Number(t))
}
</script>

<style scoped>
.ppf {
  display: grid;
  gap: 8px;
}

.ppf.compact {
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 6px 28px;
}

.f-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
  min-height: 32px;
}

.f-name {
  min-width: 92px; /* 四个字加「?」的宽度：各行输入框左边对齐 */
  display: inline-flex;
  align-items: center;
}

.f-name :deep(.help-tip-btn) {
  border-color: var(--p-line);
  color: var(--p-muted);
}

.f-name :deep(.help-tip-btn:hover),
.f-name :deep(.help-tip-btn:focus-visible) {
  border-color: var(--p-muted);
  color: var(--p-text);
}

.f-label {
  font-size: 14px;
  color: var(--p-text);
}

.f-inputs {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.f-unit {
  font-size: 13px;
  color: var(--p-muted);
}

.f-help {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--p-muted);
}

.check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.check input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--sg-accent);
  cursor: pointer;
}

.num {
  width: 64px;
  height: 32px;
  box-sizing: border-box;
  padding: 0 8px;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  color: var(--p-text);
  background: var(--sg-field);
  border: 1px solid var(--p-line);
  border-radius: 6px;
  outline: none;
  transition: border-color 0.15s;
}

.num.wide {
  width: 84px;
}

.num::placeholder {
  color: var(--p-muted);
  opacity: 0.8;
}

.num:focus-visible,
.check input:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

.seg {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--p-line);
  border-radius: 8px;
}

.seg-btn {
  min-height: 30px;
  padding: 0 12px;
  font-size: 13px;
  color: var(--p-muted);
  background: transparent;
  border: none;
  border-radius: 6px;
  cursor: pointer;
}

.seg-btn.on {
  color: var(--p-text);
  background: var(--sg-accent-soft);
}

.seg-btn:focus-visible {
  outline: 2px solid var(--sg-accent);
  outline-offset: 1px;
}

html[data-motion='low'] .num {
  transition: none;
}
</style>

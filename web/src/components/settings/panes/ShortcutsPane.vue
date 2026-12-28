<template>
  <div class="sc-intro">
    <p class="desc">{{ ui('点按键后按下新按键即可修改，按 Esc 取消。') }}</p>
    <button type="button" class="act-btn" :disabled="!anyModified" :aria-label="ui('全部恢复默认按键')" @click="onResetAll">
      {{ ui('全部恢复默认') }}
    </button>
  </div>

  <section v-for="scope in SCOPES" :key="scope.id" class="sc-group" :aria-labelledby="`sc-scope-${scope.id}`">
    <h3 :id="`sc-scope-${scope.id}`" class="sc-title">{{ uiLabel(scope.label) }}</h3>
    <template v-for="(row, i) in scope.rows" :key="row.type === 'action' ? row.id : `${row.type}-${i}`">
      <!-- 可改的操作 -->
      <div v-if="row.type === 'action'" class="row sc-row">
        <div class="row-text">
          <span class="row-label sc-label">{{ uiLabel(getAction(row.id).label) }}</span>
          <p v-if="getAction(row.id).hint" class="note sc-hint">{{ uiLabel(getAction(row.id).hint ?? '') }}</p>
          <p v-if="error?.id === row.id" class="desc is-error sc-error" role="alert">{{ error.text }}</p>
        </div>
        <div class="sc-ctl">
          <button v-if="isModified(row.id)" type="button" class="act-btn quiet sc-reset"
            :aria-label="ui('恢复「{0}」的默认按键 {1}', uiLabel(getAction(row.id).label), keyLabel(getAction(row.id).defaultKey))"
            @click="onReset(row.id)">{{ ui('恢复默认') }}</button>
          <button type="button" class="sc-key" :class="{ capturing: capturing === row.id }"
            :aria-label="capturing === row.id ? ui('正在修改「{0}」的按键，请按下新按键，按 Esc 取消', uiLabel(getAction(row.id).label)) : ui('修改「{0}」的按键，当前是 {1}', uiLabel(getAction(row.id).label), keyLabel(keyOf(row.id)))"
            @click="onKeyClick(row.id)" @blur="onKeyBlur(row.id)">
            {{ capturing === row.id ? ui('请按下新按键…') : keyLabel(keyOf(row.id)) }}
          </button>
        </div>
      </div>

      <!-- 固定按键与鼠标操作：只读 -->
      <div v-else class="row sc-row">
        <div class="row-text">
          <span class="row-label sc-label">{{ uiLabel(row.label) }}</span>
          <p v-if="row.type === 'fixed' && row.hint" class="note sc-hint">{{ uiLabel(row.hint ?? '') }}</p>
        </div>
        <div class="sc-ctl">
          <span v-if="row.type === 'fixed'" class="sc-tag">{{ ui('固定') }}</span>
          <span class="sc-key readonly">{{ uiLabel(row.keys) }}</span>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ui, uiLabel } from '../../../composables/uiText'
import { onBeforeUnmount, ref } from 'vue'
import { SCOPES, getAction, keyLabel, useShortcuts, type ShortcutId } from '../../../composables/shortcuts'

const { keyOf, rebind, reset, resetAll, isModified, anyModified } = useShortcuts()

// 正在改键的操作；按下的键由窗口级捕获监听接管，不让设置对话框、查看器等其他快捷键响应
const capturing = ref<ShortcutId | null>(null)
const error = ref<{ id: ShortcutId; text: string } | null>(null)

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'OS'])

function swallow(e: Event) {
  e.preventDefault()
  e.stopImmediatePropagation()
}

// 空格 / 回车的点击激活发生在松开按键时，这次松开不能再触发按钮
function swallowKeyup(e: KeyboardEvent) {
  swallow(e)
}

function stopCapture() {
  if (!capturing.value) return
  capturing.value = null
  window.removeEventListener('keydown', onCaptureKey, true)
}

function onCaptureKey(e: KeyboardEvent) {
  const id = capturing.value
  if (!id) return
  swallow(e)
  // 按住不放的连发、输入法组字中的按键不算数
  if (e.repeat || e.isComposing) return
  // 单独按下修饰键时继续等
  if (MODIFIER_KEYS.has(e.key)) return
  window.addEventListener('keyup', swallowKeyup, { capture: true, once: true })
  if (e.key === 'Escape') {
    stopCapture()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) {
    error.value = { id, text: ui('不支持组合键，请只按一个键') }
    stopCapture()
    return
  }
  const res = rebind(id, e.key)
  if (res.ok) {
    error.value = null
  } else if (res.reason === 'conflict') {
    error.value = { id, text: ui('已被『{0}』使用', uiLabel(res.by)) }
  } else if (res.reason === 'reserved') {
    error.value = { id, text: ui('{0}是固定按键，不能分配给其他操作', keyLabel(e.key)) }
  } else {
    error.value = { id, text: ui('这个按键不能用作快捷键') }
  }
  stopCapture()
}

function onKeyClick(id: ShortcutId) {
  if (capturing.value === id) {
    stopCapture()
    return
  }
  stopCapture()
  error.value = null
  capturing.value = id
  window.addEventListener('keydown', onCaptureKey, true)
}

// 点到别处或焦点离开按钮：取消改键
function onKeyBlur(id: ShortcutId) {
  if (capturing.value === id) stopCapture()
}

function onReset(id: ShortcutId) {
  stopCapture()
  error.value = null
  reset(id)
}

function onResetAll() {
  stopCapture()
  error.value = null
  resetAll()
}

onBeforeUnmount(stopCapture)
</script>

<style scoped>
.sc-intro {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.sc-intro .desc {
  margin: 0;
  flex: 1;
}

.sc-intro .act-btn {
  flex-shrink: 0;
  min-height: 32px;
}

/* 没有改过任何按键时，「全部恢复默认」变淡、不可点 */
.sc-intro .act-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.sc-intro .act-btn:disabled:hover {
  background: transparent;
  color: var(--ui-text-muted);
}

/* 分组靠留白远近和标题的字体差异分开，不画分隔线：标题离自己的行近、离上一组远。
   组内行与行之间保留原来的细线，每组最后一行不画线（见 .row:last-of-type），组与组之间是纯空白 */
.sc-group {
  margin-top: 22px;
}

.sc-group + .sc-group {
  margin-top: 38px;
}

/* 分组标题：比行文字小的次要色类别标签 */
.sc-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  font-weight: 600;
  letter-spacing: 0.07em;
  line-height: 1.4;
  color: var(--ui-text-muted);
}

.sc-title + .sc-row {
  padding-top: 8px;
}

.sc-row {
  min-height: 48px;
}

.sc-label {
  font-family: var(--sd-font);
}

.sc-hint {
  font-family: var(--sd-font);
}

.sc-error {
  font-family: var(--sd-font);
}

.sc-ctl {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-shrink: 0;
  gap: 8px;
}

.sc-reset {
  min-height: 32px;
}

.sc-tag {
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-dimmed, var(--ui-text-muted));
}

/* 按键芯片：可改的是按钮，固定与鼠标操作是只读文字 */
.sc-key {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 64px;
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid var(--ui-border-accented);
  border-radius: var(--sd-r-ctl);
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  line-height: 1;
  white-space: nowrap;
}

button.sc-key {
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.2s ease;
}

button.sc-key:hover {
  border-color: var(--ui-text-muted);
}

button.sc-key:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

button.sc-key.capturing {
  border-style: dashed;
  border-color: var(--ui-text-highlighted);
  background: transparent;
  color: var(--ui-text-muted);
}

.sc-key.readonly {
  min-width: 0;
  padding: 0;
  border-color: transparent;
  background: transparent;
  color: var(--ui-text-muted);
}

html[data-motion='low'] button.sc-key {
  transition: none;
}
</style>

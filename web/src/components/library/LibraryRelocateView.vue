<template>
  <div class="lav">
    <div v-if="step === 'pick'" key="pick" class="lav-step">
      <div class="lav-back-slot" aria-hidden="true"></div>
      <h3 class="lav-title">{{ ui('重新指定「{0}」的位置', nameOf(library)) }}</h3>
      <div class="lav-steps" :aria-label="ui('重新指定位置步骤')">
        <span class="lav-step-dot on" data-n="1">{{ ui('选择新位置') }}</span>
        <span class="lav-step-dot" data-n="2">{{ ui('确认') }}</span>
      </div>

      <FolderPicker
        :start-path="pickedPath || startPath"
        :current-path="library.root"
        :selected-prefix="ui('改到：')"
        :empty-hint="ui('进入照片现在所在的文件夹')"
        :blocked-hint="ui('这就是现在的位置，请选别的文件夹')"
        :next-text="ui('下一步')"
        @next="goConfirm"
        @cancel="emit('cancel')"
      />
    </div>

    <div v-else key="confirm" class="lav-step">
      <button type="button" class="lav-back" :disabled="applying" @click="goPick">{{ ui('← 重新选择文件夹') }}</button>
      <h3 class="lav-title">{{ ui('重新指定「{0}」的位置', nameOf(library)) }}</h3>
      <div class="lav-steps" :aria-label="ui('重新指定位置步骤')">
        <span class="lav-step-dot ok" data-n="1">{{ ui('选择新位置') }}</span>
        <span class="lav-step-dot on" data-n="2">{{ ui('确认') }}</span>
      </div>

      <div class="lav-card">
        <div class="lav-kv">{{ ui('旧路径') }}</div>
        <div class="lav-kv-v">{{ library.root }}</div>
        <div class="lav-kv lav-kv-next">{{ ui('新路径') }}</div>
        <div class="lav-kv-v">{{ result?.newRoot ?? pickedPath }}</div>
      </div>

      <!-- 核对结果：加载中、有结果、出错三种状态等高，切换时下面的按钮不跳动 -->
      <div class="lav-card lav-found">
        <template v-if="result">
          <div class="lav-found-num">{{ ui('找到 {0} / {1} 张', result.found, result.total) }}</div>
          <p v-if="result.found === 0" class="lav-found-note">
            {{ ui('这个文件夹里没有这个图库的照片。请确认选的是搬家后的那个文件夹，而不是它的上一级或下一级。') }}
          </p>
          <p v-else-if="result.found < result.total" class="lav-found-note">
            {{ ui('另有 {0} 张在新位置找不到，下次扫描时会把它们当作已删除。', result.total - result.found) }}
          </p>
        </template>
        <div v-else-if="checking" class="lav-found-note">{{ ui('加载中…') }}</div>
      </div>

      <p class="lav-err-slot" :role="error ? 'alert' : undefined">{{ error }}</p>

      <div class="lav-foot">
        <span class="lav-sel"></span>
        <button type="button" class="act-btn quiet" :disabled="applying" @click="emit('cancel')">{{ ui('取消') }}</button>
        <button v-if="result && result.found === 0" type="button" class="act-btn primary" @click="goPick">
          {{ ui('重新选择') }}
        </button>
        <button v-else type="button" class="act-btn primary" :disabled="!result || applying" @click="apply">
          {{ applying ? ui('修改中…') : ui('改到这里') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import { computed, onUnmounted, ref } from 'vue'
import FolderPicker from './FolderPicker.vue'
import { parentFolder } from '../../utils/folderPath'
import { nameOf, type LibraryInfo } from './types'
import './library-wizard.css'

export type RelocateStep = 'pick' | 'confirm'
export type RelocateCheck = { oldRoot: string; newRoot: string; total: number; found: number }

const props = defineProps<{ library: LibraryInfo }>()

const emit = defineEmits<{
  (e: 'cancel'): void
  (e: 'done', result: RelocateCheck): void
}>()

const step = ref<RelocateStep>('pick')
const pickedPath = ref('')
const result = ref<RelocateCheck | null>(null)
const checking = ref(false)
const applying = ref(false)
const error = ref('')

// 起点：在线时从原文件夹的上一级开始（原文件夹标「当前位置」）；离线时从旧路径最近一级还存在的文件夹开始（服务端往上找）
const startPath = computed(() => {
  const root = props.library.root
  if (!root) return null
  return props.library.online ? parentFolder(root) : root
})

let seq = 0
let unmounted = false

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(displayError(String(data?.error || ui('请求失败（{0}）', res.status))))
  return data
}

async function goConfirm(path: string) {
  if (!path || !props.library.root) return
  pickedPath.value = path
  result.value = null
  error.value = ''
  step.value = 'confirm'
  checking.value = true
  const my = ++seq
  try {
    const data = (await postJson('/api/libraries/relocate/check', { root: props.library.root, newRoot: path })) as RelocateCheck
    if (my !== seq || unmounted) return
    result.value = data
  } catch (e: any) {
    if (my !== seq || unmounted) return
    error.value = ui('重新指定位置失败：{0}', e?.message || ui('无法连接到服务器'))
  } finally {
    if (my === seq) checking.value = false
  }
}

function goPick() {
  if (applying.value) return
  seq++
  checking.value = false
  result.value = null
  error.value = ''
  step.value = 'pick'
}

async function apply() {
  if (!result.value || applying.value || !props.library.root) return
  applying.value = true
  error.value = ''
  try {
    const data = (await postJson('/api/libraries/relocate', { root: props.library.root, newRoot: pickedPath.value })) as RelocateCheck
    if (unmounted) return
    emit('done', data)
  } catch (e: any) {
    if (unmounted) return
    error.value = ui('重新指定位置失败：{0}', e?.message || ui('无法连接到服务器'))
  } finally {
    applying.value = false
  }
}

onUnmounted(() => {
  unmounted = true
})

defineExpose({
  handleEscape(): boolean {
    if (step.value === 'confirm') {
      goPick()
      return true
    }
    return false
  },
})
</script>

<style scoped>
.lav-kv-next {
  margin-top: 10px;
}

/* 核对结果卡：三种状态等高 */
.lav-found {
  min-height: 84px;
}

.lav-found-num {
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
  font-variant-numeric: tabular-nums;
}

.lav-found-note {
  margin: 6px 0 0;
  font-size: var(--sd-fs-body);
  line-height: 1.5;
  color: var(--ui-text-muted);
}

.lav-back:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>

<template>
  <div class="row">
    <span class="row-label">{{ ui('人物') }}</span>
    <button type="button" class="act-btn" @click="open">{{ ui('打开') }}</button>
  </div>
  <div class="row">
    <span class="row-label">MyPhotoMap AI</span>
    <span v-if="status?.provider === 'ai'" class="desc">{{ ui('使用中') }}</span>
    <button type="button" class="act-btn" :aria-label="ui('管理人物识别')" @click="manage">{{ ui('管理…') }}</button>
  </div>
  <form class="usage-group people-service" autocomplete="off" @submit.prevent="save">
    <div class="usage-provider key-head">
      <span class="key-dot" :class="{ on: service?.hasKey }" aria-hidden="true"></span>
      <span class="provider-name">MT Photos AI</span>
      <HelpTip :text="[ui('在本机运行、兼容 MT Photos AI 的服务，需要自行安装'), ui('只连接本机地址；照片和人脸特征不会发送到其他地方')]" />
      <span v-if="status?.provider === 'mt' && service?.hasKey" class="desc">{{ ui('使用中') }}</span>
      <span v-if="service?.hasKey && model" class="key-tags"><span class="key-tag">{{ model }}</span></span>
    </div>
    <label class="field">
      <span class="usage-name">{{ ui('地址') }}</span>
      <input ref="addressRef" v-model="address" class="text-input" type="text" placeholder="http://127.0.0.1:8060" autocomplete="off" spellcheck="false" @input="message = null" />
    </label>
    <label class="field">
      <span class="usage-name">{{ ui('密钥') }}</span>
      <input v-model="key" class="text-input" type="password" :placeholder="service?.hasKey ? ui('已保存') : ''" autocomplete="new-password" spellcheck="false" @input="message = null" />
    </label>
    <div class="foot">
      <p v-if="message" class="desc" :class="{ 'is-error': message.error }" role="status">{{ message.text }}</p>
      <button v-if="status?.ai && service?.hasKey" type="button" class="act-btn" :disabled="!!busy"
        :aria-label="ui('使用 MT Photos AI')" @click="switchError = ''; asking = true">{{ ui('使用 MT Photos AI') }}</button>
      <button type="button" class="act-btn key-save" :disabled="!ready" @click="test">{{ busy === 'test' ? ui('连接中…') : ui('测试连接') }}</button>
      <button type="submit" class="act-btn key-save" :disabled="!ready">{{ busy === 'save' ? ui('连接中…') : ui('保存') }}</button>
    </div>
  </form>
  <ConfirmDialog v-if="asking" :title="ui('使用 MT Photos AI？')"
    :message="ui('将关闭 MyPhotoMap AI 的人物识别，恢复 MT Photos AI 已有的结果。名字和整理会保留。新照片需在原范围内继续识别。')"
    :confirm-label="ui('切换')" :busy="!!busy" :error="switchError" @confirm="switchToMt" @cancel="asking = false" />
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { manageFacePlan, refreshStatus, usePeople } from '../../../composables/people'
import { clearSettingsFocus, openPeople, settingsFocus, settingsOpen } from '../../../composables/settingsControl'
import { ui } from '../../../composables/uiText'
import { fetchService, saveService, testService, useMtFaces, type FaceServiceInfo } from '../../../utils/peopleApi'
import ConfirmDialog from '../../album/ConfirmDialog.vue'
import HelpTip from '../HelpTip.vue'

const PREFERRED = 'buffalo_l'
/** MT Photos AI 官方的默认密钥。没有保存过时先填好，不自动连接或保存 */
const DEFAULT_KEY = 'mt_photos_ai_extra'

const { status } = usePeople()
const service = ref<FaceServiceInfo | null>(null)
const model = computed(() => status.value?.mtModel ?? '')
const address = ref('')
const key = ref('')
const busy = ref<'test' | 'save' | 'switch' | null>(null)
const message = ref<{ text: string; error: boolean } | null>(null)
const addressRef = ref<HTMLInputElement | null>(null)
const ready = computed(() => !busy.value && !!address.value.trim() && (!!key.value || !!service.value?.hasKey))

onMounted(async () => {
  try {
    service.value = await fetchService()
    address.value = service.value.address
    if (!service.value.hasKey) key.value = DEFAULT_KEY
  } catch (e) {
    message.value = { text: ui('读取失败：{0}', (e as Error).message), error: true }
  }
  if (settingsFocus.value === 'address') {
    await nextTick()
    addressRef.value?.focus({ preventScroll: true })
    clearSettingsFocus()
  }
})

const asking = ref(false)
const switchError = ref('')
function manage() {
  message.value = null
  manageFacePlan(text => { message.value = { text, error: true } })
}
async function switchToMt() {
  if (busy.value) return
  busy.value = 'switch'
  try {
    await useMtFaces()
    await refreshStatus()
    message.value = null
    asking.value = false
  } catch (e) {
    switchError.value = (e as Error).message
  } finally {
    busy.value = null
  }
}

function open() {
  settingsOpen.value = false
  openPeople()
}

async function run(what: 'test' | 'save', work: () => Promise<string>) {
  if (!ready.value) return
  busy.value = what
  message.value = null
  try {
    message.value = { text: await work(), error: false }
  } catch (e) {
    message.value = { text: (e as Error).message, error: true }
  } finally {
    busy.value = null
  }
}

// 换成别的模型也能用，只是没有按它校准过
const withModel = (text: string, name: string) => (name.includes(PREFERRED) ? text : `${text} · ${ui('当前模型是 {0}，建议使用 {1}', name, PREFERRED)}`)

const test = () => run('test', async () => withModel(ui('连接成功'), (await testService(address.value, key.value)).model))
const save = () =>
  run('save', async () => {
    const saved = await saveService(address.value, key.value)
    service.value = { address: saved.address, hasKey: saved.hasKey }
    address.value = saved.address
    key.value = ''
    return withModel(ui('已保存'), saved.model)
  })
</script>

<style scoped>
.field {
  display: grid;
  grid-template-columns: 4em 1fr;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
}

.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-height: 34px;
  margin-top: 14px;
}

.foot .desc {
  flex: 1;
  margin: 0;
}
</style>

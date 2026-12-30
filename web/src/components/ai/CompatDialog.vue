<template>
  <DialogShell :title="ui('兼容连接')" :width="560" :busy="!!busy" class="compat" initial-focus="input" @close="emit('close')">
    <template #title>
      <button type="button" class="close" :aria-label="ui('关闭')" :disabled="!!busy" @click="emit('close')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </template>

    <form autocomplete="off" @submit.prevent="testMt">
      <h3>MT Photos AI<HelpTip :text="ui('只用来识别人物。需要自己安装，只连接这台电脑上的服务。')" /><em v-if="usingMt">{{ ui('使用中') }}</em></h3>
      <label class="field"><span>{{ ui('地址') }}</span>
        <input v-model.trim="mt.address" class="text-input" type="text" placeholder="http://127.0.0.1:8060" autocomplete="off" spellcheck="false" :disabled="!!busy" />
      </label>
      <label class="field"><span>{{ ui('密钥') }}</span>
        <input v-model="mt.key" class="text-input" type="password" :placeholder="service?.hasKey ? ui('已保存') : ''" autocomplete="new-password" spellcheck="false" :disabled="!!busy" />
      </label>
      <footer>
        <p v-if="mtNote" class="desc" :class="{ 'is-error': mtNote.error }" role="status">{{ mtNote.text }}</p>
        <button type="submit" class="act-btn" :disabled="!mtReady">{{ busy === 'mt-test' ? ui('连接中…') : ui('测试连接') }}</button>
        <template v-if="usingMt">
          <button v-if="mtChanged" type="button" class="act-btn" :disabled="!mtReady" @click="saveMt">{{ busy === 'mt-save' ? ui('连接中…') : ui('保存') }}</button>
          <button type="button" class="act-btn" :disabled="!!busy" @click="ask('people')">{{ ui('使用 MyPhotoMap AI') }}</button>
        </template>
        <button v-else type="button" class="act-btn" :disabled="!mtReady" @click="ask('mt')">{{ ui('使用 MT Photos AI') }}</button>
      </footer>
    </form>

    <form v-if="support" autocomplete="off" @submit.prevent="connectImmich">
      <h3>Immich ML<HelpTip :text="[ui('用来搜图和识别文字。需要自己安装，只连接这台电脑上的服务。'), ui('测试连接使用合成样片。')]" /><em v-if="immichOn">{{ ui('使用中') }}</em></h3>
      <label class="field"><span>{{ ui('地址') }}</span>
        <input v-model.trim="immich.address" class="text-input" type="text" inputmode="url" placeholder="http://127.0.0.1:3003" autocomplete="off" spellcheck="false" :disabled="!!busy" />
      </label>
      <fieldset class="field" :disabled="!!busy">
        <legend>{{ ui('已安装模型') }}</legend>
        <label v-for="name in support.supportedModels" :key="name" class="check"><input v-model="immich.models" type="checkbox" :value="name" />{{ name }}</label>
      </fieldset>
      <label class="check"><input v-model="immich.trusted" type="checkbox" :disabled="!!busy" />{{ ui('确认服务可信，已离线安装所选模型') }}</label>
      <footer>
        <p v-if="immichNote" class="desc" :class="{ 'is-error': immichNote.error }" role="status">{{ immichNote.text }}</p>
        <button v-if="immichOn" type="button" class="act-btn" :disabled="!!busy" @click="ask('clip')">{{ ui('使用 MyPhotoMap AI') }}</button>
        <button v-if="immich.trusted && immich.models.length && immich.address" type="submit" class="act-btn" :disabled="!!busy">
          {{ busy === 'immich' ? ui('连接中…') : verified ? ui('使用 Immich ML') : ui('测试连接') }}
        </button>
      </footer>
    </form>

    <ConfirmDialog v-if="asking" :title="asking === 'mt' ? ui('使用 MT Photos AI？') : ui('使用 MyPhotoMap AI？')" :message="askText[asking]()"
      :confirm-label="ui('切换')" :busy="busy === 'switch'" :error="askError" @confirm="change" @cancel="asking = null" />
  </DialogShell>
</template>

<script setup lang="ts">
/** 以前用别的服务识别过的，在这里继续连接：MT Photos AI 识别人物，Immich ML 搜图和识别文字 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { changeAi, refreshAi } from '../../composables/ai'
import { refreshStatus } from '../../composables/people'
import { ui } from '../../composables/uiText'
import { aiApi, immichProtocol, type AiState } from '../../utils/aiApi'
import { fetchService, saveService, testService, type FaceServiceInfo } from '../../utils/peopleApi'
import ConfirmDialog from '../album/ConfirmDialog.vue'
import DialogShell from '../album/DialogShell.vue'
import HelpTip from '../settings/HelpTip.vue'
import { immichSupport, usingImmich } from './models'

const props = defineProps<{ state: AiState }>()
const emit = defineEmits<{ close: [] }>()
type Note = { text: string; error?: boolean } | null
const busy = ref<'mt-test' | 'mt-save' | 'immich' | 'switch' | null>(null)

// ---- MT Photos AI ----
const PREFERRED = 'buffalo_l'
/** MT Photos AI 官方的默认密钥。没有保存过时先填好，不自动连接或保存 */
const DEFAULT_KEY = 'mt_photos_ai_extra'
const usingMt = computed(() => props.state.features.some(f => f.provider === 'mt'))
const service = ref<FaceServiceInfo | null>(null)
const mt = reactive({ address: '', key: '' })
const mtNote = ref<Note>(null)
const mtReady = computed(() => !busy.value && !!mt.address && (!!mt.key || !!service.value?.hasKey))
const mtChanged = computed(() => !!mt.key || mt.address !== service.value?.address)
watch(mt, () => { mtNote.value = null })
onMounted(async () => {
  try {
    service.value = await fetchService()
    mt.address = service.value.address
    if (!service.value.hasKey) mt.key = DEFAULT_KEY
  } catch (e) {
    mtNote.value = { text: ui('读取失败：{0}', (e as Error).message), error: true }
  }
})
// 换成别的模型也能用，只是没有按它校准过
const withModel = (text: string, name: string) => name.includes(PREFERRED) ? text : `${text} · ${ui('当前模型是 {0}，建议使用 {1}', name, PREFERRED)}`
/** 没有保存过，或改过地址、密钥时，先连接一次再保存 */
async function storeMt() {
  const saved = await saveService(mt.address, mt.key)
  service.value = { address: saved.address, hasKey: saved.hasKey }
  mt.address = saved.address
  mt.key = ''
  return saved.model
}
async function runMt(what: 'mt-test' | 'mt-save', work: () => Promise<string>) {
  if (!mtReady.value) return
  busy.value = what
  mtNote.value = null
  let note: Note
  try {
    note = { text: await work() }
  } catch (e) {
    note = { text: (e as Error).message, error: true }
  }
  busy.value = null
  // 保存后输入框会变，等它触发的清空过去再写结果
  await Promise.resolve()
  mtNote.value = note
}
const testMt = () => runMt('mt-test', async () => withModel(ui('连接成功'), (await testService(mt.address, mt.key)).model))
const saveMt = () => runMt('mt-save', async () => withModel(ui('已保存'), await storeMt()))

// ---- Immich ML ----
const support = computed(() => immichSupport(props.state))
const immichOn = computed(() => usingImmich(props.state))
const immich = reactive({
  address: immichOn.value ? props.state.address : 'http://127.0.0.1:3003',
  models: [...(props.state.immich?.installedModels ?? [])],
  trusted: false,
})
/** 测试通过后才能使用，再改动要重新测试 */
const verified = ref(false)
const immichNote = ref<Note>(null)
watch(immich, () => {
  verified.value = false
  immichNote.value = null
})
async function connectImmich() {
  if (busy.value || !immich.trusted || !immich.address || !immich.models.length) return
  busy.value = 'immich'
  immichNote.value = null
  const save = verified.value
  try {
    const result = await aiApi.immich(save, { address: immich.address, installedModels: immich.models, protocol: immichProtocol, trustedOffline: true })
    if (result.protocolVersion !== immichProtocol) throw new Error(ui('识别服务返回的数据无效'))
    verified.value = !save
    immichNote.value = { text: save ? ui('已保存') : ui('连接成功') }
    if (save) await refreshAi()
  } catch (e) {
    verified.value = false
    immichNote.value = { text: (e as Error).message, error: true }
  } finally {
    busy.value = null
  }
}

// ---- 换用哪个服务 ----
/** mt、people：人物识别换成 MT Photos AI 或换回来；clip：搜图和文本识别换回 MyPhotoMap AI */
type Ask = 'mt' | 'people' | 'clip'
const asking = ref<Ask | null>(null)
const askError = ref('')
const askText: Record<Ask, () => string> = {
  mt: () => ui('会关闭 MyPhotoMap AI 的人物识别，恢复 MT Photos AI 已有的结果。你起的名字和手动整理过的内容都保留。'),
  people: () => ui('照片会用 MyPhotoMap AI 重新识别人物。识别完之前，原来的结果还能用。你起的名字和手动整理过的内容都保留。'),
  clip: () => ui('照片会用 MyPhotoMap AI 的模型重新识别。识别完之前，不能以文搜图和以图搜图，已经识别的文字和找相似还能用。'),
}
function ask(what: Ask) {
  askError.value = ''
  asking.value = what
}
async function change() {
  const what = asking.value
  if (!what || busy.value) return
  busy.value = 'switch'
  askError.value = ''
  try {
    if (what === 'clip') {
      await aiApi.automatic()
      await changeAi(aiApi.state())
    } else {
      if (what === 'mt' && (mtChanged.value || !service.value?.hasKey)) await storeMt()
      await changeAi(aiApi.provider(what === 'mt' ? 'mt' : 'ai'))
      void refreshStatus()
    }
    asking.value = null
  } catch (e) {
    askError.value = (e as Error).message
  } finally {
    busy.value = null
  }
}
</script>

<style scoped>
.compat {
  --p-text: var(--ui-text-highlighted);
  --p-line: var(--ui-border-accented);
  position: fixed;
  inset: 0;
  z-index: 1200;
}

.compat :deep(.ds-body) {
  scrollbar-gutter: stable;
  padding-bottom: 24px;
}

.close {
  position: absolute;
  top: 17px;
  right: 20px;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.close:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.close svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
}

form {
  padding: 14px 0;
  border-top: 1px solid var(--ui-border);
}

form:last-of-type {
  padding-bottom: 0;
}

h3 {
  display: flex;
  align-items: center;
  margin: 0 0 10px;
  font-size: var(--sd-fs-name);
  font-weight: 600;
}

h3 em {
  margin-left: auto;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-body);
  font-style: normal;
  font-weight: 400;
}

.field {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-bottom: 8px;
}

.field > span {
  flex: none;
  min-width: 44px;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-body);
}

fieldset.field {
  display: block;
  margin: 12px 0 0;
  padding: 0;
  border: 0;
}

legend {
  padding: 0;
  color: var(--ui-text-muted);
  font-size: var(--sd-fs-body);
}

.check {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
  font-size: var(--sd-fs-body);
  overflow-wrap: anywhere;
}

.check input {
  accent-color: var(--sg-accent);
}

footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 10px;
}

footer .desc {
  flex: 1;
  margin: 0;
}
</style>

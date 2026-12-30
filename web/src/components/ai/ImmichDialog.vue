<template>
  <DialogShell title="Immich ML 4.0.1" :width="500" :busy="busy" class="immich" @close="emit('close')">
    <label>{{ ui('本机地址') }}
      <input v-model.trim="address" type="text" inputmode="url" autocomplete="off" :disabled="busy" spellcheck="false" />
    </label>
    <fieldset :disabled="busy">
      <legend>{{ ui('已安装模型') }}</legend>
      <label v-for="name in support.supportedModels" :key="name">
        <input v-model="installedModels" type="checkbox" :value="name" />{{ name }}
      </label>
    </fieldset>
    <label><input v-model="trusted" type="checkbox" :disabled="busy" />{{ ui('确认服务可信，已离线安装所选模型') }}</label>
    <p>{{ ui('仅用于搜图和照片文字。测试连接使用合成样片。') }}</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <template #footer>
      <button type="button" class="ds-btn" :disabled="busy" :aria-label="ui('取消')" @click="emit('close')">{{ ui('取消') }}</button>
      <button v-if="trusted && installedModels.length && address" type="button" class="ds-btn primary" :aria-label="submit" :disabled="busy" @click="connect">{{ submit }}</button>
    </template>
  </DialogShell>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ui } from '../../composables/uiText'
import { aiApi, immichProtocol, type AiState } from '../../utils/aiApi'
import DialogShell from '../album/DialogShell.vue'

const props = defineProps<{ support: NonNullable<AiState['immich']>; address: string }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const address = ref(props.support.installedModels?.length ? props.address : '')
const installedModels = ref([...(props.support.installedModels ?? [])])
const trusted = ref(false)
const verified = ref(false)
const busy = ref(false)
const error = ref('')
const submit = computed(() => verified.value ? ui('保存连接') : ui('测试连接'))
watch([address, installedModels, trusted], () => {
  verified.value = false
  error.value = ''
})
async function connect() {
  if (busy.value || !trusted.value || !address.value || !installedModels.value.length) return
  busy.value = true
  error.value = ''
  const save = verified.value
  try {
    const result = await aiApi.immich(save, {
      address: address.value, installedModels: installedModels.value, protocol: immichProtocol, trustedOffline: true,
    })
    if (result.protocolVersion !== immichProtocol) throw new Error(ui('识别服务返回的数据无效'))
    if (save) emit('saved')
    else verified.value = true
  } catch (e) {
    error.value = (e as Error).message
    verified.value = false
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.immich {
  --p-text: var(--ui-text-highlighted);
  --p-line: var(--ui-border-accented);
  position: fixed;
  inset: 0;
  z-index: 1200;
}
.immich :deep(.ds-body) { scrollbar-gutter: stable; }
label { display: flex; align-items: center; gap: 10px; min-height: 36px; overflow-wrap: anywhere; }
input[type=text] { flex: 1; min-width: 0; border: 1px solid var(--p-line); border-radius: 8px; padding: 6px; }
input[type=checkbox] { accent-color: var(--sg-accent); }
fieldset { margin: 18px 0; }
p, legend { font-size: var(--sd-fs-body); color: var(--ui-text-muted); }
.error { color: var(--lib-danger); }
</style>

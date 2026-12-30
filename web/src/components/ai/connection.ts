import { computed, ref } from 'vue'
import { aiState, changeAi } from '../../composables/ai'
import { ui } from '../../composables/uiText'
import { showResult } from '../../composables/useNotice'
import { displayError } from '../../locales/errors'
import { aiApi, type AiState } from '../../utils/aiApi'
import { usingImmich } from './models'

/** 和识别服务的连接：有没有连上、哪里出错、重新检测。设置和图库页共用 */
export function useAiConnection() {
  const immich = computed(() => usingImmich(aiState.value))
  const service = computed(() => immich.value ? 'Immich ML' : 'MyPhotoMap AI')
  const fault = computed(() => aiState.value?.failure && aiState.value.failure.code !== 'offline' ? displayError(aiState.value.failure.message) : '')
  const offline = computed(() => !!aiState.value && !aiState.value.connected && !fault.value)
  const checking = ref(false)
  const checkError = ref('')
  async function check() {
    if (checking.value) return
    checking.value = true
    checkError.value = ''
    try {
      await changeAi(aiApi.refresh())
      // 以前手动填过的地址连不上时，重新找本机的 MyPhotoMap AI
      if (!aiState.value!.connected && aiState.value!.source === 'manual' && !immich.value) {
        await aiApi.automatic().then(() => changeAi(aiApi.state()), () => {})
      }
    } catch (e) {
      checkError.value = (e as Error).message
    } finally {
      checking.value = false
    }
  }
  return { immich, service, fault, offline, checking, checkError, check }
}

/** 开关、暂停、重试这类点一下就做的操作。做完返回 true，失败时弹出原因 */
export async function actAi(work: () => Promise<AiState>): Promise<boolean> {
  try {
    await changeAi(work())
    return true
  } catch (e) {
    showResult(ui('修改失败：{0}', displayError((e as Error).message)), true)
    return false
  }
}

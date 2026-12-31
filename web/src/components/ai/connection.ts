import { computed, ref } from 'vue'
import { aiState, changeAi } from '../../composables/ai'
import { ui } from '../../composables/uiText'
import { showResult } from '../../composables/useNotice'
import { displayError } from '../../locales/errors'
import { aiApi, type AiState } from '../../utils/aiApi'
import { usingImmich } from './models'

const serviceName = (state: AiState | undefined) => usingImmich(state) ? 'Immich ML' : 'MyPhotoMap AI'
const faultOf = (state: AiState | undefined) => state?.failure && state.failure.code !== 'offline' ? displayError(state.failure.message) : ''
/** 识别服务现在用不了的原因：正在连接、没有连接或具体的错误。能用时为空 */
export function linkProblem(state = aiState.value): string {
  if (!state) return ''
  return state.connecting ? ui('正在连接 {0}', serviceName(state)) : faultOf(state) || (state.connected ? '' : ui('没有连接 {0}', serviceName(state)))
}

/** 和识别服务的连接：有没有连上、哪里出错、重新检测。设置和图库页共用 */
export function useAiConnection() {
  const immich = computed(() => usingImmich(aiState.value))
  const service = computed(() => serviceName(aiState.value))
  const fault = computed(() => faultOf(aiState.value))
  const connecting = computed(() => !!aiState.value?.connecting)
  const offline = computed(() => !!aiState.value && !aiState.value.connected && !connecting.value && !fault.value)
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
  return { immich, service, fault, connecting, offline, checking, checkError, check }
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

import { ui } from './uiText'
/**
 * 扫描线程数的全局共享状态：设置页、添加图库确认页、重新扫描内联面板、批量重新扫描共用同一份。
 * HEIC 同时解码数一起放在这里：它不超过扫描线程数，只在设置页调。
 * 读取与保存走 /api/config/scan-threads（后端持久化在 settings 表）。
 */
import { computed, ref } from 'vue'

export interface ScanThreadsState {
  threadCount: number
  defaultThreads: number
  physicalCores: number
  logicalCores: number
  maxThreads: number
  heicDecodeChoice?: number
  heicMemoryGb?: number[]
}

const threadCount = ref(4)
const defaultThreads = ref(4)
const physicalCores = ref(4)
const logicalCores = ref(4)
const maxThreads = ref(4)
// 用户选的 HEIC 同时解码数；扫描线程调低时实际用的跟着降，调回来就恢复
const heicChoice = ref(1)
let savedHeicChoice = 1
const heicMemoryGb = ref<number[]>([])
const heicSaving = ref(false)
const heicError = ref('')
const heicDecodes = computed({
  get: () => Math.min(heicChoice.value, threadCount.value),
  // 拖到头又停在原处的不算改过
  set: (v: number) => { if (v !== heicDecodes.value) heicChoice.value = v },
})
const loaded = ref(false)
const saving = ref(false)
const error = ref('')

let inflight: Promise<ScanThreadsState> | null = null

function apply(data: Partial<ScanThreadsState>) {
  const max = Math.max(1, Math.round(Number(data.maxThreads ?? data.logicalCores ?? maxThreads.value) || 4))
  const phys = Math.max(1, Math.round(Number(data.physicalCores ?? physicalCores.value) || 4))
  const logi = Math.max(1, Math.round(Number(data.logicalCores ?? max) || max))
  const def = Math.max(1, Math.min(max, Math.round(Number(data.defaultThreads ?? phys) || phys)))
  const cur = Math.max(1, Math.min(max, Math.round(Number(data.threadCount ?? def) || def)))
  maxThreads.value = max
  physicalCores.value = phys
  logicalCores.value = logi
  defaultThreads.value = def
  threadCount.value = cur
  if (data.heicDecodeChoice) heicChoice.value = savedHeicChoice = data.heicDecodeChoice
  if (data.heicMemoryGb) heicMemoryGb.value = data.heicMemoryGb
}

export function clampThreadCount(value: number): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return defaultThreads.value
  return Math.max(1, Math.min(maxThreads.value, n))
}

export async function loadScanThreads(force = false): Promise<ScanThreadsState> {
  if (loaded.value && !force) {
    return {
      threadCount: threadCount.value,
      defaultThreads: defaultThreads.value,
      physicalCores: physicalCores.value,
      logicalCores: logicalCores.value,
      maxThreads: maxThreads.value,
    }
  }
  if (inflight && !force) return inflight

  inflight = (async () => {
    try {
      const res = await fetch('/api/config/scan-threads')
      if (!res.ok) {
        // 兼容旧后端（若预览连到尚未重启的后端，退回 /api/scan/cpu-info）
        if (res.status === 404) {
          const fallback = await fetch('/api/scan/cpu-info')
          if (fallback.ok) {
            const cpu = await fallback.json()
            const logi = Math.max(1, Number(cpu.logicalCores) || Number(cpu.physicalCores) || 4)
            const phys = Math.max(1, Number(cpu.physicalCores) || 4)
            apply({
              threadCount: phys,
              defaultThreads: phys,
              physicalCores: phys,
              logicalCores: logi,
              maxThreads: logi,
            })
            error.value = ''
            loaded.value = true
          }
        } else {
          throw new Error(`HTTP ${res.status}`)
        }
      } else {
        const data = (await res.json()) as Partial<ScanThreadsState>
        apply(data)
        error.value = ''
        loaded.value = true
      }
    } catch (e: any) {
      error.value = ui('读取失败：{0}', e?.message || e)
    } finally {
      inflight = null
    }
    return {
      threadCount: threadCount.value,
      defaultThreads: defaultThreads.value,
      physicalCores: physicalCores.value,
      logicalCores: logicalCores.value,
      maxThreads: maxThreads.value,
    }
  })()

  return inflight
}

export async function saveScanThreads(value: number): Promise<number> {
  const next = clampThreadCount(value)
  threadCount.value = next
  saving.value = true
  error.value = ''
  try {
    const res = await fetch('/api/config/scan-threads', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadCount: next }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    apply(data)
    loaded.value = true
    return threadCount.value
  } catch (e: any) {
    error.value = ui('保存失败：{0}', e?.message || e)
    throw e
  } finally {
    saving.value = false
  }
}

/** 保存 HEIC 同时解码数；没有真的改动时不存，默认值就还是默认值 */
export async function saveHeicDecodes(): Promise<void> {
  if (heicChoice.value === savedHeicChoice) return
  heicSaving.value = true
  heicError.value = ''
  try {
    const res = await fetch('/api/config/scan-threads', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ heicDecodeChoice: heicChoice.value }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
    apply(data)
  } catch (e: any) {
    heicChoice.value = savedHeicChoice
    heicError.value = ui('保存失败：{0}', e?.message || e)
  } finally {
    heicSaving.value = false
  }
}

export function useScanThreads() {
  return {
    heicDecodes,
    heicMemoryGb,
    heicSaving,
    heicError,
    saveHeicDecodes,
    threadCount,
    defaultThreads,
    physicalCores,
    logicalCores,
    maxThreads,
    loaded,
    saving,
    error,
    loadScanThreads,
    saveScanThreads,
  }
}

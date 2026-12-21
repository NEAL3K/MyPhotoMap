/**
 * 扫描线程数的全局共享状态：设置页、添加图库确认页、重新扫描内联面板、批量重新扫描共用同一份。
 * 读取与保存走 /api/config/scan-threads（后端持久化在 settings 表）。
 */
import { ref } from 'vue'

export interface ScanThreadsState {
  threadCount: number
  defaultThreads: number
  physicalCores: number
  logicalCores: number
  maxThreads: number
}

const threadCount = ref(4)
const defaultThreads = ref(4)
const physicalCores = ref(4)
const logicalCores = ref(4)
const maxThreads = ref(4)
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
      error.value = `读取失败：${e?.message || e}`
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
    error.value = `保存失败：${e?.message || e}`
    throw e
  } finally {
    saving.value = false
  }
}

export function useScanThreads() {
  return {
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

import { ui } from '../../composables/uiText'
import type { SettingChange } from './graphWires'
import { formatBytes, formatSize } from './types'

/**
 * 改成按需会让超出缓存上限的预览立刻被删，撤销找不回来，所以界面要先问过。
 * 清理多少由服务端按实际清理的同一套计算给出，这里只决定要不要问、怎么写。
 */

export type EvictionEstimate = { evicted: number; freedBytes: number; limitBytes: number }

type PreviewChange = Extract<SettingChange, { kind: 'preview-mode' }>

export const previewChangesOf = (changes: SettingChange[]) =>
  changes.filter((c): c is PreviewChange => c.kind === 'preview-mode')

/** 只有把图库改成按需才可能触发清理 */
export const mayEvict = (changes: SettingChange[]) => previewChangesOf(changes).some((c) => c.mode === 'on-demand')

/**
 * 改成按需的放到最后执行：服务端一改成按需就按当时的状态清理，
 * 同一批里要离开按需的图库得先离开，实际清理才和预估一致。
 */
export function orderForExecution(changes: SettingChange[]): SettingChange[] {
  const isOnDemand = (c: SettingChange) => c.kind === 'preview-mode' && c.mode === 'on-demand'
  return [...changes.filter((c) => !isOnDemand(c)), ...changes.filter(isOnDemand)]
}

export type EvictionCopy = { title: string; body: string }

/** 不会清理返回 null（直接切换，不弹框） */
export function evictionCopy(e: EvictionEstimate): EvictionCopy | null {
  if (e.evicted <= 0) return null
  return {
    title: ui('改成按需后将清理约 {0} 高像素预览', formatBytes(e.freedBytes)),
    body: ui('按需缓存上限是 {0}，所有按需图库共用；会先清掉最久没看的 {1} 张。原图不受影响。', formatSize(e.limitBytes), e.evicted.toLocaleString()),
  }
}

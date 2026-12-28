import { inject, onScopeDispose, provide, ref, watch, type InjectionKey } from 'vue'

// 查看器和它打开的地点窗口共用一次写入资格。恢复可写后也不能接收上一轮的回执。
// 不取消已发给服务端的请求，只让旧回执和旧撤销失效。
const key: InjectionKey<() => AbortSignal | undefined> = Symbol('viewerPlaceWrites')

export function placeWriteSignal(blocked: () => boolean) {
  let controller = new AbortController()
  watch(blocked, (value) => {
    if (value) controller.abort()
    else if (controller.signal.aborted) controller = new AbortController()
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => controller.abort())
  return () => controller.signal
}

// 临时只读只作废写入和撤销。只有换图、照片失效或退出查看器才结束当前编辑。
export function viewerPlaceEditor(blocked: () => boolean, photoId: () => string | undefined) {
  const open = ref(false)
  watch(photoId, () => { open.value = false })
  return { open, signal: placeWriteSignal(blocked) }
}

export function provideViewerPlaceWrites(blocked: () => boolean, photoId: () => string | undefined) {
  const editor = viewerPlaceEditor(blocked, photoId)
  provide(key, editor.signal)
  return editor
}

// 从设置独立打开的地点窗口自行加载数据，不继承查看器的只读状态。
export const usePlaceWrites = () => inject(key, () => undefined)

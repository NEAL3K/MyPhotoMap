import { inject, onScopeDispose, provide, watch, type InjectionKey } from 'vue'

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

export function provideViewerPlaceWrites(blocked: () => boolean) {
  const signal = placeWriteSignal(blocked)
  provide(key, signal)
  return signal
}

// 从设置独立打开的地点窗口自行加载数据，不继承查看器的只读状态。
export const usePlaceWrites = () => inject(key, () => undefined)

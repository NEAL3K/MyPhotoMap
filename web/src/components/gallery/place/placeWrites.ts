import { inject, onScopeDispose, provide, ref, shallowRef, watch, type InjectionKey } from 'vue'

// 查看器和它打开的地点窗口共用一次写入资格。恢复可写后也不能接收上一轮的回执。
// 不取消已发给服务端的请求，只让旧回执和旧撤销失效。
const key: InjectionKey<ReturnType<typeof viewerPlaceEditor>> = Symbol('viewerPlaceWrites')
const paused = AbortSignal.abort()

export function placeWriteSignal(invalid: () => boolean, photoId: () => string | undefined = () => undefined) {
  const controller = shallowRef(new AbortController())
  watch([invalid, photoId], ([invalidated]) => {
    controller.value.abort()
    const next = new AbortController()
    if (invalidated) next.abort()
    controller.value = next
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => controller.value.abort())
  return () => controller.value.signal
}

// 同库重读只暂停新操作，读失败或照片身份变化才作废在途回执和撤销。
export function viewerPlaceEditor(invalid: () => boolean, photoId: () => string | undefined, blocked = invalid) {
  const open = ref(false)
  watch(photoId, () => { open.value = false })
  const signal = placeWriteSignal(() => !photoId() || invalid(), photoId)
  return { open, signal, start: () => blocked() ? paused : signal() }
}

export function provideViewerPlaceWrites(...args: Parameters<typeof viewerPlaceEditor>) {
  const editor = viewerPlaceEditor(...args)
  provide(key, editor)
  return editor
}

// 从设置独立打开的地点窗口自行加载数据，不继承查看器的只读状态。
export const usePlaceWrites = () => inject(key, null)?.start ?? (() => undefined)
export const usePlaceReceipts = () => inject(key, null)?.signal ?? (() => undefined)

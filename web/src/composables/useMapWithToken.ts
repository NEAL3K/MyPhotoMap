import { nextTick, onBeforeUnmount, onMounted, watch, type Ref } from 'vue'

/** 密钥的读取状态，取自 mapboxToken.ts 的 useMapboxToken */
export interface MapTokenSource {
  token: Ref<string>
  loaded: Ref<boolean>
  loadMapboxToken: () => Promise<string>
}

/**
 * 地图跟着密钥创建和销毁：读到密钥时创建，更换时重建，清除或离开页面时销毁。
 * Mapbox 按创建次数计费，所以每种情况只有一处创建：挂载时密钥已经读过就直接创建；
 * 没读过只去读，读到后由下面的 watch 创建。create 不用自己先销毁旧的。
 */
export function useMapWithToken(source: MapTokenSource, create: (token: string) => void, destroy: () => void) {
  const { token, loaded, loadMapboxToken } = source
  let alive = true

  watch(token, async (next) => {
    destroy()
    if (!next) return
    // 密钥为空时地图容器是隐藏或不存在的：等界面更新完再创建，否则容器尺寸是 0
    await nextTick()
    if (alive && token.value === next) create(next)
  })

  onMounted(() => {
    if (!loaded.value) void loadMapboxToken()
    else if (token.value) create(token.value)
  })

  onBeforeUnmount(() => {
    alive = false
    destroy()
  })
}

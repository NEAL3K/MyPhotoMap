import type { InjectionKey, Ref } from 'vue'
import type { Photo } from '../../stores/photos'

/** 画册外壳给各页的东西 */
export const VIEW: InjectionKey<{
  /** 窄屏改成上下滚动，照片不限高 */
  flow: Ref<boolean>
  byId: Ref<Map<string, Photo>>
  /** 这一年的全部照片，按拍摄先后 */
  yearPhotos: Ref<Photo[]>
  /** 打开照片查看器：先看哪张、可以前后翻看哪些、从屏幕上哪个元素展开 */
  open: (id: string, list: Photo[], from: HTMLElement) => void
}> = Symbol('year-book')

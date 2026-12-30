import { inject, provide, type InjectionKey } from 'vue'

const key: InjectionKey<boolean> = Symbol('page-text')

/** 人物、选片夹、地点、图库页里挂到 body 上的东西（菜单、小窗口、问号）跟着页面放大：class 见 pageText.css */
export const usePageText = () => (inject(key, false) ? 'page-text' : '')
/** 页面设为 true；从页面里打开的大图有自己的字号，设为 false */
export const providePageText = (on: boolean) => provide(key, on)

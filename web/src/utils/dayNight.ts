// 日夜模式的规则：选项是什么、现在该用日间还是夜间。
// 这里不依赖 Vue 和浏览器环境，页面运行时（composables/colorMode.ts）、首屏脚本（vite.config.ts 注入）和测试共用。

/** 外观里的选项；system 是跟随系统，light / dark 是固定日间 / 夜间 */
export type DayNightSetting = 'system' | 'light' | 'dark'
/** 页面实际显示的是日间还是夜间 */
export type Mode = 'light' | 'dark'

export const DAY_NIGHT_STORAGE_KEY = 'color-mode'
/** 系统当前是深色时匹配 */
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)'

/** 没保存过或认不出的值一律按「跟随系统」 */
export function parseSetting(saved: unknown): DayNightSetting {
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

// 首屏脚本会用 toString() 把这个函数原样写进 index.html，
// 所以只能用参数和内置对象，不能引用外面的常量，里面也不要再定义函数
export function resolveDayNight(saved: unknown, systemDark: boolean): Mode {
  if (saved === 'light' || saved === 'dark') return saved
  return systemDark ? 'dark' : 'light'
}

/** 放在 <head> 最前面同步执行的脚本：页面画出第一帧之前就带上 dark 类，不会先闪另一种颜色 */
export function dayNightBootScript(): string {
  return `(function(){var s=null,d=false;`
    + `try{s=localStorage.getItem(${JSON.stringify(DAY_NIGHT_STORAGE_KEY)})}catch(e){}`
    + `try{d=matchMedia(${JSON.stringify(SYSTEM_DARK_QUERY)}).matches}catch(e){}`
    + `if((${resolveDayNight.toString()})(s,d)==='dark')document.documentElement.classList.add('dark')})()`
}

// 日夜模式的规则：选项是什么、现在该用日间还是夜间、下一次什么时候换。
// 这里不依赖 Vue 和浏览器环境，页面运行时（composables/colorMode.ts）、首屏脚本（vite.config.ts 注入）和测试共用。

/** 外观里的选项；light / dark 是固定日间 / 夜间 */
export type DayNightSetting = 'auto' | 'light' | 'dark'
/** 页面实际显示的是日间还是夜间 */
export type Mode = 'light' | 'dark'

export const DAY_NIGHT_STORAGE_KEY = 'color-mode'

/** 「自动」按电脑本地时间：[DAY_START_HOUR, NIGHT_START_HOUR) 为日间，其余为夜间。改时间点只改这两行 */
export const DAY_START_HOUR = 9
export const NIGHT_START_HOUR = 18

/** 没保存过或认不出的值一律按「自动」 */
export function parseSetting(saved: unknown): DayNightSetting {
  return saved === 'light' || saved === 'dark' ? saved : 'auto'
}

// 首屏脚本会用 toString() 把这个函数原样写进 index.html，
// 所以只能用参数和内置对象，不能引用外面的常量，里面也不要再定义函数
export function resolveDayNight(saved: unknown, hour: number, dayStart: number, nightStart: number): Mode {
  if (saved === 'light' || saved === 'dark') return saved
  return hour >= dayStart && hour < nightStart ? 'light' : 'dark'
}

export function modeAt(setting: DayNightSetting, now: Date): Mode {
  return resolveDayNight(setting, now.getHours(), DAY_START_HOUR, NIGHT_START_HOUR)
}

/** 距下一个日夜交界还有多少毫秒（本地时间，跨日、夏令时由 Date 处理） */
export function msUntilNextSwitch(now: Date): number {
  const at = (dayOffset: number, hour: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour).getTime()
  const next = [at(0, DAY_START_HOUR), at(0, NIGHT_START_HOUR), at(1, DAY_START_HOUR)]
    .find((t) => t > now.getTime())!
  return next - now.getTime()
}

/** 放在 <head> 最前面同步执行的脚本：页面画出第一帧之前就带上 dark 类，不会先闪日间色 */
export function dayNightBootScript(): string {
  return `(function(){var s=null;try{s=localStorage.getItem(${JSON.stringify(DAY_NIGHT_STORAGE_KEY)})}catch(e){}`
    + `if((${resolveDayNight.toString()})(s,new Date().getHours(),${DAY_START_HOUR},${NIGHT_START_HOUR})==='dark')`
    + `document.documentElement.classList.add('dark')})()`
}

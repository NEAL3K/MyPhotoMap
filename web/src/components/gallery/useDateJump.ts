import { inject, provide, type InjectionKey } from 'vue'

type DateJump = (date: string) => void
const KEY: InjectionKey<DateJump> = Symbol('date-jump')

/** 时间轴和热力图共用画廊页给的跳转 */
export function provideDateJump(jump: DateJump) {
    provide(KEY, jump)
}

export function useDateJump(): DateJump {
    return inject(KEY)!
}

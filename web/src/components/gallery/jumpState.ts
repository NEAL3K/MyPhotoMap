import { ref } from 'vue'

/** 时间轴程序化跳转/擦洗进行中：此时挂载的照片分组应直接显示，不播放入场动画 */
export const jumping = ref(false)

let timer: ReturnType<typeof setTimeout> | null = null

/** 开始跳转 */
export function beginJump() {
    if (timer) {
        clearTimeout(timer)
        timer = null
    }
    jumping.value = true
}

/** 结束跳转：延迟清除，因为 IntersectionObserver 回调与挂载可能稍晚到达 */
export function endJump(delay = 250) {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
        timer = null
        jumping.value = false
    }, delay)
}

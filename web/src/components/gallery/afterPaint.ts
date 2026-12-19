// 等一张 <img> 真正画到屏幕上，再返回。查看器用它决定什么时候把 loaded 置真、开始淡入。
//
// 只等 load 事件不够：几千万像素的原图在 load 之后还要解码、切块上传显存，画面卡住的那几百毫秒里淡入就已经开始播放，
// 淡入的头几帧全被吃掉。做法是：
// 1. img.decode()：在工作线程上把图片解码好（失败也继续，交给 <img> 自己显示时处理）
// 2. 再等两帧 requestAnimationFrame：第一帧把解码好的图提交给合成器，第二帧回调触发时上一帧已经画出
// 返回后调用方再改样式，淡入就是从一幅已经画好的图开始。
// （也可以用 Element Timing 取精确的 renderTime，但要给每个 <img> 加属性并监听 PerformanceObserver，
// 只有 Chromium 支持；decode() 加两帧在所有浏览器上行为一致，误差在一帧以内。）

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

export async function afterPaint(img: HTMLImageElement): Promise<void> {
    try {
        await img.decode()
    } catch {
        // 解码失败（或图片已被换掉）：不影响后续显示
    }
    await nextFrame()
    await nextFrame()
}

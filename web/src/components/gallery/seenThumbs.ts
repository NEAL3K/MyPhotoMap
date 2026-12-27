/**
 * 本次打开网页期间成功显示过的缩略图：照片 id → 当时的缩略图地址。
 * 分组滚远卸载、再滚回来时，据此跳过淡入。只存字符串，不持有图片元素，免得位图无法释放；
 * 刻意不用响应式，避免一张图加载完就重绘整组卡片
 */
const seen = new Map<string, string>()

/** 同一地址成功显示过才算看过；地址里的 ?v= 变了说明内容已更新，当作新图 */
export function isThumbSeen(id: string, url: string) {
    return seen.get(id) === url
}

export function markThumbSeen(id: string, url: string) {
    seen.set(id, url)
}

/** 加载失败的不算看过 */
export function forgetThumb(id: string) {
    seen.delete(id)
}

/** 对应一个实际的图片元素。只在新建时决定是否跳过淡入，加载结束不打断正在播放的动画。 */
export interface MountedThumb {
    id: string
    url: string | undefined
    seen: boolean
    ready: boolean
    failed: boolean
}

export function mountThumb(id: string, url: string | undefined, previous?: MountedThumb): MountedThumb {
    if (previous && previous.id === id && previous.url === url) return previous
    return { id, url, seen: !!url && isThumbSeen(id, url), ready: !url, failed: !url }
}

// 查看器原图预读：把原图整个读成 Blob 放在内存里，<img> 用它的 blob: 地址显示。
// 原图接口是 no-store（不进浏览器缓存），没有这一层时每次切回一张照片都要重新读几十 MB。
// 读完后再在后台解码一次（img.decode() 在工作线程上进行），切过去时 <img> 直接用解码好的位图，
// 不必再等约 0.15–0.4 秒的解码。只在内存里保留调用方指定的几张（当前与相邻），其余中止读取并释放，不落盘。

interface Entry {
    ctrl: AbortController
    // 读完后的地址：成功为 blob: 地址；读取失败时退回原地址，让 <img> 自己再试一次并走它的出错处理
    promise: Promise<string>
    src: string | null
    // 后台预解码用的图片对象；持有它，解码结果才不会马上被回收
    img: HTMLImageElement | null
}

export function useOriginalPreload() {
    const entries = new Map<string, Entry>()

    function release(url: string) {
        const e = entries.get(url)
        if (!e) return
        e.ctrl.abort()
        if (e.img) e.img.src = ''
        if (e.src?.startsWith('blob:')) URL.revokeObjectURL(e.src)
        entries.delete(url)
    }

    // 开始（或复用）读取一张原图
    function load(url: string | null | undefined): Promise<string> {
        if (!url) return Promise.resolve('')
        const hit = entries.get(url)
        if (hit) return hit.promise
        const ctrl = new AbortController()
        const entry: Entry = { ctrl, src: null, img: null, promise: Promise.resolve('') }
        entry.promise = fetch(url, { signal: ctrl.signal })
            .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`)
                return res.blob()
            })
            .then((blob) => URL.createObjectURL(blob))
            .catch(() => url)
            .then((src) => {
                // 读取期间已被释放：这份地址没人用，立即回收
                if (entries.get(url) !== entry) {
                    if (src.startsWith('blob:')) URL.revokeObjectURL(src)
                    return url
                }
                entry.src = src
                if (src.startsWith('blob:')) {
                    const img = new Image()
                    img.src = src
                    img.decode().catch(() => { /* 解码失败交给 <img> 自己显示时处理 */ })
                    entry.img = img
                }
                return src
            })
        entries.set(url, entry)
        return entry.promise
    }

    // 已读完的地址；还没读完或不在内存里为 null
    function ready(url: string): string | null {
        return entries.get(url)?.src ?? null
    }

    // 只保留这几张，其余释放
    function keep(urls: Array<string | null | undefined>) {
        const wanted = new Set(urls.filter((u): u is string => !!u))
        for (const url of [...entries.keys()]) if (!wanted.has(url)) release(url)
    }

    function clear() {
        for (const url of [...entries.keys()]) release(url)
    }

    return { load, ready, keep, clear }
}

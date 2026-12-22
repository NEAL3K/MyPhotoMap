import type { Photo } from '../stores/photos'

/** 拍摄时间戳；缺失或无法解析时排在最后（Infinity），相同时间保持原有顺序 */
function takenTime(p: Photo): number {
    if (!p.dateTaken) return Infinity
    const t = new Date(p.dateTaken).getTime()
    return isNaN(t) ? Infinity : t
}

/** 日期标签的写法：有地点时接在日期后面，如「7日 · 卡尔顿」 */
export function withPlace(date: string, place: string): string {
    return place ? `${date} · ${place}` : date
}

/**
 * 画廊日期标签里的地点部分（不含日期与分隔符）；当天没有任何地名时返回 ''。
 *
 * 只看有 locationName 的照片：
 * 1. 只有一个不同的地名 → 就用它；
 * 2. 有多个不同的地名 → 退到城市：取这些照片里不同的 city，按各城市最早一张的拍摄时间排序
 *    （与画廊的正序/倒序无关），用「 · 」连接；
 * 3. 多个地名但一个城市都没有 → 取覆盖照片最多的地名，并列时取最早拍摄的。
 */
export function dayPlaceLabel(photos: Photo[]): string {
    // 单趟：收集不同的地名及其照片数；绝大多数日子没有地名或只有一个，走不到后面的排序
    const nameCount = new Map<string, number>()
    let named = 0
    for (const p of photos) {
        const name = p.locationName?.trim()
        if (!name) continue
        nameCount.set(name, (nameCount.get(name) ?? 0) + 1)
        named++
    }
    if (named === 0) return ''
    if (nameCount.size === 1) return nameCount.keys().next().value as string

    // 多个地名：每个城市/地名记下最早拍摄时间与（并列时的）出现先后，Map 的插入顺序即出现先后
    const cityFirst = new Map<string, number>()
    const nameFirst = new Map<string, number>()
    for (const p of photos) {
        const name = p.locationName?.trim()
        if (!name) continue
        const t = takenTime(p)
        const nf = nameFirst.get(name)
        if (nf === undefined || t < nf) nameFirst.set(name, t)
        const city = p.city?.trim()
        if (city) {
            const cf = cityFirst.get(city)
            if (cf === undefined || t < cf) cityFirst.set(city, t)
        }
    }

    if (cityFirst.size > 0) {
        // Array.prototype.sort 是稳定排序，时间相同的城市保持先出现的在前
        return [...cityFirst.entries()].sort((a, b) => a[1] - b[1]).map(([c]) => c).join(' · ')
    }

    // 没有任何城市：覆盖照片最多的地名，并列取最早拍摄（再并列取先出现的）
    let best = ''
    let bestCount = -1
    let bestTime = Infinity
    for (const [name, count] of nameCount) {
        const t = nameFirst.get(name)!
        if (count > bestCount || (count === bestCount && t < bestTime)) {
            best = name
            bestCount = count
            bestTime = t
        }
    }
    return best
}

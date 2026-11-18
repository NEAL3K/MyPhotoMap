import type { Photo, SequenceKind } from '../stores/photos'

/** 一组连拍 / 包围曝光：members 按拍摄顺序，第一张就是封面 */
export interface SequenceInfo {
    id: string
    kind: SequenceKind
    members: Photo[]
}

/** 画廊里的一张卡片：单张照片，或一组连拍 / 包围的封面 */
export interface PhotoCard {
    photo: Photo             // 单张照片，或这组的封面
    seq: SequenceInfo | null // 非空表示这是一组
}

/** 日级别分组 */
export interface DayGroup {
    date: string      // e.g. "29"
    fullDate: string  // e.g. "2024-12-29" 用于排序和定位
    photos: Photo[]   // 当天全部照片（张数、地点、热力图等按张统计）
    cards: PhotoCard[] // 瀑布流里的卡片：一组连拍 / 包围只占一张
}

/**
 * 按服务端写入的组 id 收集连拍 / 包围曝光组：成员按拍摄顺序（组内序号，缺失时按拍摄时间）。
 * 只有一张的「组」不算（例如另一部分成员没被载入时）
 */
export function buildSequences(photos: Photo[]): Map<string, SequenceInfo> {
    const map = new Map<string, SequenceInfo>()
    for (const p of photos) {
        if (!p.seqGroupId || !p.seqKind) continue
        let s = map.get(p.seqGroupId)
        if (!s) {
            s = { id: p.seqGroupId, kind: p.seqKind, members: [] }
            map.set(p.seqGroupId, s)
        }
        s.members.push(p)
    }
    for (const [id, s] of map) {
        if (s.members.length < 2) {
            map.delete(id)
            continue
        }
        s.members.sort((a, b) => {
            if (a.seqIndex != null && b.seqIndex != null && a.seqIndex !== b.seqIndex) return a.seqIndex - b.seqIndex
            const ta = a.dateTaken ? new Date(a.dateTaken).getTime() : 0
            const tb = b.dateTaken ? new Date(b.dateTaken).getTime() : 0
            return ta - tb
        })
    }
    return map
}

/** 月级别分组 */
export interface MonthGroup {
    month: string      // e.g. "12"
    fullMonth: string  // e.g. "2024-12" 用于排序和定位
    label: string      // e.g. "12月"
    days: DayGroup[]
    photoCount: number
}

/** 年级别分组 */
export interface YearGroup {
    year: string       // e.g. "2024" 或 "未知日期"
    label: string      // e.g. "2024年" 或 "未知日期"
    months: MonthGroup[]
    photoCount: number
}

/**
 * 将照片按 年 > 月 > 日 层级分组
 * @param photos 照片数组
 * @param sortAscending 是否按时间正序排列每天的照片，默认 false（倒序）
 * @returns 按年分组的嵌套结构，时间倒序排列
 */
export function groupPhotosByDate(photos: Photo[], sortAscending: boolean = false): YearGroup[] {
    // const start = performance.now() // 获取高精度开始时间

    const sequences = buildSequences(photos)

    // 用于临时存储的 Map 结构
    const yearMap = new Map<string, Map<string, Map<string, Photo[]>>>()

    for (const photo of photos) {
        let year: string
        let month: string
        let day: string
        let fullDate: string
        let fullMonth: string

        if (photo.dateTaken) {
            const d = new Date(photo.dateTaken)
            if (!isNaN(d.getTime())) {
                year = String(d.getFullYear())
                // 格式化为 YYYY-MM-DD 和 MM（带前导零）可以保证 字符串排序 与 时间排序 一致。
                // getMonth()返回的月份是从 0 开始的，所以需要加 1
                month = String(d.getMonth() + 1).padStart(2, '0')
                day = String(d.getDate()).padStart(2, '0')
                fullMonth = `${year}-${month}`
                fullDate = `${fullMonth}-${day}`
            } else {
                year = '未知日期'
                month = '00'
                day = '00'
                fullMonth = '未知日期-00'
                fullDate = '未知日期-00-00'
            }
        } else {
            year = '未知日期'
            month = '00'
            day = '00'
            fullMonth = '未知日期-00'
            fullDate = '未知日期-00-00'
        }

        if (!yearMap.has(year)) {
            yearMap.set(year, new Map())
        }
        const monthMap = yearMap.get(year)!

        if (!monthMap.has(fullMonth)) {
            monthMap.set(fullMonth, new Map())
        }
        const dayMap = monthMap.get(fullMonth)!

        if (!dayMap.has(fullDate)) {
            dayMap.set(fullDate, [])
        }
        dayMap.get(fullDate)!.push(photo)
    }

    // 转换为数组结构
    const result: YearGroup[] = []

    for (const [year, monthMap] of yearMap) {
        const months: MonthGroup[] = []
        let yearPhotoCount = 0

        for (const [fullMonth, dayMap] of monthMap) {
            const days: DayGroup[] = []
            let monthPhotoCount = 0

            for (const [fullDate, photoList] of dayMap) {
                // 对每天的照片按时间排列（正序或倒序）
                photoList.sort((a, b) => {
                    const ta = a.dateTaken ? new Date(a.dateTaken).getTime() : 0
                    const tb = b.dateTaken ? new Date(b.dateTaken).getTime() : 0
                    return sortAscending ? ta - tb : tb - ta
                })

                // 卡片：一组连拍 / 包围只在封面（组内拍摄最早的一张）所在的那天出现一次，成员不单独成卡
                const cards: PhotoCard[] = []
                for (const p of photoList) {
                    const seq = p.seqGroupId ? sequences.get(p.seqGroupId) : undefined
                    if (!seq) cards.push({ photo: p, seq: null })
                    else if (seq.members[0] === p) cards.push({ photo: p, seq })
                }

                const dayNum = fullDate.split('-')[2] || '00'
                days.push({
                    date: dayNum.replace(/^0/, ''), // 去掉前导零
                    fullDate,
                    photos: photoList,
                    cards,
                })
                monthPhotoCount += photoList.length
            }

            // 日期倒序
            days.sort((a, b) => b.fullDate.localeCompare(a.fullDate))

            const monthNum = fullMonth.split('-')[1] || '00'
            months.push({
                month: monthNum.replace(/^0/, ''),
                fullMonth,
                label: year === '未知日期' ? '未知' : `${parseInt(monthNum)}月`,
                days,
                photoCount: monthPhotoCount,
            })
            yearPhotoCount += monthPhotoCount
        }

        // 月份倒序
        months.sort((a, b) => b.fullMonth.localeCompare(a.fullMonth))

        result.push({
            year,
            label: year === '未知日期' ? '未知日期' : `${year}年`,
            months,
            photoCount: yearPhotoCount,
        })
    }

    // 年份倒序，但 "未知日期" 放最后
    result.sort((a, b) => {
        if (a.year === '未知日期') return 1
        if (b.year === '未知日期') return -1
        return b.year.localeCompare(a.year)
    })

    // const end = performance.now() // 获取高精度结束时间
    // console.log(`groupPhotosByDate: ${end - start}ms`)
    // console.log('average time:', (end - start) / photos.length)

    return result
}

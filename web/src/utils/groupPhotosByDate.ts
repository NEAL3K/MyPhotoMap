import type { Photo } from '../stores/photos'

/** 日级别分组 */
export interface DayGroup {
    date: string      // e.g. "29"
    fullDate: string  // e.g. "2024-12-29" 用于排序和定位
    photos: Photo[]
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

                const dayNum = fullDate.split('-')[2] || '00'
                days.push({
                    date: dayNum.replace(/^0/, ''), // 去掉前导零
                    fullDate,
                    photos: photoList,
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

import { ui, isEnglish } from '../composables/uiText'
/**
 * 拍摄参数的显示（查看器「拍摄参数」用）
 * 服务端存的是语言无关的值：文字类保留 exiftool 的英文原文，数值类统一单位；这里负责翻译与格式化。
 * 认不出的文字保留原文，不丢信息；返回空串表示这一项不显示。
 */

const lookup = (map: Record<string, string>, raw?: string | null): string => {
    if (!raw) return ''
    if (isEnglish.value) return raw.trim()
    return map[raw.trim().toLowerCase()] ?? raw.trim()
}

/** 曝光补偿：0 显示为 "0 EV"，其余按 0.1 档取整（三分之一档 0.33 / 0.67 显示为 0.3 / 0.7），负号用 − */
export function formatExposureComp(v?: number | null): string {
    if (v == null || !Number.isFinite(v)) return ''
    const r = Math.round(v * 10) / 10
    if (r === 0) return '0 EV'
    const abs = Math.abs(r)
    const text = Number.isInteger(abs) ? String(abs) : abs.toFixed(1)
    return `${r > 0 ? '+' : '−'}${text} EV`
}

const PROGRAMS: Record<string, string> = {
    manual: '手动',
    'program ae': '程序自动',
    program: '程序自动',
    'aperture-priority ae': '光圈优先',
    'shutter speed priority ae': '快门优先',
    auto: '自动',
    iauto: '智能自动',
    'creative (slow speed)': '创意程序',
    'action (high speed)': '动作程序',
    portrait: '人像场景',
    landscape: '风景场景',
    bulb: 'B 门',
}

export function formatExposureProgram(raw?: string | null): string {
    return lookup(PROGRAMS, raw)
}

const METERING: Record<string, string> = {
    'multi-segment': '多区测光',
    evaluative: '评价测光',
    'center-weighted average': '中央重点',
    spot: '点测光',
    'spot (standard)': '点测光（标准）',
    'spot (large)': '点测光（大）',
    average: '整体平均',
    partial: '局部测光',
    'multi-spot': '多点测光',
    'highlight weighted': '高光重点',
}

export function formatMetering(raw?: string | null): string {
    return lookup(METERING, raw)
}

const WHITE_BALANCE: Record<string, string> = {
    auto: '自动',
    'auto (ambience priority)': '自动（氛围优先）',
    'auto (white priority)': '自动（白色优先）',
    manual: '手动',
    daylight: '日光',
    sunny: '晴天',
    'fine weather': '晴天',
    cloudy: '阴天',
    shade: '阴影',
    tungsten: '钨丝灯',
    incandescent: '白炽灯',
    fluorescent: '荧光灯',
    flash: '闪光灯',
    underwater: '水下',
    kelvin: '色温',
    'color temperature/color filter': '色温 / 色彩滤镜',
}

/** 白平衡，有色温时追加，如 "自动 · 5200K" */
export function formatWhiteBalance(raw?: string | null, kelvin?: number | null): string {
    let name = lookup(WHITE_BALANCE, raw)
    // Custom / Custom 1 / Custom Setup 等统一成「自定义」
    if (!isEnglish.value && raw && /^custom/i.test(raw.trim()) && !WHITE_BALANCE[raw.trim().toLowerCase()]) {
        name = '自定义' + raw.trim().slice(6)
    }
    const k = kelvin != null && Number.isFinite(kelvin) ? `${Math.round(kelvin)}K` : ''
    return [name, k].filter(Boolean).join(' · ')
}

/**
 * 闪光灯：说明有没有闪，相机设为自动 / 强制时一并写出
 * 例：关闭、未闪光、自动 · 未闪光、已闪光、自动 · 已闪光、强制 · 已闪光
 */
export function formatFlash(raw?: string | null): string {
    if (!raw) return ''
    const s = raw.trim().toLowerCase()
    const notFired = /did not fire|no flash/.test(s)
    const fired = !notFired && /fired|return|^on\b/.test(s)
    const auto = /^auto/.test(s)
    const forced = /^on\b/.test(s)
    const off = /^off/.test(s)
    if (isEnglish.value) return fired || notFired ? raw.trim() : ''
    if (fired) return auto ? '自动 · 已闪光' : forced ? '强制 · 已闪光' : '已闪光'
    if (notFired) {
        if (off) return '关闭'
        return auto ? '自动 · 未闪光' : forced ? '强制 · 未闪光' : '未闪光'
    }
    return ''
}

/** 对焦距离（米）；'inf' 为无穷远 */
export function formatFocusDistance(v?: number | 'inf' | null): string {
    if (v === 'inf') return '∞'
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return ''
    const d = v < 10 ? Math.round(v * 100) / 100 : Math.round(v * 10) / 10
    return `${d} m`
}

export function formatStabilization(v?: boolean | null): string {
    return v == null ? '' : ui(v ? '开' : '关')
}

/** 创意外观：照相机写的风格名原样显示，不翻译（ST、VV2、Standard、Classic Chrome 等）；
 *  只去掉 Fuji 胶片模拟的 "F2/" 这类编号前缀；关闭不显示 */
export function formatCreativeStyle(raw?: string | null): string {
    if (!raw) return ''
    const s = raw.trim()
    if (!s || /^off$/i.test(s)) return ''
    return s.replace(/^F\d+[a-z]?\//i, '')
}

/** 快门计数：千分位分隔；0 或缺失不显示 */
export function formatShutterCount(n?: number | null): string {
    return n != null && Number.isFinite(n) && n > 0 ? n.toLocaleString('en-US') : ''
}

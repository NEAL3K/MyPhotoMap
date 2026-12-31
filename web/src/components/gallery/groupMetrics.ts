import type { Photo } from '../../stores/photos'

/** 卡片最小宽高比：过长的图片只显示开头部分 */
export const MIN_DISPLAY_RATIO = 1 / 3

export function rawRatio(p: Photo): number {
    return p.aspectRatio || (p.width && p.height ? p.width / p.height : 4 / 3)
}

export function photoRatio(p: Photo): number {
    return Math.max(MIN_DISPLAY_RATIO, rawRatio(p))
}

/** 显示时被裁剪的长图 */
export function isLongPhoto(p: Photo): boolean {
    return rawRatio(p) < MIN_DISPLAY_RATIO
}

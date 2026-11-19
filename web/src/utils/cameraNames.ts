import type { PhotoExif } from '../stores/photos'

/**
 * 相机显示名：Make + Model；部分厂商的 Model 已包含品牌名（比较时忽略大小写），
 * 此时只用 Model，避免品牌重复。缺一项时用另一项。
 */
export function cameraName(exif: PhotoExif) {
    return exif.Model && exif.Make && !exif.Model.toLowerCase().startsWith(exif.Make.toLowerCase())
        ? `${exif.Make} ${exif.Model}`
        : exif.Model || exif.Make
}

/** 镜头显示名：LensModel，缺失时用 LensMake */
export function lensName(exif: PhotoExif) {
    return exif.LensModel || exif.LensMake
}

/**
 * 缓存文件命名：统一由照片 id 推出，避免同名不同格式或路径转义后撞名，搬家也不用再改名。
 */
export const thumbFileName = (id: string) => `${id}.webp`
export const miniThumbFileName = (id: string) => `${id}.webp`
export const heicPreviewFileName = (id: string) => `${id}.jpg`
export const screenPreviewFileName = (id: string) => `${id}.jpg`

// ScanModal 共享类型定义

export type Step = 'input' | 'browse' | 'confirm'

/** 文件夹浏览目录项（与后端 /api/fs/dirs 一致） */
export interface FsDirItem {
    name: string
    path: string
}

/**
 * GET /api/fs/dirs 的返回结构
 * path 为 null 表示磁盘列表根视图（仅 Windows）；parent 为 null 表示没有上一级；
 * shortcuts 仅在根视图返回
 */
export interface FsDirsResponse {
    path: string | null
    parent: string | null
    entries: FsDirItem[]
    shortcuts?: FsDirItem[]
}

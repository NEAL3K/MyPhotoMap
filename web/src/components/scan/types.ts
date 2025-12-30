// ScanModal 共享类型定义

export type Step = 'input' | 'confirm' | 'scanning' | 'result'

export type CategoryType = 'added' | 'updated' | 'existingPhotos' | 'skippedFiles' | 'errors' | 'cleaned'

export interface CategoryConfig {
    label: string
    color: string
}

export interface ScanResult {
    added: number
    updated: number
    skippedFiles: number
    existingPhotos: number
    errors: number
    cleaned: number
}

export interface FileDetails {
    added: string[]
    updated: string[]
    existingPhotos: string[]
    skippedFiles: string[]
    errors: string[]
    cleaned: string[]
}

// 类别配置
export const categoryConfig: Record<CategoryType, CategoryConfig> = {
    added: { label: '新增照片', color: '#4ade80' },
    updated: { label: '更新照片', color: '#4ade80' },
    existingPhotos: { label: '已存在照片', color: '#60a5fa' },
    skippedFiles: { label: '跳过文件', color: '#9ca3af' },
    errors: { label: '错误文件', color: '#fb7185' },
    cleaned: { label: '清理失效图片', color: '#fbbf24' }
}

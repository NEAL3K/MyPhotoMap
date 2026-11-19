import type { SequenceKind } from '../stores/photos'

/** 连拍 / 包围曝光的类型名（画廊卡片角标与查看器共用） */
export const SEQ_LABELS: Record<SequenceKind, string> = {
    burst: '连拍',
    'exposure-bracket': '曝光包围',
    'focus-bracket': '对焦包围',
}

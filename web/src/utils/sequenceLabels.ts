import { ui } from '../composables/uiText'
import type { SequenceKind } from '../stores/photos'

/** 连拍 / 包围曝光的类型名（画廊卡片角标与查看器共用） */
export const SEQ_LABELS: Record<SequenceKind, string> = {
    get burst() { return ui('连拍') },
    get 'exposure-bracket'() { return ui('曝光包围') },
    get 'focus-bracket'() { return ui('对焦包围') },
}

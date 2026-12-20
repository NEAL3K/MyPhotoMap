/** 「带数量的多选列表」的行数据与共同规则（地点、器材等浮层共用，见 AgentDocs/UI.md「同类控件」） */
export type CheckState = 'checked' | 'mixed' | 'none'

export interface CheckRow {
  key: string
  label: string
  /** 名称后的次要说明（如地点组所在城市、时间段） */
  sub?: string
  count: number
  state: CheckState
  /** 树形缩进层级，从 0 起 */
  depth?: number
  hasChildren?: boolean
  open?: boolean
}

/** 0 张且未勾选：变灰、不可点。已勾选（含半选）的即使变成 0 张也保持可取消 */
export const isDimRow = (row: Pick<CheckRow, 'count' | 'state'>) => row.count === 0 && row.state === 'none'

/** 0 张且未勾选的排到后面，其余保持原顺序 */
export function zeroLast<T>(items: T[], pick: (item: T) => Pick<CheckRow, 'count' | 'state'>): T[] {
  const live: T[] = []
  const dead: T[] = []
  for (const it of items) (isDimRow(pick(it)) ? dead : live).push(it)
  return dead.length ? [...live, ...dead] : items
}

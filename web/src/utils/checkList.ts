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
  /** 可展开（行首显示展开箭头） */
  hasChildren?: boolean
  open?: boolean
  /** 点名字是「展开 / 打开」而不是勾选（勾选只通过复选框） */
  activate?: boolean
  /** 点名字会在另一列打开它的下级：行尾显示指向右列的箭头 */
  chevron?: boolean
  /** 已在另一列打开（与「已勾选」不同，用侧边标记表示） */
  opened?: boolean
  /** 搜索结果里显示在名字前的上级路径，如「Sony › 」 */
  pathPrefix?: string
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

/**
 * 地点显示哪个名字，只在这里定：
 * 默认顺序（按勾选范围整组改名或部分恢复时的例外见下方）：单张手动名 → 常用地点的名字 → 整组手动名 → 填地点时选中的地名 → 自动名 → 城市名。
 * 照片的最终地名由 places.ts 的 resolvePhotos 用它写进 photos.locationName，界面和命令行直接读那一列；
 * 显示常用地点的名字时，没有常用地点会显示的名字写进 photos.placeOriginalName，筛选两个名字都匹配。
 * 地点组的名字随地点组接口的 name 给出。参数是 SQL 里的表别名
 */

/** 地名来源；各级都为空 = null */
export type PlaceSource = 'photo' | 'favorite' | 'group' | 'filled' | 'auto' | 'city'

const text = (column: string) => `NULLIF(${column}, '')`
const OVERRIDE = (p: string) => text(`${p}.placeOverride`)
// 部分恢复自动时其他照片还要沿用组名；全选改名时已有的常用地点不能遮住新名字。
const GROUP_OVERRIDE = (p: string) => `CASE WHEN ${p}.placeNameMode IS NOT 'auto' THEN ${text('g.overrideName')} END`
const VISIBLE_FAVORITE = (p: string) => `CASE WHEN ${p}.placeNameMode IS NOT 'group' THEN ${p}.favoritePlaceId END`
const FAVORITE = (p: string) => `(SELECT f.name FROM favorite_places f WHERE f.id = ${VISIBLE_FAVORITE(p)})`

/** 照片用着的手写名字：单张改的、整组改的、没有 GPS 的照片填的，没有为 NULL；要先把地点组 LEFT JOIN 成 g */
export const HAND_NAME_SQL = (p: string) => `COALESCE(${OVERRIDE(p)}, ${GROUP_OVERRIDE(p)}, ${text(`${p}.manualName`)})`

/** 照片在没有单张手动名、不看常用地点时的名字；要先把地点组 LEFT JOIN 成 g（没有组时只剩填地点时的地名） */
const BASE_CHAIN = (p: string): [value: string, source: PlaceSource][] => [
  [GROUP_OVERRIDE(p), 'group'],
  [text(`${p}.manualName`), 'filled'],
  [text('g.autoName'), 'auto'],
  [text('g.city'), 'city'],
]
const BASE_NAME = (p: string) => `COALESCE(${BASE_CHAIN(p).map(([v]) => v).join(', ')})`

/** 不看常用地点时的实际名字。空字符串代表没有地名，不会与显示用的占位文字混淆。 */
export const ORIGINAL_SQL = (p: string) => `(SELECT COALESCE(${OVERRIDE(p)}, ${BASE_NAME(p)}, '')
  FROM (SELECT 1) LEFT JOIN place_groups g ON g.id = ${p}.placeGroupId)`

/** 照片的最终地名与原地名（子查询的两列）；p 是照片表别名。要先算好 favoritePlaceId */
export const PHOTO_PLACE_NAMES_SQL = (p: string) => `SELECT
  COALESCE(${OVERRIDE(p)}, ${FAVORITE(p)}, ${BASE_NAME(p)}),
  CASE WHEN ${OVERRIDE(p)} IS NULL AND ${VISIBLE_FAVORITE(p)} IS NOT NULL THEN NULLIF(${BASE_NAME(p)}, ${FAVORITE(p)}) END
  FROM (SELECT 1) LEFT JOIN place_groups g ON g.id = ${p}.placeGroupId`

/** 照片的地名来自哪一级；要先把地点组 LEFT JOIN 成 g */
export const PLACE_SOURCE_SQL = `(CASE
  WHEN ${OVERRIDE('p')} IS NOT NULL THEN 'photo'
  WHEN ${VISIBLE_FAVORITE('p')} IS NOT NULL THEN 'favorite'
${BASE_CHAIN('p').map(([v, s]) => `  WHEN ${v} IS NOT NULL THEN '${s}'`).join('\n')}
END)`

// 组内没有单独改名的照片：都落在同一个常用地点里才算整组是那里
const GROUP_FAVORITE = (g: string) => `(SELECT f.name FROM favorite_places f WHERE f.id = (
  SELECT CASE WHEN COUNT(*) = COUNT(${VISIBLE_FAVORITE('x')}) AND MIN(${VISIBLE_FAVORITE('x')}) = MAX(${VISIBLE_FAVORITE('x')}) THEN MIN(${VISIBLE_FAVORITE('x')}) END
  FROM photos x WHERE x.placeGroupId = ${g}.id AND ${OVERRIDE('x')} IS NULL))`
const GROUP_FILLED = (g: string) => `(SELECT CASE WHEN COUNT(*) = COUNT(${text('x.manualName')}) AND MIN(x.manualName) = MAX(x.manualName) THEN MIN(x.manualName) END
  FROM photos x WHERE x.placeGroupId = ${g}.id AND ${OVERRIDE('x')} IS NULL)`

// 纠偏可能把单独命名的照片移到一个新组。全组只有同一个单张名时用它做组名。
const UNANIMOUS = (g: string) => `(SELECT CASE WHEN COUNT(*) = COUNT(x.placeOverride) AND MIN(x.placeOverride) = MAX(x.placeOverride)
  THEN MIN(x.placeOverride) END FROM photos x WHERE x.placeGroupId = ${g}.id)`
const ACTIVE_GROUP_NAME = (g: string) => `CASE WHEN EXISTS (SELECT 1 FROM photos x WHERE x.placeGroupId = ${g}.id AND x.placeNameMode IS NOT 'auto')
  THEN ${text(`${g}.overrideName`)} END`

/** 地点组不看常用地点时的名字，都空为 NULL */
export const GROUP_BASE_NAME_SQL = (g: string) => `COALESCE(${UNANIMOUS(g)}, ${ACTIVE_GROUP_NAME(g)}, ${GROUP_FILLED(g)}, ${text(`${g}.autoName`)}, ${text(`${g}.city`)})`

/** 整组都在同一个常用地点里时它的名字，否则 NULL */
export const GROUP_FAVORITE_SQL = GROUP_FAVORITE

/** 地点组的名字，都空为 NULL */
export const GROUP_NAME_SQL = (g: string) => `COALESCE(${GROUP_FAVORITE(g)}, ${GROUP_BASE_NAME_SQL(g)})`

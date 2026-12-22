/**
 * 地点显示哪个名字，只在这里定：单张手动名 → 整组手动名 → 自动名 → 城市名。
 * 照片的最终地名由 places.ts 的 resolvePhotos 用它写进 photos.locationName，界面和命令行直接读那一列；
 * 地点组的名字随地点组接口的 name 给出。参数是 SQL 里的表别名
 */

/** 地名来源；没有地点组（无 GPS）、或各级都为空 = null */
export type PlaceSource = 'photo' | 'group' | 'auto' | 'city'

const GROUP_CHAIN: [column: string, source: PlaceSource][] = [
  ['overrideName', 'group'],
  ['autoName', 'auto'],
  ['city', 'city'],
]

/** 地点组的名字（整组手动 → 自动 → 城市），都空为 NULL */
export const GROUP_NAME_SQL = (g: string) => `COALESCE(${GROUP_CHAIN.map(([c]) => `NULLIF(${g}.${c}, '')`).join(', ')})`

/** 有地点组的照片的最终地名；p 是照片表别名 */
export const PHOTO_PLACE_NAME_SQL = (p: string) =>
  `COALESCE(NULLIF(${p}.placeOverride, ''), (SELECT ${GROUP_NAME_SQL('g')} FROM place_groups g WHERE g.id = ${p}.placeGroupId))`

/** 照片的地名来自哪一级；要先把地点组 LEFT JOIN 成 g */
export const PLACE_SOURCE_SQL = `(CASE
  WHEN p.placeGroupId IS NULL THEN NULL
  WHEN NULLIF(p.placeOverride, '') IS NOT NULL THEN 'photo'
${GROUP_CHAIN.map(([c, s]) => `  WHEN NULLIF(g.${c}, '') IS NOT NULL THEN '${s}'`).join('\n')}
END)`

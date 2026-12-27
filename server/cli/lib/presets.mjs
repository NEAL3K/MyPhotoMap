// 预设与自动建议的命令：photomap preset … / photomap album suggest …
// 参数的含义和校验都以服务端为准（server/src/services/presetParams.ts），这里只把命令行参数翻译成请求
import { api } from './client.mjs'
import { usageError } from './errors.mjs'
import { dateRange, describeFilter, keyValues, localDateTime, table } from './format.mjs'

// ---------- 预设参数 ----------

/** 预设参数的命令行写法：preset create / update 和 album suggest（临时覆盖）共用 */
export const PARAM_OPTIONS = {
  'min-days': { type: 'string', valueName: 'N', description: '至少几天（日期跨度，首尾都算），>= 1' },
  'max-days': { type: 'string', valueName: 'N|none', description: '至多几天；none = 不限' },
  'max-gap-days': { type: 'string', valueName: 'N', description: '相邻两个符合条件的日子之间最多空几天，>= 0' },
  'away-only': { type: 'boolean', description: '要求在常驻地以外' },
  'no-away-only': { type: 'boolean', description: '不要求在常驻地以外' },
  'max-spread': { type: 'string', valueName: '米|none', description: '照片都集中在多少米范围内（按地点组识别）；none = 不限制空间（按天识别）' },
  'dense-hours': { type: 'string', valueName: 'H|none', description: '时间密集度的窗口（小时）；none = 不检查，同时清掉 --dense-min-photos' },
  'dense-min-photos': { type: 'string', valueName: 'N|none', description: '窗口内至少拍了几张；none = 不检查，同时清掉 --dense-hours' },
  'min-photos': { type: 'string', valueName: 'N', description: '最少张数，>= 1' },
  'edited-only': { type: 'boolean', description: '只统计成片' },
  'no-edited-only': { type: 'boolean', description: '成片和直出都统计' },
  naming: { type: 'string', valueName: 'city_ym|venue_date', description: '命名方式：城市 + 年月，或场馆 + 日期' },
  'params-json': { type: 'string', valueName: 'JSON', description: '用 JSON 对象一次给出参数（字段：minDays maxDays maxGapDays awayOnly maxSpreadMeters denseWindowHours denseMinPhotos minPhotos editedOnly naming）；不能与上面的单项参数混用' },
}

const PARAM_FLAGS = Object.keys(PARAM_OPTIONS)
export const hasParamFlags = (values) => PARAM_FLAGS.some((k) => values[k] !== undefined)

function intOrNone(raw, flag, nullable) {
  if (raw === undefined) return undefined
  if (nullable && raw === 'none') return null
  if (!/^\d+$/.test(raw)) throw usageError(`${flag} 必须是非负整数${nullable ? '或 none' : ''}：${raw}`)
  return Number(raw)
}

function numOrNone(raw, flag) {
  if (raw === undefined) return undefined
  if (raw === 'none') return null
  if (!/^\d+(\.\d+)?$/.test(raw)) throw usageError(`${flag} 必须是正数或 none：${raw}`)
  return Number(raw)
}

function flagPair(values, on, off) {
  if (values[on] && values[off]) throw usageError(`--${on} 与 --${off} 不能同时使用`)
  if (values[on]) return true
  if (values[off]) return false
  return undefined
}

/** 命令行参数 → 部分预设参数；没有给任何参数返回 null。取值范围的细致校验交给服务端 */
export function buildParams(values) {
  if (!hasParamFlags(values)) return null
  if (values['params-json'] !== undefined) {
    const mixed = PARAM_FLAGS.filter((k) => k !== 'params-json' && values[k] !== undefined)
    if (mixed.length) throw usageError(`--params-json 不能与 ${mixed.map((k) => '--' + k).join('、')} 混用`)
    let parsed
    try {
      parsed = JSON.parse(values['params-json'])
    } catch (e) {
      throw usageError(`--params-json 不是合法的 JSON：${e.message}`)
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw usageError('--params-json 必须是 JSON 对象')
    return parsed
  }
  const p = {
    minDays: intOrNone(values['min-days'], '--min-days', false),
    maxDays: intOrNone(values['max-days'], '--max-days', true),
    maxGapDays: intOrNone(values['max-gap-days'], '--max-gap-days', false),
    awayOnly: flagPair(values, 'away-only', 'no-away-only'),
    maxSpreadMeters: numOrNone(values['max-spread'], '--max-spread'),
    denseWindowHours: numOrNone(values['dense-hours'], '--dense-hours'),
    denseMinPhotos: intOrNone(values['dense-min-photos'], '--dense-min-photos', true),
    minPhotos: intOrNone(values['min-photos'], '--min-photos', false),
    editedOnly: flagPair(values, 'edited-only', 'no-edited-only'),
    naming: values.naming,
  }
  // 时间密集度的两项成对出现：关掉其中一项就是关掉这项检查
  if (p.denseWindowHours === null && p.denseMinPhotos === undefined) p.denseMinPhotos = null
  if (p.denseMinPhotos === null && p.denseWindowHours === undefined) p.denseWindowHours = null
  return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined))
}

/** 参数的一句话描述 */
export function describeParams(p) {
  const parts = [`${p.minDays}${p.maxDays == null ? ' 天以上' : p.maxDays === p.minDays ? ' 天' : `–${p.maxDays} 天`}`, `最多空 ${p.maxGapDays} 天`]
  if (p.awayOnly) parts.push('在常驻地以外')
  if (p.maxSpreadMeters != null) parts.push(`集中在 ${p.maxSpreadMeters} 米内`)
  if (p.denseWindowHours != null) parts.push(`${p.denseWindowHours} 小时内至少 ${p.denseMinPhotos} 张`)
  parts.push(`至少 ${p.minPhotos} 张${p.editedOnly ? '成片' : ''}`)
  parts.push(p.naming === 'city_ym' ? '命名：城市 + 年月' : '命名：场馆 + 日期')
  return parts.join('，')
}

// ---------- 小工具 ----------

function expectPositionals(positionals, min, max, usage) {
  if (positionals.length < min) throw usageError(`缺少参数。用法：${usage}`)
  if (max != null && positionals.length > max) throw usageError(`多余的参数：${positionals.slice(max).join(' ')}。用法：${usage}`)
}

function presetId(raw) {
  if (!raw || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(raw)) throw usageError(`预设 id 不合法：${raw ?? '（缺少）'}（见 preset list）`)
  return raw
}

function draftId(raw) {
  if (!/^[0-9a-f]{10}$/.test(raw ?? '')) throw usageError(`草稿 id 必须是 10 位十六进制：${raw ?? '（缺少）'}（见 album suggest 的输出）`)
  return raw
}

const enc = encodeURIComponent

function presetDetail(p) {
  return keyValues([
    ['预设', `${p.id}「${p.name}」${p.builtin ? '（内置）' : ''}`],
    ['说明', p.description],
    ['状态', p.enabled ? '启用' : '停用'],
    ['参数', describeParams(p.params)],
    ...(p.builtin ? [['与默认值', p.modified ? `已修改（默认：${describeParams(p.defaultParams)}）` : '相同']] : []),
    ...(p.draftCount !== undefined ? [['当前建议', `${p.draftCount} 条`]] : []),
  ])
}

/** 建议的定位参数：--preset 和临时覆盖。confirm / merge / dismiss 需要与获取建议时一致 */
const LOCATE_OPTIONS = {
  preset: { type: 'string', valueName: '预设id', description: '只用这个预设（停用的也可以）；不写则用全部启用的预设' },
  ...PARAM_OPTIONS,
}

function locateBody(values) {
  const body = {}
  if (values.preset !== undefined) body.presetId = presetId(values.preset)
  const overrides = buildParams(values)
  if (overrides) {
    if (!body.presetId) throw usageError('临时覆盖参数需要同时用 --preset 指定预设')
    body.overrides = overrides
  }
  return body
}

const CREATE_NOTE = '必须给出全部参数：--min-days --max-days --max-gap-days --away-only/--no-away-only --max-spread --dense-hours --dense-min-photos --min-photos --edited-only/--no-edited-only --naming（或 --params-json）'

const LOCATE_NOTE = '获取建议时用了 --preset 或临时参数的，这里要带上同样的参数，草稿 id 才对得上（草稿每次实时计算，不保存）'

function draftsTable(drafts) {
  const anyDismissed = drafts.some((d) => d.dismissed)
  return table(drafts, [
    { title: '草稿 id', get: (d) => d.draftId },
    { title: '建议名', get: (d) => d.title },
    { title: '日期', get: (d) => dateRange(d.dateFrom, d.dateTo) },
    { title: '张数', get: (d) => d.photoCount, align: 'right' },
    { title: '成片', get: (d) => d.editedCount, align: 'right' },
    ...(anyDismissed ? [{ title: '状态', get: (d) => (d.dismissed ? '已忽略' : '') }] : []),
  ])
}

function draftDetail(d) {
  return keyValues([
    ['草稿', `${d.draftId}「${d.title}」`],
    ['日期', dateRange(d.dateFrom, d.dateTo)],
    ['识别依据', d.reason],
    ['筛选条件', describeFilter(d.suggestedFilter)],
    ['张数', `${d.photoCount} 张（成片 ${d.editedCount} 张）`],
  ])
}

// ---------- 命令 ----------

export const PRESET_COMMANDS = [
  {
    name: 'preset list',
    summary: '列出全部预设（内置的在前）；--with-count 同时给出每个预设现在能找到几条建议',
    usage: 'photomap preset list [--with-count]',
    options: { 'with-count': { type: 'boolean', description: '附带每个预设当前的建议条数（已隐藏的不算），会实际跑一遍识别' } },
    examples: [{ command: 'photomap preset list --with-count --pretty', description: '' }],
    output: '[{ id, name, description, builtin, enabled, params, defaultParams, modified, createdAt, updatedAt, draftCount? }]',
    async run({ positionals, values }) {
      expectPositionals(positionals, 0, 0, 'photomap preset list [--with-count]')
      const list = await api('GET', `/api/presets${values['with-count'] ? '?withCount=1' : ''}`)
      return {
        data: list,
        text: () =>
          table(list, [
            { title: 'id', get: (p) => p.id },
            { title: '名称', get: (p) => p.name + (p.builtin ? '（内置）' : '') },
            { title: '状态', get: (p) => (p.enabled ? '启用' : '停用') + (p.modified ? ' · 已改参数' : '') },
            ...(values['with-count'] ? [{ title: '建议', get: (p) => p.draftCount, align: 'right' }] : []),
            { title: '参数', get: (p) => describeParams(p.params) },
          ]),
      }
    },
  },

  {
    name: 'preset show',
    summary: '查看一个预设的参数',
    usage: 'photomap preset show <预设id>',
    positionals: [{ name: '预设id', required: true, description: '如 trip、event，或自定义预设的 id' }],
    options: {},
    examples: [{ command: 'photomap preset show trip --pretty', description: '' }],
    output: '{ id, name, description, builtin, enabled, params, defaultParams, modified, … }',
    async run({ positionals }) {
      expectPositionals(positionals, 1, 1, 'photomap preset show <预设id>')
      const p = await api('GET', `/api/presets/${enc(presetId(positionals[0]))}`)
      return { data: p, text: () => presetDetail(p) }
    },
  },

  {
    name: 'preset create',
    summary: '新建自定义预设（必须给全每一项参数；想在已有预设上改，用 preset duplicate 再 update 更方便）',
    usage: 'photomap preset create --name <名称> [--id <短名>] [--description <说明>] [--disabled] (参数… | --params-json JSON)',
    notes: [CREATE_NOTE],
    options: {
      name: { type: 'string', valueName: '名称', description: '预设名称（必填，最长 50 字符）' },
      id: { type: 'string', valueName: '短名', description: '预设 id：小写字母、数字、连字符；不写则自动生成 custom-N' },
      description: { type: 'string', valueName: '说明', description: '一句说明' },
      disabled: { type: 'boolean', description: '建好后先停用（获取建议时不跑它）' },
      ...PARAM_OPTIONS,
    },
    examples: [
      {
        command:
          'photomap preset create --name "周末短途" --id weekend --min-days 1 --max-days 2 --max-gap-days 0 --away-only --max-spread none --dense-hours none --min-photos 30 --no-edited-only --naming city_ym',
        description: '',
      },
    ],
    output: '新预设对象',
    async run({ positionals, values }) {
      expectPositionals(positionals, 0, 0, 'photomap preset create --name <名称> 参数…')
      if (!values.name) throw usageError('缺少 --name（预设名称）')
      const params = buildParams(values)
      if (!params) throw usageError('缺少预设参数。' + CREATE_NOTE)
      const body = { name: values.name, params }
      if (values.id !== undefined) body.id = values.id
      if (values.description !== undefined) body.description = values.description
      if (values.disabled) body.enabled = false
      const p = await api('POST', '/api/presets', body)
      return { data: p, text: () => `已新建\n${presetDetail(p)}` }
    },
  },

  {
    name: 'preset duplicate',
    summary: '复制一个预设（内置的也可以）成为自定义预设，参数和说明照抄',
    usage: 'photomap preset duplicate <预设id> [--id <短名>] [--name <名称>]',
    positionals: [{ name: '预设id', required: true, description: '被复制的预设' }],
    options: {
      id: { type: 'string', valueName: '短名', description: '新预设的 id；不写则自动生成 custom-N' },
      name: { type: 'string', valueName: '名称', description: '新预设的名称；默认「原名（副本）」' },
    },
    examples: [{ command: 'photomap preset duplicate trip --id long-trip --name "长途旅行"', description: '复制后再用 preset update 改参数' }],
    output: '新预设对象',
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, 'photomap preset duplicate <预设id>')
      const body = {}
      if (values.id !== undefined) body.id = values.id
      if (values.name !== undefined) body.name = values.name
      const p = await api('POST', `/api/presets/${enc(presetId(positionals[0]))}/duplicate`, body)
      return { data: p, text: () => `已复制\n${presetDetail(p)}` }
    },
  },

  {
    name: 'preset update',
    summary: '修改预设：参数只改给出的几项；内置预设只能改参数和启用状态',
    usage: 'photomap preset update <预设id> [--name X] [--description X | --clear-description] [--enable | --disable] [参数…]',
    positionals: [{ name: '预设id', required: true, description: '预设 id' }],
    options: {
      name: { type: 'string', valueName: '名称', description: '新名称（内置预设不能改）' },
      description: { type: 'string', valueName: '说明', description: '新说明（内置预设不能改）' },
      'clear-description': { type: 'boolean', description: '清除说明' },
      enable: { type: 'boolean', description: '启用' },
      disable: { type: 'boolean', description: '停用：获取全部建议时不跑它' },
      ...PARAM_OPTIONS,
    },
    examples: [
      { command: 'photomap preset update trip --min-days 3', description: '直接改内置预设的参数（preset reset trip 可恢复默认）' },
      { command: 'photomap preset update event --dense-hours none', description: '关掉时间密集度检查' },
      { command: 'photomap preset update weekend --disable', description: '' },
    ],
    output: '修改后的预设对象',
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, 'photomap preset update <预设id> …')
      const body = {}
      if (values.description !== undefined && values['clear-description']) throw usageError('--description 与 --clear-description 不能同时使用')
      if (values.enable && values.disable) throw usageError('--enable 与 --disable 不能同时使用')
      if (values.name !== undefined) body.name = values.name
      if (values.description !== undefined) body.description = values.description
      if (values['clear-description']) body.description = null
      if (values.enable) body.enabled = true
      if (values.disable) body.enabled = false
      const params = buildParams(values)
      if (params) body.params = params
      if (!Object.keys(body).length) throw usageError('没有要修改的内容。可用：--name、--description / --clear-description、--enable / --disable、预设参数')
      const p = await api('PATCH', `/api/presets/${enc(presetId(positionals[0]))}`, body)
      return { data: p, text: () => `已修改\n${presetDetail(p)}` }
    },
  },

  {
    name: 'preset reset',
    summary: '把内置预设的参数恢复成默认值（启用状态不变）',
    usage: 'photomap preset reset <预设id>',
    positionals: [{ name: '预设id', required: true, description: '内置预设 trip 或 event' }],
    options: {},
    examples: [{ command: 'photomap preset reset trip', description: '' }],
    output: '恢复后的预设对象',
    async run({ positionals }) {
      expectPositionals(positionals, 1, 1, 'photomap preset reset <预设id>')
      const p = await api('POST', `/api/presets/${enc(presetId(positionals[0]))}/reset`)
      return { data: p, text: () => `已恢复默认\n${presetDetail(p)}` }
    },
  },

  {
    name: 'preset delete',
    summary: '删除自定义预设（连同它的忽略记录）；内置预设不能删除，只能停用。必须加 --yes',
    usage: 'photomap preset delete <预设id> --yes',
    positionals: [{ name: '预设id', required: true, description: '自定义预设 id' }],
    options: { yes: { type: 'boolean', description: '确认删除；不加则拒绝执行' } },
    examples: [{ command: 'photomap preset delete weekend --yes', description: '' }],
    output: '{ deleted:true, dismissedRemoved }',
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, 'photomap preset delete <预设id> --yes')
      const id = presetId(positionals[0])
      if (!values.yes) {
        const p = await api('GET', `/api/presets/${enc(id)}`)
        throw usageError(`删除预设 ${p.id}「${p.name}」需要加 --yes 确认。已经建好的相册不受影响`, { preset: p })
      }
      const r = await api('DELETE', `/api/presets/${enc(id)}`)
      return { data: r, text: () => `已删除预设 ${id}（清掉 ${r.dismissedRemoved} 条忽略记录）` }
    },
  },
]

export const SUGGEST_COMMANDS = [
  {
    name: 'album suggest',
    summary: '按预设获取相册建议（草稿），按预设分组；参数可以临时覆盖，不会保存',
    usage: 'photomap album suggest [--preset <预设id>] [参数…] [--include-dismissed]',
    notes: [
      '不写 --preset 时跑全部启用的预设；临时覆盖参数（--min-days 等）需要同时写 --preset。',
      '与已有相册的照片重合 80% 以上的草稿不会出现；忽略过的默认不出现，加 --include-dismissed 一起列出。',
      '草稿 id 由预设和范围决定，同样的照片和参数总是得到同一个 id。',
    ],
    options: {
      ...LOCATE_OPTIONS,
      'include-dismissed': { type: 'boolean', description: '把已忽略的草稿也列出来（带 dismissed 标记）' },
    },
    examples: [
      { command: 'photomap album suggest --pretty', description: '全部启用的预设' },
      { command: 'photomap album suggest --preset trip --min-days 3 --pretty', description: '只看多日旅行，并临时要求至少 3 天' },
      { command: 'photomap album suggest --preset event --dense-hours none', description: '展会活动，临时关掉时间密集度检查' },
    ],
    output:
      '{ residence:[常驻地], groups:[{ preset:{ id, name, builtin, enabled }, params, overridden, notice, hidden:{ coveredByAlbums, dismissed }, drafts:[{ draftId, presetId, title, reason, dateFrom, dateTo, photoCount, countedPhotos, editedCount, cities, suggestedFilter, previewPhotoIds, metrics, coveredBy, dismissed }] }] }',
    async run({ positionals, values }) {
      expectPositionals(positionals, 0, 0, 'photomap album suggest [--preset <预设id>] [参数…]（确认 / 合并 / 忽略用 album suggest confirm / merge / dismiss）')
      const body = locateBody(values)
      if (values['include-dismissed']) body.includeDismissed = true
      const r = await api('POST', '/api/suggestions/query', body)
      return {
        data: r,
        text: () =>
          r.groups
            .map((g) => {
              const head = `== ${g.preset.id}「${g.preset.name}」${g.overridden ? '（临时参数）' : ''}：${g.drafts.length} 条` +
                (g.hidden.coveredByAlbums || g.hidden.dismissed ? `（另有 ${g.hidden.coveredByAlbums} 条已被相册覆盖、${g.hidden.dismissed} 条已忽略）` : '')
              if (g.notice) return `${head}\n${g.notice}`
              if (!g.drafts.length) return head
              return `${head}\n${draftsTable(g.drafts)}\n\n${g.drafts.map((d) => `  ${d.draftId}  ${d.reason}`).join('\n')}`
            })
            .join('\n\n') || '没有启用的预设',
      }
    },
  },

  {
    name: 'album suggest confirm',
    summary: '确认一条草稿：用它的筛选条件新建正式相册（可同时改名）；--dry-run 只预览',
    usage: 'photomap album suggest confirm <草稿id> [--name <名称>] [--description <说明>] [--dry-run] [--preset <预设id> [参数…]]',
    positionals: [{ name: '草稿id', required: true, description: 'album suggest 输出里的 draftId' }],
    notes: [LOCATE_NOTE],
    options: {
      name: { type: 'string', valueName: '名称', description: '相册名称；默认用建议名' },
      description: { type: 'string', valueName: '说明', description: '相册说明' },
      'dry-run': { type: 'boolean', description: '只预览会新建什么、收进多少张，不保存' },
      ...LOCATE_OPTIONS,
    },
    examples: [
      { command: 'photomap album suggest confirm 1ab836fa77 --name "日本之行" --dry-run', description: '先预览' },
      { command: 'photomap album suggest confirm 1ab836fa77 --name "日本之行"', description: '' },
    ],
    output: '真正执行：{ draft, album }；--dry-run：{ dryRun:true, draft, wouldCreate:{ name, description, filter }, preview:{ total, editedCount, dateFrom, dateTo } }',
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, 'photomap album suggest confirm <草稿id>')
      const body = { draftId: draftId(positionals[0]), ...locateBody(values) }
      if (values.name !== undefined) body.name = values.name
      if (values.description !== undefined) body.description = values.description
      if (values['dry-run']) body.dryRun = true
      const r = await api('POST', '/api/suggestions/confirm', body)
      if (r.dryRun) {
        return {
          data: r,
          text: () =>
            `[dry-run] 不会保存。将新建「${r.wouldCreate.name}」\n${draftDetail(r.draft)}\n会收进 ${r.preview.total} 张（成片 ${r.preview.editedCount} 张），日期 ${dateRange(r.preview.dateFrom, r.preview.dateTo) ?? '-'}`,
        }
      }
      return { data: r, text: () => `已新建相册 #${r.album.id}「${r.album.name}」：${r.album.photoCount} 张，筛选条件 ${describeFilter(r.album.filter)}` }
    },
  },

  {
    name: 'album suggest merge',
    summary: '把几条草稿合并成一本相册（直接合并选中建议包含的照片，去重并集）；--dry-run 只预览',
    usage: 'photomap album suggest merge <草稿id> <草稿id> [<草稿id>…] --name <名称> [--description <说明>] [--dry-run] [--preset <预设id> [参数…]]',
    positionals: [{ name: '草稿id…', required: true, description: '至少两个 draftId，可以来自不同预设' }],
    notes: [
      '直接收集所选草稿各自包含的照片（去重并集），新建为不带筛选条件的固定成员相册。',
      LOCATE_NOTE,
    ],
    options: {
      name: { type: 'string', valueName: '名称', description: '相册名称（必填）' },
      description: { type: 'string', valueName: '说明', description: '相册说明' },
      'dry-run': { type: 'boolean', description: '只预览，不保存' },
      ...LOCATE_OPTIONS,
    },
    examples: [{ command: 'photomap album suggest merge 40dcf96b7a e98b5ab42b --name "悉尼一日" --dry-run', description: '' }],
    output: '真正执行：{ drafts, album }；--dry-run：{ dryRun:true, drafts, wouldCreate:{ name, description, filter, photoCount }, preview }',
    async run({ positionals, values }) {
      expectPositionals(positionals, 2, null, 'photomap album suggest merge <草稿id> <草稿id> … --name <名称>')
      if (!values.name) throw usageError('合并需要 --name（相册名称）')
      const body = { draftIds: positionals.map(draftId), name: values.name, ...locateBody(values) }
      if (values.description !== undefined) body.description = values.description
      if (values['dry-run']) body.dryRun = true
      const r = await api('POST', '/api/suggestions/merge', body)
      if (r.dryRun) {
        return {
          data: r,
          text: () =>
            `[dry-run] 不会保存。将合并 ${r.drafts.length} 条草稿为「${r.wouldCreate.name}」\n筛选条件：${describeFilter(r.wouldCreate.filter)}\n会收进 ${r.preview.total} 张（成片 ${r.preview.editedCount} 张），日期 ${dateRange(r.preview.dateFrom, r.preview.dateTo) ?? '-'}`,
        }
      }
      return { data: r, text: () => `已新建相册 #${r.album.id}「${r.album.name}」：${r.album.photoCount} 张，筛选条件 ${describeFilter(r.album.filter)}` }
    },
  },

  {
    name: 'album suggest dismiss',
    summary: '忽略一条草稿：之后同一预设下与它的照片大部分重合的草稿默认不再出现',
    usage: 'photomap album suggest dismiss <草稿id> [--preset <预设id> [参数…]]',
    positionals: [{ name: '草稿id', required: true, description: 'album suggest 输出里的 draftId' }],
    notes: [LOCATE_NOTE, '误忽略了可以用 album suggest dismissed 查到记录 id，再用 album suggest undismiss 取消'],
    options: { ...LOCATE_OPTIONS },
    examples: [{ command: 'photomap album suggest dismiss 4dab9f86ac', description: '' }],
    output: '{ dismissed:{ id, presetId, title, dateFrom, dateTo, filter, dismissedAt }, draft }',
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, 'photomap album suggest dismiss <草稿id>')
      const r = await api('POST', '/api/suggestions/dismiss', { draftId: draftId(positionals[0]), ...locateBody(values) })
      return { data: r, text: () => `已忽略「${r.draft.title}」（忽略记录 #${r.dismissed.id}）` }
    },
  },

  {
    name: 'album suggest dismissed',
    summary: '列出已忽略的草稿记录',
    usage: 'photomap album suggest dismissed [--preset <预设id>]',
    options: { preset: { type: 'string', valueName: '预设id', description: '只看这个预设的' } },
    examples: [{ command: 'photomap album suggest dismissed --pretty', description: '' }],
    output: '[{ id, presetId, title, dateFrom, dateTo, filter, dismissedAt }]',
    async run({ positionals, values }) {
      expectPositionals(positionals, 0, 0, 'photomap album suggest dismissed [--preset <预设id>]')
      const q = values.preset !== undefined ? `?presetId=${enc(presetId(values.preset))}` : ''
      const list = await api('GET', `/api/suggestions/dismissed${q}`)
      return {
        data: list,
        text: () =>
          list.length
            ? table(list, [
                { title: 'id', get: (r) => r.id, align: 'right' },
                { title: '预设', get: (r) => r.presetId },
                { title: '名称', get: (r) => r.title },
                { title: '日期', get: (r) => dateRange(r.dateFrom, r.dateTo) },
                { title: '忽略时间', get: (r) => localDateTime(r.dismissedAt) },
              ])
            : '没有忽略过的草稿',
      }
    },
  },

  {
    name: 'album suggest undismiss',
    summary: '取消忽略：删掉一条忽略记录，对应的草稿重新出现',
    usage: 'photomap album suggest undismiss <记录id>',
    positionals: [{ name: '记录id', required: true, description: 'album suggest dismissed 输出里的 id（正整数）' }],
    options: {},
    examples: [{ command: 'photomap album suggest undismiss 3', description: '' }],
    output: '{ restored:true, dismissed:{ … } }',
    async run({ positionals }) {
      expectPositionals(positionals, 1, 1, 'photomap album suggest undismiss <记录id>')
      if (!/^\d+$/.test(positionals[0]) || Number(positionals[0]) <= 0) throw usageError(`记录 id 必须是正整数：${positionals[0]}`)
      const r = await api('DELETE', `/api/suggestions/dismissed/${positionals[0]}`)
      return { data: r, text: () => `已取消忽略「${r.dismissed.title}」` }
    },
  },
]

// 命令注册表：每条命令的参数说明、例子和实现都在这里；help 和 help --json 直接由它生成，不会与实现脱节。
// 命令行只能管理相册和读取照片信息：不提供任何删除 / 修改照片文件、地名或扫描设置的命令
import { api } from './client.mjs'
import { usageError, EXIT, CliError } from './errors.mjs'
import { FILTER_OPTIONS, buildFilter, hasFilterFlags } from './filters.mjs'
import { dateRange, describeFilter, keyValues, localDateTime, photosTable, shortId, table } from './format.mjs'
import { discover } from './runtime.mjs'
import { PRESET_COMMANDS, SUGGEST_COMMANDS } from './presets.mjs'

const CHUNK = 20000 // 服务端一次最多接受的照片 id 数

// ---------- 参数小工具 ----------

function parseId(raw, what = '相册 id') {
  if (!/^\d+$/.test(String(raw ?? '')) || Number(raw) <= 0) throw usageError(`${what} 必须是正整数：${raw ?? '（缺少）'}`)
  return Number(raw)
}

function parseInt0(raw, name, min) {
  if (raw === undefined) return undefined
  if (!/^-?\d+$/.test(raw) || Number(raw) < min) throw usageError(`${name} 必须是不小于 ${min} 的整数：${raw}`)
  return Number(raw)
}

function parseOrder(raw) {
  if (raw === undefined) return undefined
  if (raw !== 'asc' && raw !== 'desc') throw usageError(`--order 必须是 asc 或 desc：${raw}`)
  return raw
}

function expectPositionals(positionals, min, max, usage) {
  if (positionals.length < min) throw usageError(`缺少参数。用法：${usage}`)
  if (positionals.length > max) throw usageError(`多余的参数：${positionals.slice(max).join(' ')}。用法：${usage}`)
}

async function readStdin() {
  if (process.stdin.isTTY) throw usageError('--stdin 需要通过管道或重定向提供输入')
  const parts = []
  for await (const c of process.stdin) parts.push(c)
  return Buffer.concat(parts).toString('utf8')
}

function chunks(arr, n = CHUNK) {
  const out = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

// ---------- 照片选择器（album add / remove / reset 共用） ----------

const SELECTOR_OPTIONS = {
  ids: { type: 'string', valueName: 'id,id,…', description: '照片 id，逗号分隔' },
  id: { type: 'string', valueName: '照片id', multiple: true, description: '照片 id；可重复' },
  stdin: { type: 'boolean', description: '从标准输入读取照片 id：每行一个，或一个 JSON 数组' },
}
const SELECTOR_HELP = '选择照片的方式四选一：--ids / --id、--stdin、筛选参数（把符合条件的照片都选上）'

async function selectPhotoIds(values) {
  const explicit = values.ids !== undefined || values.id !== undefined
  const kinds = [explicit && '--ids/--id', values.stdin && '--stdin', hasFilterFlags(values) && '筛选参数'].filter(Boolean)
  if (kinds.length === 0) throw usageError('没有指定照片。' + SELECTOR_HELP)
  if (kinds.length > 1) throw usageError(`选择照片的方式只能用一种，现在同时用了：${kinds.join('、')}`)
  let ids
  let source
  if (explicit) {
    source = 'ids'
    ids = [...(values.ids ? values.ids.split(',') : []), ...(values.id ?? [])].map((s) => s.trim()).filter(Boolean)
  } else if (values.stdin) {
    source = 'stdin'
    const text = (await readStdin()).trim()
    if (text.startsWith('[')) {
      let arr
      try {
        arr = JSON.parse(text)
      } catch (e) {
        throw usageError(`标准输入不是合法的 JSON 数组：${e.message}`)
      }
      if (!Array.isArray(arr) || arr.some((x) => typeof x !== 'string')) throw usageError('标准输入的 JSON 必须是字符串数组')
      ids = arr.map((s) => s.trim()).filter(Boolean)
    } else {
      ids = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    }
  } else {
    source = 'filter'
    const r = await api('POST', '/api/photos/query', { filter: buildFilter(values) })
    ids = r.photos.map((p) => p.id)
  }
  return { ids: [...new Set(ids)], source }
}

// ---------- 通用选项与输出 ----------

const PAGE_OPTIONS = {
  limit: { type: 'string', valueName: 'N', description: '最多返回多少条' },
  offset: { type: 'string', valueName: 'N', description: '跳过前多少条' },
  order: { type: 'string', valueName: 'asc|desc', description: '按拍摄时间正序（默认）或倒序' },
}

const albumLine = (a) => `#${a.id}「${a.name}」`

function albumDetail(a) {
  return keyValues([
    ['相册', albumLine(a)],
    ['说明', a.description],
    ['照片', `${a.photoCount} 张（成片 ${a.editedCount} 张）`],
    ['日期', dateRange(a.dateFrom, a.dateTo)],
    ['主要城市', a.topCities.map((c) => `${c.city} ${c.count}`).join('、') || null],
    ['筛选条件', describeFilter(a.filter)],
    ['手动记录', `加入 ${a.manualAddedCount} 张，移出 ${a.manualRemovedCount} 张`],
    ['封面', a.coverPhotoId ? `${shortId(a.coverPhotoId)}${a.coverChosen ? '（手动设定）' : '（自动）'}` : '无'],
  ])
}

function albumsTable(list) {
  return table(list, [
    { title: 'id', get: (a) => a.id, align: 'right' },
    { title: '名称', get: (a) => a.name },
    { title: '张数', get: (a) => a.photoCount, align: 'right' },
    { title: '成片', get: (a) => a.editedCount, align: 'right' },
    { title: '日期', get: (a) => dateRange(a.dateFrom, a.dateTo) },
    { title: '主要城市', get: (a) => a.topCities.map((c) => c.city).join('、') },
    { title: '筛选条件', get: (a) => (a.filter ? describeFilter(a.filter) : '无') },
  ])
}

// ---------- add / remove / reset：成员的手动调整，选择照片的方式一致 ----------

function makeMembershipCommand(verb) {
  const meta = {
    add: { summary: '把照片手动加入相册（一定在，即使不符合筛选条件）', path: 'photos', label: '加入', dry: true },
    remove: { summary: '把照片手动移出相册（一定不在，筛选条件也拉不回来）', path: 'photos/remove', label: '移出', dry: true },
    reset: { summary: '恢复自动：删掉这些照片的手动记录，是否在相册里重新由筛选条件决定', path: 'photos/reset', label: '恢复自动', dry: false },
  }[verb]
  const dry = meta.dry ? ' --dry-run' : ''
  return {
    name: `album ${verb}`,
    summary: meta.summary,
    usage: `photomap album ${verb} <相册id> (--ids a,b | --id X | --stdin | 筛选参数)${meta.dry ? ' [--dry-run]' : ''}`,
    positionals: [{ name: '相册id', required: true, description: '相册 id' }],
    notes: [SELECTOR_HELP],
    options: { ...SELECTOR_OPTIONS, ...FILTER_OPTIONS, ...(meta.dry ? { 'dry-run': { type: 'boolean', description: '只列出会受影响的照片，不修改' } } : {}) },
    examples: [
      { command: `photomap album ${verb} 3 --ids 167bbe7b6ed1dc6a…,69a25f8ec8e68121…${dry}`, description: '按照片 id' },
      { command: `photomap album ${verb} 3 --city 京都 --edited${dry}`, description: '按筛选条件选中照片（先查询出符合条件的照片，再逐一处理）' },
      { command: `photomap album ${verb} 3 --stdin${dry} < ids.txt`, description: '从标准输入给出 id（每行一个，或一个 JSON 数组）' },
    ],
    output:
      verb === 'reset'
        ? '{ album, action:"reset", selectedBy, selected, reset }：reset 是实际删掉的手动记录条数'
        : `真正执行：{ album, action:"${verb}", selectedBy, selected, changed, unknown:[库里不存在的 id] }；--dry-run：{ dryRun:true, album, action, selectedBy, selected, wouldChange, currentMembers:[…], nonMembers:[…], unknown:[…] }`,
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, `photomap album ${verb} <相册id> …`)
      const id = parseId(positionals[0])
      const album = await api('GET', `/api/albums/${id}${values["dry-run"] ? "?preview=1" : ""}`)
      const { ids, source } = await selectPhotoIds(values)
      const base = { album: id, action: verb, selectedBy: source, selected: ids.length }
      if (!ids.length) {
        const data = { ...(values['dry-run'] ? { dryRun: true } : {}), ...base, changed: 0, note: '没有选中任何照片，什么都没做' }
        return { data, text: () => '没有选中任何照片，什么都没做' }
      }
      if (values['dry-run']) {
        const sum = { unknown: [], currentMembers: [], nonMembers: [] }
        for (const part of chunks(ids)) {
          const r = await api('POST', `/api/albums/${id}/preview`, { ids: part })
          for (const k of Object.keys(sum)) sum[k].push(...r[k])
        }
        // 加入只会改变“目前不是成员”的；移出只会改变“目前是成员”的
        const affected = verb === 'add' ? sum.nonMembers : sum.currentMembers
        const data = { dryRun: true, ...base, wouldChange: affected.length, ...sum }
        return {
          data,
          text: () =>
            `[dry-run] 不会修改。对 ${albumLine(album)} ${meta.label} ${ids.length} 张：\n` +
            `  会${verb === 'add' ? '新增为成员' : '被移出'}：${affected.length} 张\n` +
            `  目前已是成员：${sum.currentMembers.length} 张，不是成员：${sum.nonMembers.length} 张，库里不存在：${sum.unknown.length} 张` +
            (affected.length ? `\n\n${affected.slice(0, 20).map((x) => '  ' + x).join('\n')}${affected.length > 20 ? `\n  …（共 ${affected.length} 张，完整列表见 JSON 输出）` : ''}` : ''),
        }
      }
      let changed = 0
      const unknown = []
      for (const part of chunks(ids)) {
        const r = await api('POST', `/api/albums/${id}/${meta.path}`, { ids: part })
        changed += r.changed ?? r.reset ?? 0
        unknown.push(...(r.unknown ?? []))
      }
      const data = verb === 'reset' ? { ...base, reset: changed } : { ...base, changed, unknown }
      return {
        data,
        text: () => `已对 ${albumLine(album)} ${meta.label} ${changed} 张（选中 ${ids.length} 张${unknown.length ? `，库里不存在 ${unknown.length} 张` : ''}）`,
      }
    },
  }
}

// ---------- 命令 ----------

export const COMMANDS = [
  {
    name: 'status',
    summary: '查看 MyPhotoMap 是否在运行，以及端口、进程号',
    usage: 'photomap status',
    options: {},
    examples: [{ command: 'photomap status', description: '软件没有运行时报错并以退出码 3 结束' }],
    output: '{ running:true, port, pid, startedAt, runtimeFile }；没有运行时是错误输出（退出码 3）',
    async run() {
      const info = await discover()
      if (!info.running) {
        throw new CliError(`MyPhotoMap 没有运行（${info.reason}）`, { exitCode: EXIT.NOT_RUNNING, extra: { code: 'NOT_RUNNING', running: false, runtimeFile: info.file } })
      }
      const data = { running: true, port: info.port, pid: info.pid, startedAt: info.startedAt, runtimeFile: info.file }
      return { data, text: () => keyValues([['状态', '运行中'], ['端口', info.port], ['进程号', info.pid], ['启动时间', localDateTime(info.startedAt)], ['运行信息文件', info.file]]) }
    },
  },

  {
    name: 'photos query',
    summary: '按筛选条件列出照片（每张带所属的一天和地名来源）',
    usage: 'photomap photos query [筛选参数] [--limit N] [--offset N] [--order asc|desc] [--all]',
    options: { ...FILTER_OPTIONS, ...PAGE_OPTIONS, all: { type: 'boolean', description: '不限制条数，返回全部符合的照片（默认最多 100 条）' } },
    examples: [
      { command: 'photomap photos query --from 2025-08-23 --to 2025-09-04 --city 东京 --limit 20', description: '日期范围加城市' },
      { command: 'photomap photos query --edited --camera "ILCE-7CM2" --order desc', description: '某台相机的成片，新的在前' },
      { command: 'photomap photos query --all --pretty', description: '全部照片，表格显示' },
    ],
    output:
      '{ total, returned, offset, limit, truncated, photos:[{ id, dateTaken(照片里记录的钟点，不带时区), tzOffset, tzInferred, localDay, city, locationName, placeOriginalName, placeSource(photo|favorite|group|filled|auto|city|null), isFinal, rating(1～5，没打星为 null), userTags(自己加的标签), camera, lens, … }] }。不加 --limit / --all 时默认最多 100 条，total 是符合条件的总数',
    async run({ values }) {
      if (values.all && values.limit !== undefined) throw usageError('--all 与 --limit 不能同时使用')
      const limit = values.all ? undefined : (parseInt0(values.limit, '--limit', 1) ?? 100)
      const offset = parseInt0(values.offset, '--offset', 0)
      const order = parseOrder(values.order)
      const body = { filter: buildFilter(values) ?? {} }
      if (limit !== undefined) body.limit = limit
      if (offset !== undefined) body.offset = offset
      if (order !== undefined) body.order = order
      const r = await api('POST', '/api/photos/query', body)
      const returned = r.photos.length
      const data = { total: r.total, returned, offset: offset ?? 0, limit: limit ?? null, truncated: (offset ?? 0) + returned < r.total, photos: r.photos }
      return {
        data,
        text: () => `${photosTable(r.photos)}\n\n共 ${r.total} 张，显示 ${returned} 张${data.truncated ? '（加 --all 或调大 --limit 看更多）' : ''}`,
      }
    },
  },

  {
    name: 'photos stats',
    summary: '按地点、日期、城市等分组统计张数',
    usage: 'photomap photos stats --by place|day|city|country|camera|lens|edited [筛选参数]',
    options: { by: { type: 'string', valueName: 'place|day|city|country|camera|lens|edited', description: '分组维度（必填）' }, ...FILTER_OPTIONS },
    examples: [
      { command: 'photomap photos stats --by city', description: '全库每个城市多少张' },
      { command: 'photomap photos stats --by day --from 2025-08-23 --to 2025-09-04 --pretty', description: '某段日期里每天多少张' },
    ],
    output: '{ by, total, groups:[{ key, count, placeGroupIds? }] }。key 为 null 表示没有该信息（无地名、无相机型号等）；edited 的 key 是 true / false',
    async run({ values }) {
      if (!values.by) throw usageError('缺少 --by。可选：place、day、city、country、camera、lens、edited')
      const r = await api('POST', '/api/photos/stats', { by: values.by, filter: buildFilter(values) ?? {} })
      return {
        data: r,
        text: () => {
          const label = (g) => (values.by === 'edited' ? (g.key ? '成片' : '非成片') : g.key ?? '（无）')
          return `${table(r.groups, [{ title: values.by, get: label }, { title: '张数', get: (g) => g.count, align: 'right' }])}\n\n共 ${r.total} 张，${r.groups.length} 组`
        },
      }
    },
  },

  {
    name: 'album list',
    summary: '列出全部相册（带张数、成片数、日期跨度、主要城市）',
    usage: 'photomap album list',
    options: {},
    examples: [{ command: 'photomap album list --pretty', description: '' }],
    output: '[{ id, name, description, filter, photoCount, editedCount, dateFrom, dateTo, topCities, previewPhotoIds, manualAddedCount, manualRemovedCount, coverSelectedId, coverPhotoId, … }]',
    async run() {
      const list = await api('GET', '/api/albums')
      return { data: list, text: () => (list.length ? albumsTable(list) : '还没有相册') }
    },
  },

  {
    name: 'album show',
    summary: '查看一本相册；加 --photos 同时列出相册里的照片，加 --removed 列出被手动移出的照片',
    usage: 'photomap album show <相册id> [(--photos [--edited-only] | --removed) [--limit N] [--offset N] [--order asc|desc]]',
    positionals: [{ name: '相册id', required: true, description: '相册 id（正整数，见 album list）' }],
    options: {
      photos: { type: 'boolean', description: '同时列出相册里的照片（每张标明 source：manual 手动加入 / filter 筛选条件归入）' },
      removed: { type: 'boolean', description: '同时列出被手动移出的照片（带移出时间与是否符合当前筛选条件）' },
      'edited-only': { type: 'boolean', description: '只看成片（需配合 --photos）' },
      ...PAGE_OPTIONS,
    },
    examples: [
      { command: 'photomap album show 3', description: '相册概览' },
      { command: 'photomap album show 3 --photos --edited-only --limit 20 --pretty', description: '前 20 张成片' },
      { command: 'photomap album show 3 --removed --pretty', description: '查看被手动移出的照片' },
    ],
    output: '概览对象；加 --photos 时为 { album, photos:{ total, photos:[…, source] } }；加 --removed 时为 { album, removed:{ total, photos:[…, removedAt, matchesFilter] } }',
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, 'photomap album show <相册id>')
      const id = parseId(positionals[0])
      if (values.photos && values.removed) throw usageError('--photos 与 --removed 不能同时使用')
      if (!values.photos && values['edited-only'] !== undefined) throw usageError('--edited-only 需要配合 --photos 使用')
      const paging = ['limit', 'offset', 'order'].filter((k) => values[k] !== undefined)
      if (!values.photos && !values.removed && paging.length) throw usageError(`${paging.map((k) => '--' + k).join('、')} 需要配合 --photos 或 --removed 使用`)
      const album = await api('GET', `/api/albums/${id}`)
      if (!values.photos && !values.removed) return { data: album, text: () => albumDetail(album) }
      const q = new URLSearchParams()
      const limit = parseInt0(values.limit, '--limit', 1)
      const offset = parseInt0(values.offset, '--offset', 0)
      const order = parseOrder(values.order)
      if (limit !== undefined) q.set('limit', limit)
      if (offset !== undefined) q.set('offset', offset)
      if (order) q.set('order', order)
      if (values.removed) {
        const removed = await api('GET', `/api/albums/${id}/removed?${q}`)
        const afterReset = (p) => (!album.filter ? '手动加入' : p.matchesFilter ? '会收回' : '不收回')
        return {
          data: { album, removed },
          text: () =>
            `${albumDetail(album)}\n\n${photosTable(removed.photos, [
              { title: '移出时间', get: (p) => localDateTime(p.removedAt) },
              { title: '放回后', get: afterReset },
            ])}\n\n共被移出 ${removed.total} 张，显示 ${removed.photos.length} 张`,
        }
      }
      if (values['edited-only']) q.set('editedOnly', '1')
      const photos = await api('GET', `/api/albums/${id}/photos?${q}`)
      return {
        data: { album, photos },
        text: () =>
          `${albumDetail(album)}\n\n${photosTable(photos.photos, [{ title: '加入方式', get: (p) => (p.source === 'manual' ? '手动' : '筛选条件') }])}\n\n共 ${photos.total} 张，显示 ${photos.photos.length} 张`,
      }
    },
  },

  {
    name: 'album create',
    summary: '新建相册（可带筛选条件）；--dry-run 只预览会收进哪些照片，不保存',
    usage: 'photomap album create --name <名称> [--description <说明>] [--cover <照片id>] [筛选参数] [--dry-run [--sample N]]',
    options: {
      name: { type: 'string', valueName: '名称', description: '相册名称（必填，最长 100 字符）' },
      description: { type: 'string', valueName: '说明', description: '一句说明（可选，最长 500 字符）' },
      cover: { type: 'string', valueName: '照片id', description: '封面照片 id（可选；不设则自动取最早拍摄的成片，没有成片时取最早拍摄的一张）' },
      ...FILTER_OPTIONS,
      'dry-run': { type: 'boolean', description: '只预览：这组筛选条件会收进多少张、其中多少张成片、日期跨度和样例，不保存任何东西' },
      sample: { type: 'string', valueName: 'N', description: '--dry-run 时返回多少张样例（默认 20，最多 1000）' },
    },
    examples: [
      { command: 'photomap album create --name "东京之行" --from 2025-08-23 --to 2025-09-04 --city 东京 --dry-run', description: '先预览' },
      { command: 'photomap album create --name "东京之行" --from 2025-08-23 --to 2025-09-04 --city 东京', description: '确认后真正创建' },
      { command: 'photomap album create --name "夜景"', description: '没有筛选条件：只含之后手动加入的照片' },
    ],
    output: '真正创建：新相册的概览对象；--dry-run：{ dryRun:true, wouldCreate:{ name, description, filter }, preview:{ total, editedCount, dateFrom, dateTo, sample } }',
    async run({ values }) {
      if (!values.name) throw usageError('缺少 --name（相册名称）')
      const filter = buildFilter(values)
      if (values['dry-run']) {
        const sample = parseInt0(values.sample, '--sample', 0)
        const preview = await api('POST', '/api/albums/preview', { filter: filter ?? {}, ...(sample !== undefined ? { limit: sample } : {}) })
        const data = {
          dryRun: true,
          wouldCreate: { name: values.name, description: values.description ?? null, filter: filter ?? null },
          preview,
          ...(filter && Object.keys(filter).length ? {} : { note: '没有筛选条件的相册只含手动加入的照片，所以预览为 0 张' }),
        }
        return {
          data,
          text: () =>
            `[dry-run] 不会保存。将新建「${values.name}」\n筛选条件：${describeFilter(filter)}\n会收进 ${preview.total} 张（成片 ${preview.editedCount} 张），日期 ${dateRange(preview.dateFrom, preview.dateTo) ?? '-'}\n\n${photosTable(preview.sample)}`,
        }
      }
      if (values.sample !== undefined) throw usageError('--sample 只能与 --dry-run 一起使用')
      const body = { name: values.name }
      if (values.description !== undefined) body.description = values.description
      if (values.cover !== undefined) body.coverPhotoId = values.cover
      if (filter) body.filter = filter
      const album = await api('POST', '/api/albums', body)
      return { data: album, text: () => `已新建\n${albumDetail(album)}` }
    },
  },

  {
    name: 'album rename',
    summary: '给相册改名',
    usage: 'photomap album rename <相册id> <新名称>',
    positionals: [{ name: '相册id', required: true, description: '相册 id' }, { name: '新名称', required: true, description: '新的相册名称（含空格时加引号）' }],
    options: {},
    examples: [{ command: 'photomap album rename 3 "京都 2025 秋"', description: '' }],
    output: '修改后的相册概览对象',
    async run({ positionals }) {
      expectPositionals(positionals, 2, 2, 'photomap album rename <相册id> <新名称>')
      const album = await api('PATCH', `/api/albums/${parseId(positionals[0])}`, { name: positionals[1] })
      return { data: album, text: () => `已改名\n${albumDetail(album)}` }
    },
  },

  {
    name: 'album update',
    summary: '修改相册的名称、说明、封面或筛选条件（只改给出的项）',
    usage: 'photomap album update <相册id> [--name X] [--description X | --clear-description] [--cover ID | --clear-cover] [筛选参数 | --clear-filter]',
    positionals: [{ name: '相册id', required: true, description: '相册 id' }],
    notes: ['给出筛选参数就是用它整体替换旧的筛选条件，不是在旧条件上叠加'],
    options: {
      name: { type: 'string', valueName: '名称', description: '新名称' },
      description: { type: 'string', valueName: '说明', description: '新说明' },
      'clear-description': { type: 'boolean', description: '清除说明' },
      cover: { type: 'string', valueName: '照片id', description: '新封面照片 id' },
      'clear-cover': { type: 'boolean', description: '清除手动封面，恢复自动' },
      ...FILTER_OPTIONS,
      'clear-filter': { type: 'boolean', description: '清除筛选条件（相册之后只含手动加入的照片）' },
    },
    examples: [
      { command: 'photomap album update 3 --from 2025-08-23 --to 2025-09-05', description: '换成新的筛选条件' },
      { command: 'photomap album update 3 --clear-filter', description: '去掉筛选条件' },
    ],
    output: '修改后的相册概览对象',
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, 'photomap album update <相册id> …')
      const id = parseId(positionals[0])
      const body = {}
      const conflict = (a, b) => {
        if (values[a] !== undefined && values[b]) throw usageError(`--${a} 与 --${b} 不能同时使用`)
      }
      conflict('description', 'clear-description')
      conflict('cover', 'clear-cover')
      if (values.name !== undefined) body.name = values.name
      if (values.description !== undefined) body.description = values.description
      if (values['clear-description']) body.description = null
      if (values.cover !== undefined) body.coverPhotoId = values.cover
      if (values['clear-cover']) body.coverPhotoId = null
      const filter = buildFilter(values)
      if (filter && values['clear-filter']) throw usageError('--clear-filter 不能与筛选参数同时使用')
      if (filter) body.filter = filter
      if (values['clear-filter']) body.filter = null
      if (!Object.keys(body).length) throw usageError('没有要修改的内容。可用：--name、--description / --clear-description、--cover / --clear-cover、筛选参数 / --clear-filter')
      const album = await api('PATCH', `/api/albums/${id}`, body)
      return { data: album, text: () => `已修改\n${albumDetail(album)}` }
    },
  },

  makeMembershipCommand('add'),
  makeMembershipCommand('remove'),
  makeMembershipCommand('reset'),

  {
    name: 'album delete',
    summary: '删除相册（只删相册本身和它的手动记录，不删除任何照片）；必须加 --yes',
    usage: 'photomap album delete <相册id> --yes',
    positionals: [{ name: '相册id', required: true, description: '相册 id' }],
    options: { yes: { type: 'boolean', description: '确认删除；不加则拒绝执行' } },
    examples: [{ command: 'photomap album delete 3 --yes', description: '' }],
    output: '{ deleted:true, manualRecordsRemoved }；不加 --yes 时报错（退出码 1），错误里带 album 信息供确认',
    async run({ positionals, values }) {
      expectPositionals(positionals, 1, 1, 'photomap album delete <相册id> --yes')
      const id = parseId(positionals[0])
      if (!values.yes) {
        const album = await api('GET', `/api/albums/${id}?preview=1`)
        throw usageError(`删除 ${albumLine(album)}（${album.photoCount} 张照片）需要加 --yes 确认。只会删除相册本身，不会删除任何照片`, { album })
      }
      const r = await api('DELETE', `/api/albums/${id}`)
      return { data: r, text: () => `已删除相册 #${id}（清掉 ${r.manualRecordsRemoved} 条手动记录；照片不受影响）` }
    },
  },

  ...SUGGEST_COMMANDS,
  ...PRESET_COMMANDS,
]

// ---------- 查找 ----------

export function findCommand(words) {
  // 先试三个词（album suggest confirm），再试两个词（photos query / album add），最后一个词（status）
  for (const n of [3, 2, 1]) {
    if (words.length < n) continue
    const name = words.slice(0, n).join(' ')
    const cmd = COMMANDS.find((c) => c.name === name)
    if (cmd) return { command: cmd, consumed: n }
  }
  return null
}

export const GROUPS = [...new Set(COMMANDS.filter((c) => c.name.includes(' ')).map((c) => c.name.split(' ')[0]))]

// 帮助：由命令注册表生成，人读的文本和机器读的 JSON 来自同一份数据
import { COMMANDS, GROUPS } from './commands.mjs'
import { EXIT } from './errors.mjs'
import { FILTER_OPTIONS } from './filters.mjs'
import { displayWidth, pad } from './format.mjs'

const GLOBAL_OPTIONS = [
  { flag: '--pretty', type: 'boolean', description: '输出便于阅读的表格 / 文字，而不是 JSON（所有命令都支持）' },
  { flag: '--help, -h', type: 'boolean', description: '显示该命令的帮助' },
]

const EXIT_CODES = {
  [EXIT.OK]: '成功',
  [EXIT.USAGE]: '用法或参数错误，或服务端拒绝了请求（如相册不存在、筛选条件不合法）',
  [EXIT.INTERNAL]: '意料之外的错误（含服务端内部错误）',
  [EXIT.NOT_RUNNING]: 'MyPhotoMap 没有运行（先启动软件再重试）',
}

const CONCEPTS = [
  '相册里有哪些照片：手动加入的一定在；手动移出的一定不在；其余符合相册筛选条件的自动归入。没有筛选条件的相册只含手动加入的照片。成员实时计算，新扫描进来的符合条件的照片会自动归入。',
  '筛选条件：不同维度之间是“并且”，同一维度内的多个值是“或者”（地点维度内 countries / cities / placeNames / placeGroupIds 之间也是“或者”）；不写任何条件 = 不限制（对相册意味着只含手动加入的）。日期按拍摄地当地日期，起止都含当天。国家、城市、地名、相机、镜头都是完全匹配，不做模糊或大小写变换——可先用 photos stats 看库里实际有哪些取值。文件夹（--folder）按规范化路径前缀匹配，包含子文件夹，按目录边界匹配；Windows 路径忽略大小写与斜杠差异。文件名（--file-name）只匹配文件名本身（含扩展名），不含文件夹，不分大小写，% _ 按普通字符匹配；写多个 --file-name 时要全部包含（这是“同一维度是或者”的例外）。--path-name 在此之外还匹配所在各层文件夹的名字，从图库自己的那一层算起，图库外面的上级路径不算。',
  '“成片”用的是软件自动判定的结果（edited），不看作品集里的手动挑选。',
  '改动数据前先用 --dry-run 预览（album create / add / remove 支持）；删除相册必须加 --yes，且只删相册本身，不删照片。',
  '命令行只能管理相册和读取照片信息，不能删除或修改照片文件、地名和扫描设置。界面和命令行调用同一套服务，改动会立即显示在界面上。',
  '照片 id 是一串不透明的字符串，从 photos query / album show --photos 的输出里取；相册 id 是正整数。',
  '自动建议：album suggest 按“预设”（一组固定参数，如内置的多日旅行 trip、展会活动 event）在图库里找事件，给出草稿。草稿实时计算、不保存，用 album suggest confirm / merge 变成正式相册，用 dismiss 忽略。预设用 preset 系列命令管理，参数可在 album suggest 里临时覆盖。',
]

const filterFlags = () => Object.entries(FILTER_OPTIONS).map(([name, o]) => optionJson(name, o))

function optionJson(name, o) {
  return { flag: `--${name}`, type: o.type === 'boolean' ? 'boolean' : 'string', ...(o.valueName ? { value: o.valueName } : {}), ...(o.multiple ? { repeatable: true } : {}), description: o.description }
}

function commandJson(c) {
  return {
    name: c.name,
    summary: c.summary,
    usage: c.usage,
    positionals: c.positionals ?? [],
    options: Object.entries(c.options).map(([n, o]) => optionJson(n, o)),
    ...(c.notes ? { notes: c.notes } : {}),
    examples: c.examples,
    output: c.output,
  }
}

/** help --json 的内容 */
export function helpJson(version) {
  return {
    name: 'photomap',
    version,
    description: 'MyPhotoMap 命令行：管理相册、查询和统计照片。通过正在运行的 MyPhotoMap 工作，不直接读写数据库',
    usage: 'photomap <命令> [参数]',
    globalOptions: GLOBAL_OPTIONS,
    output: {
      default: '成功时在标准输出打印一个 JSON；加 --pretty 打印便于阅读的文字',
      errors: '失败时在标准错误打印 { "error": "说明", … } 并以非 0 退出码结束（加 --pretty 为文字）',
      exitCodes: EXIT_CODES,
    },
    concepts: CONCEPTS,
    filterOptions: filterFlags(),
    commands: COMMANDS.map(commandJson),
    discovery: '软件启动时在每用户目录写运行信息文件（端口、令牌），命令行读取它找到软件；环境变量 PHOTOMAP_HOME 可指定该目录。软件没有运行时命令以退出码 3 结束。',
  }
}

function optionLine(name, o) {
  const flag = `--${name}${o.type === 'string' ? ' <' + (o.valueName ?? '值') + '>' : ''}${o.multiple ? '（可重复）' : ''}`
  return [flag, o.description]
}

function optionsBlock(entries) {
  const w = Math.max(...entries.map(([f]) => displayWidth(f)))
  return entries.map(([f, d]) => `  ${pad(f, w)}  ${d}`).join('\n')
}

/** 某条命令的详细帮助 */
export function commandHelp(c) {
  const out = [`${c.summary}`, '', `用法：${c.usage}`]
  if (c.positionals?.length) out.push('', '位置参数：', ...c.positionals.map((p) => `  <${p.name}>  ${p.description}`))
  const ownEntries = Object.entries(c.options).filter(([n]) => !(n in FILTER_OPTIONS))
  const hasFilter = Object.keys(c.options).some((n) => n in FILTER_OPTIONS)
  if (ownEntries.length) out.push('', '参数：', optionsBlock(ownEntries.map(([n, o]) => optionLine(n, o))))
  if (hasFilter) out.push('', '筛选参数（不同参数之间是“并且”，同一参数重复给出多个值是“或者”）：', optionsBlock(Object.entries(FILTER_OPTIONS).map(([n, o]) => optionLine(n, o))))
  out.push('', '通用：--pretty 输出便于阅读的文字，默认是 JSON')
  if (c.notes?.length) out.push('', ...c.notes)
  if (c.examples.length) out.push('', '例子：', ...c.examples.flatMap((e) => [`  ${e.command}`, ...(e.description ? [`      ${e.description}`] : [])]))
  out.push('', `输出：${c.output}`)
  return out.join('\n')
}

/** 一组命令（photomap album / photomap photos）的列表 */
export function groupHelp(group) {
  const list = COMMANDS.filter((c) => c.name.startsWith(group + ' '))
  const w = Math.max(...list.map((c) => c.name.length))
  return [`photomap ${group} 的命令：`, '', ...list.map((c) => `  ${c.name.padEnd(w)}  ${c.summary}`), '', `查看某条命令的详细说明：photomap help ${group} <命令>`].join('\n')
}

/** 总帮助 */
export function overviewHelp(version) {
  const w = Math.max(...COMMANDS.map((c) => c.name.length))
  return [
    `photomap ${version ?? ''} — MyPhotoMap 命令行：管理相册、查询和统计照片`,
    '',
    '用法：photomap <命令> [参数]',
    '',
    '命令：',
    ...COMMANDS.map((c) => `  ${c.name.padEnd(w)}  ${c.summary}`),
    `  ${pad('help [命令]', w)}  显示帮助；help --json 输出机器可读的完整说明（供 Agent 使用）`,
    '',
    '通用参数：',
    optionsBlock(GLOBAL_OPTIONS.map((o) => [o.flag, o.description])),
    '',
    '要点：',
    ...CONCEPTS.map((t) => `  · ${t}`),
    '',
    '常见流程：',
    '  photomap photos stats --by city                      先看库里有哪些城市',
    '  photomap album create --name "东京之行" --from 2025-08-23 --to 2025-09-04 --city 东京 --dry-run',
    '  photomap album create --name "东京之行" --from 2025-08-23 --to 2025-09-04 --city 东京',
    '  photomap album show 1 --photos --pretty',
    '  photomap album suggest --pretty                     看看按预设找到了哪些事件',
    '  photomap album suggest confirm <草稿id> --name "日本之行" --dry-run',
    '',
    `退出码：${Object.entries(EXIT_CODES).map(([k, v]) => `${k}=${v.split('（')[0]}`).join('；')}`,
    '软件没有运行时命令会提示并以退出码 3 结束；photomap status 可检查。',
    '查看某条命令：photomap help album create',
  ].join('\n')
}

export { GROUPS }

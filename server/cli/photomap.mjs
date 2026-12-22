#!/usr/bin/env node
// photomap：MyPhotoMap 命令行。纯 JavaScript、零依赖，不读源码目录、不需要 pnpm，只靠 Node 22+。
// 通过正在运行的 MyPhotoMap 的 HTTP 接口工作（找法见 lib/runtime.mjs），所以界面和命令行用的是同一套服务
import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { COMMANDS, GROUPS, findCommand } from './lib/commands.mjs'
import { CliError, EXIT } from './lib/errors.mjs'
import { discover } from './lib/runtime.mjs'
import { commandHelp, groupHelp, helpJson, overviewHelp } from './lib/help.mjs'

// 帮助里的版本号：软件在运行就用它报的版本（和界面同一个来源），没在运行才读安装目录里写的
async function version() {
  const running = await discover()
  if (running.running && running.health.version) return running.health.version
  try {
    return JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  } catch {
    return undefined
  }
}

const out = (text) => process.stdout.write(text.endsWith('\n') ? text : text + '\n')
const err = (text) => process.stderr.write(text.endsWith('\n') ? text : text + '\n')

// 编辑距离，用来在命令写错时给出建议
function distance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) dp[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return dp[a.length][b.length]
}

function suggest(words) {
  const typed = words.slice(0, 2).join(' ')
  const names = COMMANDS.map((c) => c.name)
  const scored = names.map((n) => [n, distance(typed, n)]).sort((a, b) => a[1] - b[1])
  return scored[0] && scored[0][1] <= Math.max(3, Math.floor(typed.length / 3)) ? scored[0][0] : null
}

function nodeArgsMessage(e) {
  const m = /'([^']+)'/.exec(e.message)
  switch (e.code) {
    case 'ERR_PARSE_ARGS_UNKNOWN_OPTION':
      return `不认识的参数：${m ? m[1] : e.message}`
    case 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE':
      return `参数缺少取值：${e.message}`
    case 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL':
      return `多余的参数：${m ? m[1] : e.message}`
    default:
      return `参数错误：${e.message}`
  }
}

async function main(argv) {
  const pretty = argv.includes('--pretty')
  const wantHelp = argv.includes('--help') || argv.includes('-h')
  const rest = argv.filter((a) => a !== '--pretty' && a !== '--help' && a !== '-h')
  const emit = (data, text) => out(pretty ? text() : JSON.stringify(data))

  // 命令词：开头不以 - 起头的几个词
  const words = []
  for (const a of rest) {
    if (a.startsWith('-')) break
    words.push(a)
  }

  // ---- 帮助 ----
  const isHelp = words[0] === 'help'
  if (rest.length === 0 || isHelp) {
    const topic = isHelp ? words.slice(1) : []
    const json = rest.includes('--json')
    if (json) return out(JSON.stringify(helpJson(await version()), null, pretty ? 2 : 0))
    if (topic.length === 0) return out(overviewHelp(await version()))
    const found = findCommand(topic)
    if (found) return out(commandHelp(found.command))
    if (GROUPS.includes(topic[0])) return out(groupHelp(topic[0]))
    throw new CliError(`没有这条命令：${topic.join(' ')}。运行 photomap help 查看全部命令`, { exitCode: EXIT.USAGE })
  }

  const found = findCommand(words)
  if (!found) {
    if (GROUPS.includes(words[0]) && words.length === 1) {
      if (wantHelp) return out(groupHelp(words[0]))
      throw new CliError(`缺少子命令。\n${groupHelp(words[0])}`, { exitCode: EXIT.USAGE })
    }
    const s = suggest(words)
    throw new CliError(`没有这条命令：${words.join(' ') || rest[0]}${s ? `。你是不是想用：photomap ${s}` : ''}。运行 photomap help 查看全部命令`, {
      exitCode: EXIT.USAGE,
      extra: s ? { suggestion: `photomap ${s}` } : {},
    })
  }

  const { command, consumed } = found
  if (wantHelp) return out(commandHelp(command))

  let parsed
  try {
    const options = Object.fromEntries(Object.entries(command.options).map(([n, o]) => [n, { type: o.type, ...(o.multiple ? { multiple: true } : {}) }]))
    parsed = parseArgs({ args: rest.slice(consumed), options, allowPositionals: true, strict: true })
  } catch (e) {
    throw new CliError(`${nodeArgsMessage(e)}。查看用法：photomap help ${command.name}`, { exitCode: EXIT.USAGE })
  }

  const result = await command.run({ positionals: parsed.positionals, values: parsed.values })
  emit(result.data, result.text)
}

const argv = process.argv.slice(2)
const pretty = argv.includes('--pretty')

main(argv).catch((e) => {
  const cliErr = e instanceof CliError ? e : new CliError(`意料之外的错误：${e?.message ?? e}`, { exitCode: EXIT.INTERNAL })
  err(pretty ? `错误：${cliErr.message}` : JSON.stringify({ error: cliErr.message, ...cliErr.extra }))
  process.exitCode = cliErr.exitCode
})

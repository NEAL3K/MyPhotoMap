import { isEnglish, ui } from '../../composables/uiText'
import { displayError } from '../../locales/errors'
import type { AiFeature, AiLibraryStatus, AiState, AiTask } from '../../utils/aiApi'
import { keyOf } from '../library/types'
import { linkProblem } from './connection'
import { chosenOption, downloadPercent, downloadProblem, taskNames } from './models'

/** 「智能识别」的状态文字和张数。图库页的列表、表格、关系图和左下角的进度都从这里取，不另算 */

export const AI_TASKS: AiTask[] = ['facial-recognition', 'clip', 'ocr']

export const taskTips = {
  'facial-recognition': '找出照片里的人，把同一个人的照片放在一起，显示在「人物」页。',
  clip: '可以用一句话或一张图片找照片，也能找相似的照片、按场景和物品筛选。',
  ocr: '认出照片里的字，可以搜索和复制。',
} as const

export const featureOf = (state: AiState | undefined, task: AiTask) => state?.features.find((f) => f.task === task)

/** 圆点：off 灰，ok 绿，warn 黄 */
export type AiTone = 'off' | 'ok' | 'warn'
export type AiView = {
  tone: AiTone
  /** 完整的一句 */
  text: string
  /** 窄的地方用 */
  short: string
  /** 全部识别完了 */
  done: boolean
  /** 0～1，正在识别或下载时才有 */
  progress: number | null
  eta?: string
}

/** 没有计时的行不显示；有待处理照片但还没测出速度时为 null。 */
export function recognitionEta(seconds: number | null | undefined): string {
  if (seconds === undefined) return ''
  if (seconds === null) return ui('正在估算…')
  if (seconds < 10) return ui('即将完成')
  if (seconds < 60) return ui('约剩 {0} 秒', Math.floor(seconds))
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return ui('约剩 {0} 分钟', minutes)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m ? ui('约剩 {0} 小时 {1} 分钟', h, m) : ui('约剩 {0} 小时', h)
}

const count = (n: number) => n.toLocaleString()
/** 没到头时不写成 100% */
const percentOf = (part: number, all: number) => (all ? Math.min(99, Math.floor((part / all) * 100)) : 0)

/** 没有模型时的那句话；有模型返回 null */
export function modelView(f: AiFeature): AiView | null {
  if (!f.libraries.some((l) => l.state === 'missing')) return null
  const file = chosenOption(f)
  const pct = downloadPercent(file)
  const text = pct !== null ? ui('正在下载模型 {0}%', pct) : downloadProblem(file) || ui('还没有下载模型')
  return { tone: 'warn', text, short: pct === null ? text : `${pct}%`, done: false, progress: pct === null ? null : pct / 100 }
}

/** 这一项用的识别服务没连上时的原因，正常时为空 */
export const serviceProblem = (f: AiFeature) => f.provider !== 'mt' ? linkProblem() : f.ready ? '' : ui('没有连接 {0}', 'MT Photos AI')

/** 一个图库的一项 */
export function libraryView(f: AiFeature, l: AiLibraryStatus): AiView {
  const none = modelView(f)
  if (none) return none
  if (!l.enabled) {
    return { tone: 'off', text: l.usable ? ui('已关闭（已识别 {0} 张）', count(l.usable)) : ui('已关闭'), short: l.usable ? ui('已识别 {0} 张', count(l.usable)) : '', done: false, progress: null }
  }
  const failed = l.failed ? ui('{0} 张失败', count(l.failed)) : ''
  const join = (text: string) => (failed ? text + (isEnglish.value ? ', ' : '，') + failed : text)
  if (l.state === 'done') {
    return failed
      ? { tone: 'warn', text: join(ui('已识别 {0} 张', count(l.analysed))), short: failed, done: false, progress: null }
      : { tone: 'ok', text: ui('已完成（{0} 张）', count(l.total)), short: ui('{0} 张', count(l.total)), done: true, progress: null }
  }
  const part = `${count(l.analysed)} / ${count(l.total)}`
  const make = (text: string, short: string, progress: number | null = null): AiView => ({ tone: 'warn', text: join(text), short, done: false, progress })
  if (l.state === 'running') return { ...make(ui('正在识别 {0} 张', part), part, l.total ? l.analysed / l.total : 0), eta: recognitionEta(l.etaSeconds) }
  if (l.state === 'queued') return make(ui('排队等待识别'), ui('排队中'))
  if (l.state === 'away') return make(ui('图库离线，已识别 {0} 张', part), ui('离线'))
  const reason = l.state === 'waiting' ? serviceProblem(f) : ''
  // 张数在前：标题旁已经写了原因，放不下时先省略后面
  if (reason) return make((l.analysed ? ui('已识别 {0} 张', part) + (isEnglish.value ? ', ' : '，') : '') + reason, part)
  if (l.state === 'waiting' && f.error && f.error.code !== 'offline') return make(displayError(f.error.message), part)
  return make(ui('已识别 {0} 张', part), part)
}

/** 表格里开关左边的字：百分比、「排队中」「离线」；识别完是空的，由界面画勾 */
export function cellText(f: AiFeature, l: AiLibraryStatus): string {
  if (!l.enabled) return ''
  const v = libraryView(f, l)
  if (v.done) return ''
  if (l.state === 'queued' || l.state === 'away' || l.state === 'done') return v.short
  return `${percentOf(l.analysed, l.total)}%`
}

/** 有照片没识别到的原因，用在只写张数的地方。正常识别中或全部识别完时为空 */
export function gapReason(state: AiState | undefined, task: AiTask, lib?: { root: string | null }): string {
  const f = featureOf(state, task)
  if (!f) return ''
  const row = lib && rowOf(f, lib)
  const none = modelView(row ? { ...f, libraries: [row] } : f)
  if (none) return none.text
  const { on, total, left, failed } = totalsOf(f, row ? [row] : undefined)
  const name = ui(taskNames[task])
  if (!on) return ui('{0}未开启', name)
  if (left && state!.paused) return ui('识别已暂停')
  const problem = left && (serviceProblem(f) || (f.error ? displayError(f.error.message) : ''))
  if (problem) return problem
  if (on < total) return ui('部分图库未开启{0}', name)
  return failed ? ui('{0} 张失败', count(failed)) : ''
}

export type AiTotals = { on: number; total: number; analysed: number; photos: number; failed: number; left: boolean; running: boolean }
/** 几个图库合起来。张数只算开启的图库 */
export function totalsOf(f: AiFeature, rows: AiLibraryStatus[] = f.libraries): AiTotals {
  const on = rows.filter((l) => l.enabled)
  const sum = (key: 'analysed' | 'total' | 'failed') => on.reduce((n, l) => n + l[key], 0)
  return {
    on: on.length, total: rows.length, analysed: sum('analysed'), photos: sum('total'), failed: sum('failed'),
    left: on.some((l) => l.state !== 'done'), running: on.some((l) => l.state === 'running'),
  }
}

/** 左下角的任务列表：正在识别的那一项；暂停时是刚才在识别的，不知道就取没识别完的第一项 */
export function aiJob(state: AiState | undefined, last?: AiTask) {
  if (!state) return null
  const f = state.running ? featureOf(state, state.running.task)
    : state.paused ? [...state.features].sort((a, b) => Number(b.task === last) - Number(a.task === last)).find((x) => totalsOf(x).left) : undefined
  if (!f) return null
  const t = totalsOf(f)
  return {
    task: f.task, paused: state.paused, ratio: t.photos ? t.analysed / t.photos : 0,
    text: ui('已识别 {0} / {1} 张', count(t.analysed), count(t.photos)), short: `${count(t.analysed)} / ${count(t.photos)}`,
    eta: state.paused ? '' : recognitionEta(f.etaSeconds),
  }
}

export const AI_GROUP_TIP = '开启后，自动识别这个图库的全部照片，以后新加的照片也会自动识别。关闭后不再识别新照片，已经识别的还能用。'

/** 图库在这一项里的那一行。正在添加、还没有照片的图库没有 */
export const rowOf = (f: AiFeature, lib: { root: string | null }) => f.libraries.find((l) => keyOf(l) === keyOf(lib))
/** 能重试的：有失败的照片，或者出错停下了。没有返回空 */
export const retryLabel = (f: AiFeature, l: AiLibraryStatus) =>
  l.failed ? ui('重试失败的照片') : l.state === 'waiting' && f.error && f.error.code !== 'offline' && f.error.code !== 'location_missing' ? ui('重试') : ''
/** 清除时会清掉多少张；换模型期间旧结果和新结果取多的 */
export const clearCount = (l: AiLibraryStatus) => Math.max(l.usable, l.analysed)

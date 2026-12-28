/**
 * 地图服务的失败分类与给人看的原因。分类依据各服务商的官方错误码说明：
 * 高德 https://lbs.amap.com/api/webservice/guide/tools/info
 * Google google/api/error_reason.proto（响应里 ErrorInfo.reason）
 * Mapbox https://docs.mapbox.com/api/search/geocoding/#geocoding-api-errors
 *
 * 这里生成的文字会进日志、数据库和接口返回，只能由固定文案和错误码组成，不能带服务商的响应正文（可能含密钥）。
 */

export type GeoService = 'amap' | 'google' | 'mapbox'

/**
 * key：这个密钥用不了（无效、类型不对、权限、白名单、计费……），不重试，停下这一队
 * quota：额度用完，不重试，停下这一队
 * temporary：断网、超时、请求太快、服务故障以及认不出的错误，可重试，连续多个地点失败才停队
 * item：只和这一个地点有关（比如坐标参数不对），不停队
 * nokey：没配置密钥，不会发出请求
 */
export type GeoErrorKind = 'key' | 'quota' | 'temporary' | 'item' | 'nokey'

export const SERVICE_NAMES: Record<GeoService, string> = { amap: '高德地图', google: 'Google Places', mapbox: 'Mapbox' }

/** 任务结果、地点对话框里的处理办法；保存密钥时的检查另有一套（用户已经在「接口与额度」里） */
const TO_SETTINGS = '请到「接口与额度」检查密钥'

export class GeoError extends Error {
  constructor(
    public service: GeoService,
    public kind: GeoErrorKind,
    /** 出了什么问题（不含处理办法） */
    public problem: string,
    /** 该怎么办；空串表示没有可做的 */
    public action: string,
    public retry = kind === 'temporary',
  ) {
    super(action ? `${problem}，${action}` : problem)
  }
}

const keyError = (service: GeoService, problem: string, action = TO_SETTINGS) => new GeoError(service, 'key', problem, action)

// 高德只有地点搜索按月计，逆地理编码按天计：写明是搜索，免得以为查地名也停了
const AMAP_SEARCH_QUOTA = '地点搜索额度'

export function quotaError(service: GeoService, period: 'day' | 'month'): GeoError {
  return period === 'day'
    ? new GeoError(service, 'quota', `${lead(service)}今天的额度已用完`, '请明天重试')
    : new GeoError(service, 'quota', `${lead(service)}本月的${service === 'amap' ? AMAP_SEARCH_QUOTA : '额度'}已用完`, '请下个月重试')
}

export const noKeyError = (service: GeoService) =>
  new GeoError(service, 'nokey', `尚未配置${service === 'amap' ? '' : ' '}${lead(service)}密钥`, '请到「接口与额度」填写')

export const invalidKeyError = (service: GeoService) => keyError(service, `${lead(service)}密钥无效`)

// 服务名后面接中文时：英文名要留一个空格
const lead = (service: GeoService) => (service === 'amap' ? SERVICE_NAMES.amap : `${SERVICE_NAMES[service]} `)

export function networkError(service: GeoService, timeout: boolean): GeoError {
  const name = service === 'amap' ? SERVICE_NAMES.amap : ` ${SERVICE_NAMES[service]}`
  const problem = timeout ? `连接${name}${service === 'amap' ? '' : ' '}超时` : `无法连接${name}`
  return new GeoError(service, 'temporary', problem, '请检查网络后重试')
}

const rateError = (service: GeoService) => new GeoError(service, 'temporary', `${lead(service)}请求过于频繁`, '请稍后重试')
const serverError = (service: GeoService) => new GeoError(service, 'temporary', `${lead(service)}服务暂时故障`, '请稍后重试')
const itemError = (service: GeoService, code: string) => new GeoError(service, 'item', `${lead(service)}无法处理部分地点的请求（错误码 ${code}）`, '')
const otherError = (service: GeoService, code: string, retry = true) =>
  new GeoError(service, 'temporary', `${lead(service)}请求失败（错误码 ${code}）`, '请稍后重试', retry)

/** 非 200 且响应里没有可识别信息时，按 HTTP 状态归类 */
export function httpError(service: GeoService, status: number): GeoError {
  if (status === 429) return rateError(service)
  if (status >= 500 || status === 408) return serverError(service)
  return otherError(service, String(status))
}

// ---------- 高德 ----------

const AMAP_CONSOLE = '请到高德开放平台控制台检查'

// 同一张表用于处理实时响应和识别库中已有的固定消息。标识不影响重试或停队规则。
type KeyProblem = [reason: string, problem: string, action?: string]
const AMAP_KEY_CODES: Record<string, KeyProblem> = {
  '10001': ['invalid', '高德地图密钥无效'],
  '10002': ['permission', '高德地图密钥没有该服务的使用权限', AMAP_CONSOLE],
  '10005': ['allowlist', '高德地图的 IP 白名单不包含本机', AMAP_CONSOLE],
  '10006': ['domain', '高德地图密钥绑定的域名无效', AMAP_CONSOLE],
  '10007': ['signature', '高德地图数字签名未通过验证', '请到「接口与额度」检查签名密钥'],
  '10008': ['securityCode', '高德地图密钥的安全码未通过验证', AMAP_CONSOLE],
  '10009': ['keyType', '高德地图密钥类型不符（需要「Web服务」类型）', '请到「接口与额度」更换密钥'],
  '10010': ['ipBlocked', '高德地图已封停本机 IP 的请求', '请向高德提交工单解除'],
  '10012': ['permission', '高德地图密钥没有该服务的使用权限', AMAP_CONSOLE],
  '10013': ['deleted', '高德地图密钥已被删除', '请到「接口与额度」更换密钥'],
  '10026': ['accountBlocked', '高德账号已被封禁', AMAP_CONSOLE],
  '10041': ['expiredAccess', '高德地图接口权限已过期', AMAP_CONSOLE],
  '40002': ['expiredService', '高德地图购买的服务已到期', AMAP_CONSOLE],
}
const AMAP_DAILY_QUOTA = ['10003', '10044']
const AMAP_BALANCE = ['40000']
// 海外服务的超限 / 余额耗尽：只说明高德把这个坐标算作境外（边界附近的地点），内地地点照常能查
const AMAP_ABROAD = ['10045', '20011', '40003']
const AMAP_RATE = ['10004', '10014', '10015', '10019', '10020', '10021', '10029']
const AMAP_SERVER = ['10016', '10017']
const AMAP_ITEM = ['20000', '20001', '20012', '20800', '20801']

/** status !== '1' 的响应体；period：这次请求的计费项按天还是按月计 */
export function amapError(data: any, period: 'day' | 'month' = 'day'): GeoError {
  const code = /^\d{5}$/.test(String(data?.infocode)) ? String(data.infocode) : '未知'
  const k = AMAP_KEY_CODES[code]
  if (k) return keyError('amap', k[1], k[2])
  if (AMAP_DAILY_QUOTA.includes(code)) {
    // 高德只有「日访问量超限」的错误码，没有说明月额度用完返回什么；按月计的搜索不写何时恢复，请用户去控制台看
    return period === 'day' ? quotaError('amap', 'day') : new GeoError('amap', 'quota', `高德地图的${AMAP_SEARCH_QUOTA}已用完`, AMAP_CONSOLE)
  }
  if (AMAP_BALANCE.includes(code)) return new GeoError('amap', 'quota', '高德地图的服务余额已用完', AMAP_CONSOLE)
  if (AMAP_RATE.includes(code)) return rateError('amap')
  if (AMAP_SERVER.includes(code) || /^3\d{4}$/.test(code)) return serverError('amap')
  if (AMAP_ABROAD.includes(code)) return new GeoError('amap', 'item', '高德地图将部分地点判定为境外，无法查询', '')
  if (AMAP_ITEM.includes(code)) return itemError('amap', code)
  return otherError('amap', code)
}

// ---------- Google ----------

const GOOGLE_CONSOLE = '请到 Google Cloud 控制台检查'

const GOOGLE_KEY_REASONS: Record<string, KeyProblem> = {
  API_KEY_INVALID: ['invalid', 'Google Places 密钥无效'],
  CREDENTIALS_MISSING: ['invalid', 'Google Places 密钥无效'],
  ACCESS_TOKEN_TYPE_UNSUPPORTED: ['invalid', 'Google Places 密钥无效'],
  API_KEY_SERVICE_BLOCKED: ['apiRestriction', 'Google 密钥的 API 限制不包含 Places API (New)', GOOGLE_CONSOLE],
  API_KEY_HTTP_REFERRER_BLOCKED: ['appRestriction', 'Google 密钥的应用限制不允许本机调用', GOOGLE_CONSOLE],
  API_KEY_IP_ADDRESS_BLOCKED: ['appRestriction', 'Google 密钥的应用限制不允许本机调用', GOOGLE_CONSOLE],
  API_KEY_ANDROID_APP_BLOCKED: ['appRestriction', 'Google 密钥的应用限制不允许本机调用', GOOGLE_CONSOLE],
  API_KEY_IOS_APP_BLOCKED: ['appRestriction', 'Google 密钥的应用限制不允许本机调用', GOOGLE_CONSOLE],
  SERVICE_DISABLED: ['disabled', 'Google 项目未启用 Places API (New)', GOOGLE_CONSOLE],
  BILLING_DISABLED: ['billing', 'Google 项目未启用结算', GOOGLE_CONSOLE],
  CONSUMER_SUSPENDED: ['suspended', 'Google 项目已被停用', GOOGLE_CONSOLE],
  CONSUMER_INVALID: ['project', 'Google 项目无法使用', GOOGLE_CONSOLE],
  USER_PROJECT_DENIED: ['project', 'Google 项目无法使用', GOOGLE_CONSOLE],
}

export function googleError(status: number, body: string): GeoError {
  let error: any
  try {
    error = JSON.parse(body)?.error
  } catch {
    return httpError('google', status)
  }
  const details: any[] = Array.isArray(error?.details) ? error.details : []
  const info = details.find((d) => typeof d?.reason === 'string')
  const reason: string = info?.reason ?? ''
  const k = Object.hasOwn(GOOGLE_KEY_REASONS, reason) && GOOGLE_KEY_REASONS[reason]
  if (k) return keyError('google', k[1], k[2])
  if (reason === 'RESOURCE_QUOTA_EXCEEDED') return quotaError('google', 'month')
  if (reason === 'RATE_LIMIT_EXCEEDED' || status === 429) {
    // 429 既可能是每分钟限速，也可能是按天 / 按月的配额用完；看超的是哪一条限制，分不清的按限速处理
    const limit = `${info?.metadata?.quota_limit ?? ''} ${info?.metadata?.quota_unit ?? ''}`
    if (/PerDay|\/d\//i.test(limit)) return quotaError('google', 'day')
    if (/PerMonth|\/mo\//i.test(limit)) return quotaError('google', 'month')
    return rateError('google')
  }
  if (status === 401) return invalidKeyError('google')
  if (status === 400 && error?.status === 'INVALID_ARGUMENT') return itemError('google', '400')
  // 认不出的 403 等：不当成密钥无效，也不重试（重试结果一样）
  if (status >= 400 && status < 500 && status !== 408) return otherError('google', String(status), false)
  return httpError('google', status)
}

// ---------- Mapbox ----------

export function mapboxError(status: number): GeoError {
  if (status === 401) return invalidKeyError('mapbox')
  if (status === 403) return keyError('mapbox', 'Mapbox 拒绝访问（账号异常，或密钥设有网址限制）', '请到 Mapbox 控制台检查')
  if (status === 400 || status === 422) return itemError('mapbox', String(status))
  return httpError('mapbox', status)
}

// 旧库只存了文字，可能是任意异常。只认本模块生成的完整消息，组详情不透传原文。
// 不用组的 provider 推测失败来源：Google 的地点组也可能在 Mapbox 这一步失败。
const groupErrors = new Map<string, { geocodeError: string; geocodeFailure: string }>()
function register(error: GeoError, reason: string) {
  groupErrors.set(error.message, { geocodeError: error.message, geocodeFailure: `${error.service}.${reason}` })
}
for (const [reason, problem, action] of Object.values(AMAP_KEY_CODES)) register(keyError('amap', problem, action), reason)
for (const [reason, problem, action] of Object.values(GOOGLE_KEY_REASONS)) register(keyError('google', problem, action), reason)
for (const service of Object.keys(SERVICE_NAMES) as GeoService[]) {
  register(quotaError(service, 'day'), 'day')
  register(quotaError(service, 'month'), 'month')
  register(networkError(service, true), 'timeout')
  register(networkError(service, false), 'network')
  register(rateError(service), 'rate')
  register(serverError(service), 'server')
  register(noKeyError(service), 'nokey')
  register(itemError(service, '未知'), 'item')
  register(otherError(service, '未知'), 'request')
  register(invalidKeyError(service), 'invalid')
}
register(mapboxError(403), 'denied')
register(amapError({ infocode: AMAP_ABROAD[0] }), 'abroad')
register(amapError({ infocode: AMAP_BALANCE[0] }), 'balance')
register(amapError({ infocode: AMAP_DAILY_QUOTA[0] }, 'month'), 'search')

export function groupGeocodeError(message: string | null) {
  if (!message?.trim()) return { geocodeError: null, geocodeFailure: null }
  // 多账号标识和错误码都不带到界面。
  const key = message.trim().replace(/（账号 [^）]*）(?=，)/, '').replace(/（错误码 \d{3,5}）/, '（错误码 未知）')
  return groupErrors.get(key) ?? { geocodeError: '获取失败', geocodeFailure: 'unknown' }
}

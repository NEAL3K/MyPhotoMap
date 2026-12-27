import { z } from 'zod'
import { FOCAL_BAND_KEYS, LIGHT_SLOT_KEYS, ORIENTATION_KEYS } from '../services/filterDefs.ts'

// Node 直接运行 stdio 入口。这里只能依赖纯定义，不导入数据库、配置或服务端入口。
export const MAX_RESULT_BYTES = 16 * 1024
export const MAX_INPUT_BYTES = 32 * 1024
export const SAMPLE = 3
const page = { limit: z.int().min(1).max(20).optional(), offset: z.int().nonnegative().optional() }
const id = z.int().positive()
const label = z.string().trim().min(1).max(100).regex(/^[^/\\\p{Cc}]+$/u)
const list = <T extends z.ZodType>(item: T) => z.array(item).min(1).max(32).optional()
const day = z.iso.date()
const ref = z.string().regex(/^[a-f0-9]{32}$/)
export const filterSchema = z.strictObject({
  dateFrom: day.optional(), dateTo: day.optional(),
  dateRanges: list(z.strictObject({ from: day, to: day })),
  countries: list(label), cities: list(label), placeNames: list(label), placeGroupIds: list(id),
  edited: z.boolean().optional().describe('true 只看成片，false 只看非成片'),
  cameraBrands: list(label), cameras: list(label), lenses: list(label),
  cameraLenses: list(z.strictObject({ camera: label, lenses: list(label), noLens: z.boolean().optional() })),
  focalBands: list(z.enum(FOCAL_BAND_KEYS)), focalMin: z.number().nonnegative().optional(), focalMax: z.number().nonnegative().optional(),
  timeSlots: list(z.enum(LIGHT_SLOT_KEYS)), orientations: list(z.enum(ORIENTATION_KEYS)),
  folders: list(ref).describe('只接受 folder_list 返回的编号，包含子文件夹'),
  hasRaw: z.literal(true).optional(), fileNames: list(label),
}).refine(f => Object.keys(f).length > 0 && !(f.focalMin != null && f.focalMax != null && f.focalMin > f.focalMax))
  .describe('至少一项。按拍摄地日期，含首尾。地点之间取并集，文件名要全部包含。焦段与焦距范围二选一。')

const confirm = {
  execute: z.boolean().optional().describe('默认只试算。确认后原样重传输入，附 execute=true 和本次 previewId'),
  previewId: z.uuid().optional(),
}
const proposal = { name: label, filter: filterSchema }

export const inputs = {
  photo_overview: z.strictObject({
    by: z.enum(['year', 'month', 'day', 'country', 'city', 'camera', 'lens']),
    filter: filterSchema.optional(), ...page,
  }),
  experiences: z.strictObject(page),
  folder_list: z.strictObject(page),
  photo_query: z.strictObject({ filter: filterSchema.optional(), order: z.enum(['asc', 'desc']).optional(), ...page }),
  filter_preview: z.strictObject({ filter: filterSchema }),
  album_list: z.strictObject(page),
  album_detail: z.strictObject({ albumId: id, ...page }),
  album_propose: z.strictObject(proposal),
  album_create: z.strictObject({ ...proposal, ...confirm }),
  album_update: z.strictObject({ albumId: id, name: label.optional(), filterPatch: filterSchema.optional(), ...confirm })
    .refine(v => v.name !== undefined || v.filterPatch !== undefined),
}

export type ToolName = keyof typeof inputs
export type ToolCall = { [K in ToolName]: { name: K; args: z.output<typeof inputs[K]> } }[ToolName]
export const writes = new Set<ToolName>(['album_create', 'album_update'])

const envelope = z.strictObject({ name: z.enum(Object.keys(inputs) as ToolName[]), args: z.unknown() })

export function parseCall(input: unknown, allowWrites: boolean): ToolCall | null {
  const call = envelope.safeParse(input)
  if (!call.success || Buffer.byteLength(JSON.stringify(input)) > MAX_INPUT_BYTES) return null
  const { name, args } = call.data
  if (!allowWrites && writes.has(name)) return null
  const parsed = inputs[name].safeParse(args)
  if (!parsed.success) return null
  // 由 name 选择对应 schema，保留两者的类型关联。
  const result = { name, args: parsed.data } as ToolCall
  if (result.name === 'album_create' || result.name === 'album_update') {
    if ((result.args.execute === true) !== !!result.args.previewId) return null
  }
  return result
}

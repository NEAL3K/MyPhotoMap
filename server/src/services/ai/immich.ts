import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { ApiError } from '../../utils/apiError'
import { normalizeFaceAddress } from '../faceClient'
import type { AiModel, AiPicture, AiTask } from './contracts'

// 仅适配上游 HTTP 格式，未引入服务或权重。模型与请求见
// https://github.com/immich-app/immich/tree/v4.0.1/machine-learning/immich_ml （models/constants.py、pipeline.py）。
export const immichProtocol = 'immich-ml-4.0.1'
const mappings = [
  { task: 'clip', modelName: 'ViT-B-16-SigLIP2__webli', dimension: 768, normalization: 'l2' },
  { task: 'ocr', modelName: 'PP-OCRv5_mobile', dimension: null, normalization: 'none' },
] as const
type ModelName = typeof mappings[number]['modelName']
export type ImmichConnection = {
  protocol: typeof immichProtocol
  address: string
  trustedOffline: true
  installedModels: ModelName[]
}

export function immichStatus(connection?: ImmichConnection) {
  return { protocol: immichProtocol, supportedModels: mappings.map(m => m.modelName),
    installedModels: connection?.installedModels ?? null } as const
}

// 上游缺文件时可能自动下载，且不报告缓存状态。只接受用户确认已离线且已安装的映射。
export function immichConnection(body: Record<string, unknown>): ImmichConnection {
  const { address, protocol, trustedOffline, installedModels } = body
  if (protocol !== immichProtocol || trustedOffline !== true || 'key' in body || 'auto' in body ||
    !Array.isArray(installedModels) || !installedModels.length || installedModels.length > mappings.length ||
    installedModels.some(name => !mappings.some(m => m.modelName === name)) || new Set(installedModels).size !== installedModels.length) {
    throw new ApiError(400, '连接失败，请确认离线识别服务和已安装的模型')
  }
  if (typeof address !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(address)) {
    throw new ApiError(400, '连接失败，请填写本机地址和端口')
  }
  return { protocol, address: normalizeFaceAddress(address), trustedOffline, installedModels }
}

export function selectedModels(service: ImmichConnection, task?: AiTask) {
  return mappings.filter(m => (!task || m.task === task) && service.installedModels.includes(m.modelName))
}

let sample: Promise<AiPicture> | undefined
export function immichSample(): Promise<AiPicture> {
  // 固定合成图，状态检查无需图库权限。只在首次显式验证时生成。
  sample ??= sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="112">
    <rect width="320" height="112" fill="white"/>
    <text x="30" y="82" font-family="sans-serif" font-size="72" fill="#123456">12345</text>
  </svg>`)).jpeg().toBuffer({ resolveWithObject: true }).then(({ data, info }) =>
    ({ jpeg: data, width: info.width, height: info.height, source: 'original' as const }))
  return sample
}

// 合成样本的输出指纹只能发现可观察的变动，不能证明权重或版本。和 v1 分开，变更端口也要重验。
export function immichModel(service: ImmichConnection, mapping: typeof mappings[number], evidence: unknown): AiModel {
  const digest = createHash('sha256').update(JSON.stringify([service.address, mapping, evidence])).digest('hex')
  return { ...mapping, revision: immichProtocol + ':' + digest, preprocessing: 'immich-probe-v1',
    device: 'unknown', actualDevice: null, ready: true }
}

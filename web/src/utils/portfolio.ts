import type { Photo } from '../stores/photos'

// 作品集成员规则（唯一定义处）：手动加入(1)必在；手动排除(-1)必不在；其余按自动识别的 isEdited
export function inPortfolio(p: Pick<Photo, 'portfolioPick' | 'isEdited'>): boolean {
  const pick = p.portfolioPick ?? null
  return pick === 1 || (pick !== -1 && p.isEdited === 1)
}

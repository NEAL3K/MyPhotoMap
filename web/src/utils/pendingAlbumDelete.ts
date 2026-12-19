import type { AlbumSummary } from './albumsApi'

/**
 * 在相册内页里删除了一本相册：页面马上回到相册墙，而销毁动画要在相册墙上播。
 * 内页把刚删掉的相册（卡片上要画的封面和相纸）放在这里，相册墙挂载时取走。只留一份，取走即清空。
 */
let pending: AlbumSummary | null = null

export function setPendingDelete(album: AlbumSummary) {
  pending = album
}

export function takePendingDelete(): AlbumSummary | null {
  const a = pending
  pending = null
  return a
}

import type { Frame } from './compareFrames'

/** 一对照片看到哪里：两边的位置和倍数、分割线、是否同步、左右有没有交换 */
export type PairState = { frames: Frame[]; cut: number; sync: boolean; swapped: boolean }

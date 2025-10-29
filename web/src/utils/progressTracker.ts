/**
 * 进度追赶算法
 *
 * 核心特性：
 * 1. 自适应缓动系数：前期慢（0.3）→ 中期正常（0.5）→ 后期快（0.8）
 * 2. 最小移动速度保障：每秒至少移动 0.1%，避免卡顿
 * 3. 平滑追赶：使用 requestAnimationFrame 驱动，60fps 流畅动画
 */

export interface ProgressTrackerConfig {
  /** 最小移动速度（每秒移动的百分比，默认 0.001 即 0.1%） */
  minSpeed?: number
  /** 更新回调函数 */
  onUpdate: (displayProgress: number) => void
}

export class ProgressTracker {
  private actualProgress = 0        // 实际扫描进度 (0-1)
  private displayProgress = 0       // 显示进度 (0-1)
  private animationFrameId: number | null = null
  private lastUpdateTime = 0
  private config: Required<ProgressTrackerConfig>

  constructor(config: ProgressTrackerConfig) {
    this.config = {
      minSpeed: config.minSpeed ?? 0.001,  // 默认每秒 0.1%
      onUpdate: config.onUpdate
    }
  }

  /**
   * 更新实际进度（由后端推送触发）
   * @param progress 0-1 之间的进度值
   */
  setActualProgress(progress: number) {
    this.actualProgress = Math.max(0, Math.min(1, progress))
  }

  /**
   * 获取当前显示进度
   */
  getDisplayProgress(): number {
    return this.displayProgress
  }

  /**
   * 启动动画循环
   */
  start() {
    if (this.animationFrameId !== null) {
      return // 已经在运行
    }
    this.lastUpdateTime = performance.now()
    this.animate()
  }

  /**
   * 停止动画循环
   */
  stop() {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId)
      this.animationFrameId = null
    }
  }

  /**
   * 重置所有状态
   */
  reset() {
    this.stop()
    this.actualProgress = 0
    this.displayProgress = 0
    this.lastUpdateTime = 0
  }

  /**
   * 计算自适应缓动系数
   *
   * 基于显示进度的分段线性插值：
   * - [0, 0.3): 0.3 → 0.45 (慢速启动)
   * - [0.3, 0.8): 0.45 → 0.55 (中速稳定)
   * - [0.8, 1.0]: 0.55 → 0.8 (快速追赶)
   */
  private getEasingFactor(progress: number): number {
    if (progress < 0.3) {
      // 前期：线性从 0.3 到 0.45
      return 0.3 + progress * 0.5
    } else if (progress < 0.8) {
      // 中期：线性从 0.45 到 0.55
      return 0.45 + (progress - 0.3) * 0.2
    } else {
      // 后期：线性从 0.55 到 0.8
      return 0.55 + (progress - 0.8) * 1.25
    }
  }

  /**
   * 动画帧回调
   */
  private animate = () => {
    const now = performance.now()
    const deltaTime = now - this.lastUpdateTime
    this.lastUpdateTime = now

    // 计算进度差距
    const gap = this.actualProgress - this.displayProgress

    if (Math.abs(gap) > 0.0001) {
      // 获取自适应缓动系数
      const easingFactor = this.getEasingFactor(this.displayProgress)

      // 计算追赶增量（基于时间和缓动系数）
      let increment = gap * easingFactor * (deltaTime / 1000)

      // 应用最小移动速度保障
      const minIncrement = this.config.minSpeed * (deltaTime / 1000)
      if (gap > 0 && increment < minIncrement) {
        increment = minIncrement
      }

      // 更新显示进度，确保不超过实际进度
      this.displayProgress = Math.min(
        this.actualProgress,
        this.displayProgress + increment
      )

      // 确保进度在 [0, 1] 范围内
      this.displayProgress = Math.max(0, Math.min(1, this.displayProgress))

      // 触发更新回调
      this.config.onUpdate(this.displayProgress)
    }

    // 继续下一帧
    this.animationFrameId = requestAnimationFrame(this.animate)
  }

  /**
   * 立即完成（跳到 100%）
   */
  complete() {
    this.actualProgress = 1
    this.displayProgress = 1
    this.config.onUpdate(1)
    this.stop()
  }
}

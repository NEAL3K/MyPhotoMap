import type { AiLibraryStatus } from './contracts'

/** 用实际交完的照片计速。第一张只作为起点，避开模型冷启动和历史进度。 */
class RecentPace {
  private samples: { at: number; count: number }[] = []
  private count = 0
  private last = 0

  record(at: number) {
    const list = this.samples
    this.count++
    // 快速识别时每秒至多保留一个起点。慢速识别至少留够三个间隔。
    if (!list.length || at - list[list.length - 1].at >= 1000) list.push({ at, count: this.count })
    while (list.length > 1 && at - list[1].at >= 20_000 && this.count - list[1].count >= 3) list.shift()
    this.last = at
  }

  estimate(left: number) {
    if (left <= 0) return undefined
    const first = this.samples[0]
    if (!first || this.count - first.count < 3 || this.last - first.at < 4000) return null
    return (this.last - first.at) / 1000 / (this.count - first.count) * left
  }
}

/** 每轮任务独立计时。切换图库只重置单库速度，暂停后整轮重新采样。 */
export class RecognitionTiming {
  private task = new RecentPace()
  private library = new RecentPace()
  private root?: string | null

  record(root: string | null, at = performance.now()) {
    if (root !== this.root) {
      this.root = root
      this.library = new RecentPace()
    }
    this.task.record(at)
    this.library.record(at)
  }

  progress(rows: (AiLibraryStatus & { pending: number })[]) {
    let left = 0
    let running = false
    const libraries = rows.map(({ pending, ...row }) => {
      if (row.enabled) left += pending
      if (row.state === 'running') {
        running = true
        if (pending) row.etaSeconds = row.root === this.root ? this.library.estimate(pending) : null
      }
      return row
    })
    return { libraries, etaSeconds: running ? this.task.estimate(left) : undefined }
  }
}

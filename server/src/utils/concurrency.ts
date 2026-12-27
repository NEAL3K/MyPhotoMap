/** 限制同时运行的个数，先来的先做 */
export type Limiter = <T>(job: () => Promise<T>) => Promise<T>

export function createLimiter(max: number): Limiter {
  let active = 0
  const waiting: (() => void)[] = []
  return async (job) => {
    if (active < max) active++
    else await new Promise<void>((resolve) => waiting.push(resolve)) // 名额由做完的那个直接转交
    try {
      return await job()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
}

/**
 * 同时最多处理 limit 个，做完一个马上补下一个；结果按原来的顺序逐个交出。
 * - ahead：最多比正在交出的那个超前多少个。前面有一个特别慢时，后面做完的结果不会无限堆在内存里
 * - stop 返回 true 后不再开始新的，已开始的照常做完、交出
 * 提前退出循环时，会等已经开始的都做完再返回
 */
export async function* mapInOrder<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
  { ahead = limit * 4, stop }: { ahead?: number; stop?: () => boolean } = {},
): AsyncGenerator<R> {
  const started: (Promise<R> | undefined)[] = []
  const running = new Set<Promise<unknown>>()
  let current = 0
  let closed = false
  const fill = () => {
    while (!closed && running.size < limit && started.length < items.length && started.length < current + ahead && !stop?.()) {
      const p = work(items[started.length])
      started.push(p)
      const done = p.then(() => {}, () => {}).then(() => {
        running.delete(done)
        fill()
      })
      running.add(done)
    }
  }
  try {
    for (; current < items.length; current++) {
      fill()
      const p = started[current]
      if (!p) return
      started[current] = undefined
      yield await p
    }
  } finally {
    closed = true
    await Promise.all(running)
  }
}

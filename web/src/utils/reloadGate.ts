/**
 * 收到通知后重新读取，同时本窗口自己也在改同一份数据时用：
 * - 正在改（hold 里的操作还没结束）时不读，改完读一次；
 * - 改之前发出的读取、和比它更早的读取，结果回来晚了也不套用，界面不会倒退回旧状态。
 * 读取失败保持现状
 */
export function reloadGate<T>(read: () => Promise<T>, apply: (value: T) => void) {
  let latest = 0
  let holds = 0

  async function run(): Promise<void> {
    if (holds) return // 放开时会再读
    const mine = ++latest
    try {
      const value = await read()
      if (mine === latest) apply(value)
    } catch { /* 保持旧数据 */ }
  }

  async function hold<R>(write: () => Promise<R>): Promise<R> {
    holds++
    latest++
    try {
      return await write()
    } finally {
      if (!--holds) void run()
    }
  }

  return { run, hold }
}

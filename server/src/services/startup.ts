/** 网页首屏和无窗口超时共用一次启动机会。各项失败互不影响。 */
export function afterFirstPage(jobs: (() => void | Promise<void>)[], delay = 10_000, resetting = () => false) {
  let pending = true
  let closed = false
  const timer = setTimeout(start, delay)
  timer.unref()
  function start() {
    if (!pending) return
    pending = false
    clearTimeout(timer)
    for (const job of jobs) {
      function run() {
        if (closed) return
        if (resetting()) {
          setTimeout(run, 100).unref()
          return
        }
        void Promise.resolve().then(job).catch(error => console.error('[startup]', error))
      }
      setImmediate(run)
    }
  }
  function cancel() {
    closed = true
    pending = false
    clearTimeout(timer)
  }
  return { start, cancel }
}

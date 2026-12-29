/**
 * 画册大图的排队：同时最多读 2 张高像素预览（「按需」的图库里每张都要当场生成），离当前画面最近的先读。
 * 排到时调用 start；读完、失败或不再需要时调用返回的函数让出名额
 */
const MAX_LOADING = 2
interface Job { el: HTMLElement; start: () => void }
const waiting = new Set<Job>()
let loading = 0
let planned = false

function distance(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  return Math.hypot(r.left + r.width / 2 - window.innerWidth / 2, r.top + r.height / 2 - window.innerHeight / 2)
}

function pump() {
  // 同一轮里登记的一起比远近
  if (planned) return
  planned = true
  requestAnimationFrame(() => {
    planned = false
    while (loading < MAX_LOADING && waiting.size) {
      const next = [...waiting].reduce((a, b) => (distance(b.el) < distance(a.el) ? b : a))
      waiting.delete(next)
      loading++
      next.start()
    }
  })
}

export function queueImage(el: HTMLElement, start: () => void): () => void {
  let state: 'waiting' | 'loading' | 'done' = 'waiting'
  const job: Job = { el, start: () => { state = 'loading'; start() } }
  waiting.add(job)
  pump()
  return () => {
    if (state === 'waiting') waiting.delete(job)
    else if (state === 'loading') { loading--; pump() }
    state = 'done'
  }
}

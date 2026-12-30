/**
 * 人脸分组和对位的算法，只算不读写数据库。思路参考 Immich 的增量 DBSCAN：
 * 新的脸找相近的脸，附近的脸已经归了谁就跟着谁；附近够多又都没有归属才新开一组；不够多的留到最后再试一次。
 */

/**
 * 两张脸算「相近」的余弦相似度。按 buffalo_l 定：校准用的合成人像里，不同的人最高 0.593。
 * 宁可把一个人分成几组（合并很快），也不把两个人混进一组
 */
export const MIN_SIMILARITY = 0.6
/** 连自己在内至少这么多张相近的脸，才新开一组 */
export const MIN_FACES = 3
/** 主人分开过的两个人，和一张新脸的相似度只差这么点时不猜是谁，留着不归 */
export const AMBIGUOUS_MARGIN = 0.05
/** 「可能遗漏」列到多不像为止 */
export const CANDIDATE_SIMILARITY = 0.35
/** 原图改过之后，靠特征认出还是原来那张脸 */
const SAME_FACE_SIMILARITY = 0.6
/** 原图没变时，靠位置认出还是原来那张脸：两个框的重叠面积占比 */
const SAME_FACE_OVERLAP = 0.5

export function similarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return -1
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/** 人物编号（按合并后的人），包括自动聚好、还没起名的 */
export type Owner = number
/** 两个人物连在一起的键，不分先后 */
export const pairKey = (a: Owner, b: Owner): string => (a < b ? `${a}-${b}` : `${b}-${a}`)

export type FaceNode = {
  id: number
  photoId: string
  vec: Float32Array
  owner: Owner | null
  /** 归属已经定下来的，自动分组不改 */
  fixed: boolean
  /** 排除过的人物 */
  not: Set<number> | null
  /** 只提供特征，不占照片里的位置（确认过、但还没对上位置的脸） */
  anchor?: boolean
}

export class FaceIndex {
  readonly nodes = new Map<number, FaceNode>()
  private readonly byPhoto = new Map<string, FaceNode[]>()
  /** 归属被自动分组改过的脸 */
  readonly touched = new Set<number>()

  /** newPerson：新开一个匿名人物，返回编号；apart：主人分开过的每两个人（pairKey） */
  constructor(nodes: Iterable<FaceNode>, private readonly newPerson: () => Owner, private readonly apart: ReadonlySet<string> = new Set()) {
    for (const n of nodes) {
      this.nodes.set(n.id, n)
      if (n.anchor) continue
      const list = this.byPhoto.get(n.photoId)
      if (list) list.push(n)
      else this.byPhoto.set(n.photoId, [n])
    }
  }

  /** 相近的脸，最像的在前；同一张照片里的是别人，不算 */
  private neighbours(f: FaceNode): { node: FaceNode; sim: number }[] {
    const out: { node: FaceNode; sim: number }[] = []
    for (const node of this.nodes.values()) {
      if (node.photoId === f.photoId) continue
      const sim = similarity(f.vec, node.vec)
      if (sim >= MIN_SIMILARITY) out.push({ node, sim })
    }
    return out.sort((a, b) => b.sim - a.sim)
  }

  /** 同一张照片里已经归了 owner 的另一张脸 */
  private rival(f: FaceNode, owner: Owner): FaceNode | null {
    return this.byPhoto.get(f.photoId)?.find((n) => n !== f && n.owner === owner) ?? null
  }

  private likeness(f: FaceNode, owner: Owner): number {
    let best = -1
    for (const n of this.nodes.values()) {
      if (n.owner === owner && n.photoId !== f.photoId) best = Math.max(best, similarity(f.vec, n.vec))
    }
    return best
  }

  private set(f: FaceNode, owner: Owner | null) {
    f.owner = owner
    this.touched.add(f.id)
  }

  /**
   * 给一张脸找归属。
   * - last 为 false 时，附近的脸不够多就先不定，返回 defer，等其他脸都分完再试
   * - settle 是解散小组后重新找归属，不新开组；match 是人工纠错，只给目标找空位
   * - retry 是要跟着重新试的：附近还没有归属的旧脸，或被更像的脸挤掉位置的脸
   */
  place(id: number, last: boolean, mode: 'group' | 'settle' | 'match' = 'group'): { defer: boolean; retry: number[]; opened?: Owner } {
    const none = { defer: false, retry: [] as number[] }
    const f = this.nodes.get(id)
    if (!f || f.fixed || f.anchor || f.owner) return none
    const near = this.neighbours(f)
    if (!near.length) return none
    const free = mode === 'match' ? [] : near.filter((n) => !n.node.owner && !n.node.fixed)
    const retry = free.map((n) => n.node.id)
    if (!last && near.length + 1 < MIN_FACES) return { defer: true, retry }

    // 每个人物里最像的一张，最像的人物在前
    const owners = new Map<Owner, number>()
    for (const { node, sim } of near) if (node.owner && !owners.has(node.owner) && !f.not?.has(node.owner)) owners.set(node.owner, sim)
    for (const [owner, sim] of owners) {
      // 一张照片里同一个人只有一张脸：位置已经有人占了，更像的那张留下
      const rival = this.rival(f, owner)
      if (rival && (mode === 'match' || rival.fixed || this.likeness(rival, owner) >= this.likeness(f, owner))) continue
      if (this.unsure(f, owner, sim, owners)) return { defer: false, retry }
      if (rival) {
        this.set(rival, null)
        retry.push(rival.id)
      }
      this.set(f, owner)
      return { defer: false, retry }
    }
    // 附近都是别人的脸时不新开：新组里只会有它自己
    if (mode !== 'group' || new Set(free.map((n) => n.node.photoId)).size + 1 < MIN_FACES) return { defer: false, retry }
    const opened = this.newPerson()
    this.set(f, opened)
    return { defer: false, retry, opened }
  }

  /** 和主人分开过的另一个人也差不多像，分不清是谁。那个人在这张照片里已经有脸的不算 */
  private unsure(f: FaceNode, owner: Owner, sim: number, owners: ReadonlyMap<Owner, number>): boolean {
    for (const [other, s] of owners) {
      if (other !== owner && sim - s < AMBIGUOUS_MARGIN && this.apart.has(pairKey(owner, other)) && !this.rival(f, other)) return true
    }
    return false
  }

  /** 新开的组最后没凑够张数（附近的脸各自跟了更像的）：解散，里面的脸跟着附近的归属走，没有就留着不归 */
  settle(group: Owner): void {
    const members = [...this.nodes.values()].filter((n) => n.owner === group && !n.fixed)
    if (!members.length || members.length >= MIN_FACES) return
    for (const n of members) this.set(n, null)
    const queue = members.map((n) => n.id)
    // 挤掉别人位置的，被挤掉的那张也再找一次
    for (let i = 0; i < queue.length && i < 20; i++) {
      for (const id of this.place(queue[i], true, 'settle').retry) {
        if (this.touched.has(id) && !this.nodes.get(id)?.owner && !queue.includes(id)) queue.push(id)
      }
    }
  }
}

/** 逐张分组的进度；每调一次 step 处理一张，中间可以停下来让别的请求先走 */
export class FacePlacer {
  private readonly first: number[]
  private readonly second: number[] = []
  // 每张脸最多重试几次，保证能停下
  private readonly tries = new Map<number, number>()
  private readonly opened = new Set<Owner>()

  constructor(ids: Iterable<number>) {
    this.first = [...ids]
  }

  get left(): number {
    return this.first.length + this.second.length
  }

  step(index: FaceIndex): void {
    const last = !this.first.length
    const id = (last ? this.second : this.first).shift()
    if (id === undefined) return
    const { defer, retry, opened } = index.place(id, last)
    if (opened) this.opened.add(opened)
    if (defer) this.second.push(id)
    this.tries.set(id, (this.tries.get(id) ?? 0) + 1)
    for (const r of retry) {
      const n = this.tries.get(r) ?? 0
      // 没归属的旧脸跟着试一次；被挤掉位置的再试一次
      const evicted = index.touched.has(r) && !index.nodes.get(r)?.owner
      if (n >= (evicted ? 3 : 1)) continue
      this.tries.set(r, n + 1)
      ;(last ? this.second : this.first).push(r)
    }
    if (this.left) return
    for (const group of this.opened) index.settle(group)
    this.opened.clear()
  }
}

// ---------- 重新分析后，把确认过的脸对回新找到的脸 ----------

export type Box = { x: number; y: number; w: number; h: number }

export function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (w <= 0 || h <= 0) return 0
  return (w * h) / (a.w * a.h + b.w * b.h - w * h)
}

type MarkLike = { id: number; box: Box; fingerprint: string | null; model: string | null; vec: Float32Array | null }
type FaceLike = { box: Box; vec: Float32Array }

// 旧 MT 记录只有文件大小和修改时间。只用于同一照片内的对位，绝不证明模型相同。
function samePicture(old: string | null, current: string) {
  if (old === current) return true
  if (!old || old.startsWith('[') === current.startsWith('[')) return false
  const [full, legacy] = old.startsWith('[') ? [old, current] : [current, old]
  const [size, time] = JSON.parse(full)
  return size != null && !!time && legacy === `${size}:${time}`
}

/**
 * 返回 mark id → 新脸的下标；对不上的不在里面。
 * 原图没变：按位置对。原图变过（裁剪、旋转、换了内容）：位置不可信，只按同一模型的特征对，换了模型就对不上
 */
export function matchMarks(marks: MarkLike[], faces: FaceLike[], fingerprint: string, model: string): Map<number, number> {
  const candidates = new Map<number, number>()
  const uses = new Uint32Array(faces.length)
  for (const m of marks) {
    const moved = !samePicture(m.fingerprint, fingerprint)
    faces.forEach((f, i) => {
      if (moved && (m.model !== model || !m.vec)) return
      const score = moved ? similarity(m.vec!, f.vec) : overlap(m.box, f.box)
      if (score >= (moved ? SAME_FACE_SIMILARITY : SAME_FACE_OVERLAP)) {
        candidates.set(m.id, candidates.has(m.id) ? -1 : i)
        uses[i]++
      }
    })
  }
  // 一个旧框能对上多张新脸，或几条旧记录争同一张脸，都不能凭返回顺序决定。
  for (const [mark, face] of candidates) if (face < 0 || uses[face] !== 1) candidates.delete(mark)
  return candidates
}

/**
 * 把一个人物里的脸按像不像排：最不同的两头分在两端，人多的一头在前。
 * 混进了另一个人时，那个人的脸会排在一起，可以连着选中
 */
export function alikeOrder(vecs: Float32Array[]): number[] {
  const order = vecs.map((_, i) => i)
  if (vecs.length < 3) return order
  const size = vecs[0].length
  const mean = new Float32Array(size)
  for (const v of vecs) for (let i = 0; i < size; i++) mean[i] += v[i] / vecs.length
  const rows = vecs.map((v) => v.map((x, i) => x - mean[i]))
  // 差别最大的方向（第一主成分），从离平均最远的那张开始迭代
  let axis = rows.reduce((far, r) => (similarity(r, r) > similarity(far, far) ? r : far))
  for (let round = 0; round < 30; round++) {
    const next = new Float32Array(size)
    for (const r of rows) {
      const p = similarity(r, axis)
      for (let i = 0; i < size; i++) next[i] += p * r[i]
    }
    const length = Math.sqrt(similarity(next, next))
    if (!length) return order
    axis = next.map((x) => x / length)
  }
  const at = rows.map((r) => similarity(r, axis))
  order.sort((a, b) => at[a] - at[b] || a - b)
  const middle = at[order[order.length >> 1]]
  return middle - at[order[0]] > at[order[order.length - 1]] - middle ? order.reverse() : order
}

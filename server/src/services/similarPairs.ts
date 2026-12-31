/**
 * 只把彼此直接命中的照片放在一组。按分数从高到低，先取尚未分组的一对，
 * 再从两者共同的候选里扩充。同一张只归入一组。
 */
export function similarGroups(edges: [string, string][]): string[][] {
  const neighbors = new Map<string, Set<string>>()
  const link = (a: string, b: string) => {
    if (!neighbors.has(a)) neighbors.set(a, new Set())
    neighbors.get(a)!.add(b)
  }
  for (const [a, b] of edges) {
    link(a, b)
    link(b, a)
  }
  const result: string[][] = []
  const placed = new Set<string>()
  for (const [a, b] of edges) {
    if (placed.has(a) || placed.has(b)) continue
    const group = [a, b]
    for (const id of neighbors.get(a)!) {
      if (!placed.has(id) && group.every((member) => neighbors.get(member)!.has(id))) group.push(id)
    }
    for (const member of group) placed.add(member)
    result.push(group)
  }
  return result
}

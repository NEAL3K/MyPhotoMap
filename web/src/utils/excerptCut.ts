/** 一个字在页面上的位置，只用到这几项 */
export type CharBox = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

const JOINER = /^[\p{M}\u200d\ufe0e\ufe0f\u{1f3fb}-\u{1f3ff}]/u
const WORD_END = /[\p{Script=Latin}\p{N}'’_-]+$/u
const WORD_START = /^[\p{Script=Latin}\p{N}'’_-]/u

/** end 是否落在一个字中间（代理对、组合附标、表情连接符） */
function splits(text: string, end: number) {
  const next = text.codePointAt(end) ?? 0
  return (next >= 0xdc00 && next <= 0xdfff) || JOINER.test(text.slice(end)) || text[end - 1] === '\u200d'
}

/**
 * 说明超过几行时，算出前面留多少个字，让「… 全文」紧接在最后一行的文字后面，又不会多占一行。
 * boxOf 给出原文按完整宽度排版时每个字的位置（折叠掉的空白没有位置）；rowEnd(n) 是第 n 行（从 1 起）的下边界；
 * edge 是最后一行的文字最多排到哪里，已让出「… 全文」的宽度。
 */
export function excerptCut(text: string, boxOf: (i: number) => CharBox | undefined, rowEnd: (row: number) => number, rows: number, edge: number): number {
  const within = (box: CharBox, row: number) => (box.top + box.bottom) / 2 < rowEnd(row)
  // 二分找出第一个排到限定行数以外的字
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    let i = mid
    while (i < hi && !boxOf(i)) i++
    if (i < hi && within(boxOf(i)!, rows)) lo = i + 1
    else hi = mid
  }
  let end = lo
  const trim = () => { while (end > 0 && (/\s/.test(text[end - 1]) || splits(text, end))) end-- }
  for (trim(); end > 0; end--, trim()) {
    const box = boxOf(end - 1)
    // 最后一行是空行时停在上一行末尾，「… 全文」在那一行放不下会自己换到空行
    if (box && (box.right <= edge || within(box, rows - 1))) break
  }
  // 不截断西文单词；一个词就占满整行时只能从中间断开
  const word = WORD_START.test(text.slice(end)) ? WORD_END.exec(text.slice(0, end)) : null
  const start = word && boxOf(word.index)
  const before = word && word.index > 0 ? boxOf(word.index - 1) : undefined
  if (word && start && before && !within(start, rows - 1) && !within(before, rows - 1)) {
    end = word.index
    trim()
  }
  return end
}

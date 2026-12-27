/** 复制文字到剪贴板，返回是否成功 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* 退回下面的方式 */ }

  // 非安全上下文（如局域网 http）没有 clipboard API，用临时文本框兜底；选中文本框会带走焦点，用完还回去
  const focused = document.activeElement as HTMLElement | null
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.cssText = 'position:fixed;top:-100px;opacity:0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { ok = false }
  ta.remove()
  focused?.focus?.({ preventScroll: true })
  return ok
}

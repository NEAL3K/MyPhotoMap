import type { Directive, DirectiveBinding } from 'vue'
import { computePosition, flip, shift, offset, autoUpdate, type Placement } from '@floating-ui/dom'

/**
 * v-tooltip：全局统一的悬浮提示，替代浏览器原生 title。
 *
 *   v-tooltip="'文字'"            默认显示在元素上方
 *   v-tooltip.bottom="text"       .top / .bottom / .left / .right 指定位置（空间不够时自动翻转）
 *   v-tooltip.bottom.dark="text"  .dark 使用深色外观（用于始终深色的查看器）
 *   v-tooltip.overflow="text"     .overflow 只在元素文字被截断（显示不全）时才显示，用于单行省略的标签
 *
 * 值为 null / undefined / false / '' 时不显示。整个页面共用一个气泡，同一时间最多显示一个。
 */

type TooltipValue = string | null | undefined | false

interface TipState {
  text: string
  placement: Placement
  dark: boolean
  /** 只在宿主文字被截断时显示（悬浮时按当时的实际宽度判断） */
  overflow: boolean
  /** aria-label 是否由本指令补上的（宿主原本没有时才补，之后随文字更新） */
  ownLabel: boolean
  onEnter: (e: PointerEvent) => void
  onFocus: () => void
  onHide: () => void
}

const SHOW_DELAY = 100

const states = new WeakMap<HTMLElement, TipState>()

let bubble: HTMLDivElement | null = null
let current: HTMLElement | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let timerHost: HTMLElement | null = null
let stopAutoUpdate: (() => void) | undefined
let seq = 0
let uid = 0

function ensureBubble(): HTMLDivElement {
  if (!bubble) {
    bubble = document.createElement('div')
    bubble.className = 'app-tooltip'
    bubble.setAttribute('role', 'tooltip')
    bubble.style.display = 'none'
    bubble.id = `app-tooltip-${Date.now().toString(36)}-${++uid}`
    document.body.appendChild(bubble)
  }
  return bubble
}

function parse(binding: DirectiveBinding<TooltipValue>) {
  const m = binding.modifiers
  const side = m.bottom ? 'bottom' : m.left ? 'left' : m.right ? 'right' : 'top'
  return {
    text: typeof binding.value === 'string' ? binding.value : '',
    placement: side as Placement,
    dark: !!m.dark,
    overflow: !!m.overflow,
  }
}

/** 宿主文字是否显示不全（单行省略时 scrollWidth 大于可见宽度；多行截断时 scrollHeight 大于可见高度） */
function isTruncated(host: HTMLElement) {
  if (host.scrollWidth > host.clientWidth + 1) return true
  const clamp = getComputedStyle(host).getPropertyValue('-webkit-line-clamp')
  return !!clamp && clamp !== 'none' && host.scrollHeight > host.clientHeight + 1
}

function onKeydown(e: KeyboardEvent) {
  // 只收起提示，不拦截：Esc 仍然交给查看器、对话框处理
  if (e.key === 'Escape') hide()
}

function onScroll() {
  hide()
}

async function position(host: HTMLElement) {
  if (!bubble || current !== host) return
  if (!host.isConnected) {
    hide()
    return
  }
  const { x, y } = await computePosition(host, bubble, {
    strategy: 'fixed',
    placement: states.get(host)?.placement ?? 'top',
    middleware: [offset(8), flip(), shift({ padding: 8 })],
  })
  if (bubble && current === host) {
    bubble.style.left = `${x}px`
    bubble.style.top = `${y}px`
  }
}

// 挂在 body 上的提示继承大图、地点窗口等局部的夜间外观。整页外观由样式跟随 html。
export function localDarkTip(host?: HTMLElement) {
  return !!host?.closest('.dark:not(html)')
}

function applyContent(host: HTMLElement) {
  const st = states.get(host)
  if (!st || !bubble) return
  bubble.textContent = st.text
  bubble.classList.toggle('tooltip-dark', st.dark || localDarkTip(host))
  // 人物、选片夹、地点、图库页里的提示跟着页面的字号
  bubble.classList.toggle('page-text', !!host.closest('.page-text'))
}

async function show(host: HTMLElement) {
  const st = states.get(host)
  if (!st || !st.text || !host.isConnected) return
  // 文字完整可见时提示只是重复一遍，不显示
  if (st.overflow && !isTruncated(host)) return
  if (current === host && bubble?.classList.contains('is-on')) return
  hide()
  const my = ++seq
  const el = ensureBubble()
  current = host
  applyContent(host)
  el.style.visibility = 'hidden'
  el.style.display = 'block'
  host.setAttribute('aria-describedby', el.id)
  await position(host)
  // 定位期间已被隐藏或切换到别的元素
  if (my !== seq || current !== host) return
  el.style.visibility = ''
  el.classList.add('is-on')
  // 滚动期间只重新定位尺寸变化；任何祖先滚动都会收起提示
  stopAutoUpdate = autoUpdate(host, el, () => void position(host), { ancestorScroll: false })
  window.addEventListener('keydown', onKeydown, true)
  window.addEventListener('scroll', onScroll, true)
}

function hide() {
  clearTimeout(timer)
  timer = undefined
  timerHost = null
  seq++
  stopAutoUpdate?.()
  stopAutoUpdate = undefined
  window.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('scroll', onScroll, true)
  if (current) {
    current.removeAttribute('aria-describedby')
    current = null
  }
  if (bubble) {
    bubble.classList.remove('is-on')
    bubble.style.display = 'none'
    bubble.style.visibility = ''
  }
}

function syncLabel(el: HTMLElement, st: TipState) {
  if (st.ownLabel) {
    if (st.text) el.setAttribute('aria-label', st.text)
    else {
      el.removeAttribute('aria-label')
      st.ownLabel = false
    }
    return
  }
  // 没有文字内容、也没有自己 aria-label 的元素（图标按钮），用提示文字作为可访问名称
  if (st.text && !el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !el.textContent?.trim()) {
    el.setAttribute('aria-label', st.text)
    st.ownLabel = true
  }
}

function update(el: HTMLElement, binding: DirectiveBinding<TooltipValue>) {
  const st = states.get(el)
  if (!st) return
  const next = parse(binding)
  st.text = next.text
  st.placement = next.placement
  st.dark = next.dark
  syncLabel(el, st)
  if (current === el) {
    if (!st.text) hide()
    else {
      applyContent(el)
      void position(el)
    }
  }
}

export const vTooltip: Directive<HTMLElement, TooltipValue> = {
  mounted(el, binding) {
    const st: TipState = {
      ...parse(binding),
      ownLabel: false,
      onEnter(e) {
        if (e.pointerType === 'touch') return
        clearTimeout(timer)
        timerHost = el
        timer = setTimeout(() => void show(el), SHOW_DELAY)
      },
      onFocus() {
        // 只在键盘聚焦时显示；鼠标点击造成的聚焦不弹提示
        let visible = true
        try {
          visible = el.matches(':focus-visible')
        } catch {
          /* 旧浏览器不支持 :focus-visible 时照常显示 */
        }
        if (visible) void show(el)
      },
      onHide() {
        if (current === el || timerHost === el) hide()
      },
    }
    states.set(el, st)
    el.addEventListener('pointerenter', st.onEnter)
    el.addEventListener('focus', st.onFocus)
    el.addEventListener('pointerleave', st.onHide)
    el.addEventListener('blur', st.onHide)
    el.addEventListener('pointerdown', st.onHide)
    el.addEventListener('click', st.onHide)
    syncLabel(el, st)
  },
  updated(el, binding) {
    update(el, binding)
  },
  unmounted(el) {
    const st = states.get(el)
    if (!st) return
    el.removeEventListener('pointerenter', st.onEnter)
    el.removeEventListener('focus', st.onFocus)
    el.removeEventListener('pointerleave', st.onHide)
    el.removeEventListener('blur', st.onHide)
    el.removeEventListener('pointerdown', st.onHide)
    el.removeEventListener('click', st.onHide)
    states.delete(el)
    if (current === el || timerHost === el) hide()
  },
}

export default vTooltip

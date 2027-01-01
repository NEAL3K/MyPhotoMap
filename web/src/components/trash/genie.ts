const DURATION = 450
const COLUMNS = 48
const ROWS = 32
const SHADOW = 24
const clamp = (v: number) => Math.max(0, Math.min(1, v))
function smooth(v: number) {
  const t = clamp(v)
  return t * t * (3 - 2 * t)
}

type Rect = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
type Target = { x: number; y: number; width: number }

/**
 * 网格沿桶口到照片中心的轴排列。同一列共用轴向位置和横向比例，
 * 这样收口时整列一起到达桶口，不会有三角形跨过相邻的列翻面。
 * 轴对齐的外接矩形中，照片和阴影以外的部分由片元着色器裁掉。
 */
export function funnel(from: Rect, target: Target) {
  const dx = from.left + from.width / 2 - target.x
  const dy = from.top + from.height / 2 - target.y
  const distance = Math.hypot(dx, dy)
  const ax = distance ? dx / distance : 0
  const ay = distance ? dy / distance : -1
  const length = Math.abs(ax) * from.width + Math.abs(ay) * from.height
  const width = Math.abs(ay) * from.width + Math.abs(ax) * from.height
  const s0 = distance - length / 2
  const s1 = distance + length / 2
  const mouth = Math.min(1, target.width / width)

  function point(s: number, t: number) {
    return { x: target.x + ax * s - ay * t, y: target.y + ay * s + ax * t }
  }
  function at(u: number) {
    const f = smooth(u / 0.45)
    const g = clamp((u - 0.2) / 0.8) ** 1.8
    return (s: number, t: number) => {
      // 远端阴影也要滑进桶口，不能在最后一帧留下一截。
      const slide = (s - s0 - g * Math.max(0, s - s1)) * s1 / length
      // 图标在照片里面时，背后的角先平滑收回，不能在第一帧跳到图标。
      const x = Math.max((1 - f) * s + f * slide - g * s1, (1 - f) * Math.min(s, 0))
      const scale = 1 - f * (1 - mouth) * (1 - smooth(x / s1))
      const inset = Math.sign(t) * Math.max(0, Math.abs(t) - width / 2)
      return point(x, (t - g * inset) * scale)
    }
  }
  const grid = (n: number, count: number, lo: number, hi: number) =>
      lo - SHADOW + (hi - lo + 2 * SHADOW) * n / count
  const columns = Array.from({ length: COLUMNS + 1 }, (_, i) => grid(i, COLUMNS, s0, s1))
  const rows = Array.from({ length: ROWS + 1 }, (_, j) => grid(j, ROWS, -width / 2, width / 2))
  return { columns, rows, point, at }
}

const vertex = `#version 300 es
layout(location=0) in vec2 position;
layout(location=1) in vec2 uv;
out vec2 coord;
void main() {
  gl_Position = vec4(position, 0., 1.);
  coord = uv;
}`

// 用屏幕像素的导数给照片边界抗锯齿。输出预乘透明度，阴影随网格一起收窄。
const fragment = `#version 300 es
precision highp float;
in vec2 coord;
uniform sampler2D photo;
uniform vec2 size;
uniform float opacity;
out vec4 color;
void main() {
  vec2 edge = (abs(coord - .5) - .5) * size;
  float d = max(edge.x, edge.y);
  float aa = max(.001, .5 * fwidth(d));
  float cover = 1. - smoothstep(-aa, aa, d);
  float shade = opacity * (1. - smoothstep(0., ${SHADOW}.0, length(max(edge, 0.))));
  color = vec4(texture(photo, coord).rgb * cover, cover + (1. - cover) * shade);
}`

function createRenderer() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { depth: false, antialias: true })
  const photo = document.createElement('canvas')
  const ctx = photo.getContext('2d')
  if (!gl || !ctx) return null
  canvas.setAttribute('aria-hidden', 'true')
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:3;pointer-events:none'
  const program = gl.createProgram()
  if (!program) return null
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  const size = gl.getUniformLocation(program, 'size')
  const opacity = gl.getUniformLocation(program, 'opacity')
  const stride = COLUMNS + 1
  const vertices = new Float32Array(stride * (ROWS + 1) * 4)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, vertices.byteLength, gl.DYNAMIC_DRAW)
  for (const i of [0, 1]) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, 2, gl.FLOAT, false, 16, 8 * i)
  }
  const indices = []
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLUMNS; i++) {
      const k = j * stride + i
      indices.push(k, k + 1, k + stride, k + 1, k + stride + 1, k + stride)
    }
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  const limit = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number

  function prepare(img: HTMLImageElement, from: Rect, host: HTMLElement, target: Target) {
    const bounds = host.getBoundingClientRect()
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.ceil(bounds.width * ratio)
    canvas.height = Math.ceil(bounds.height * ratio)
    gl.viewport(0, 0, canvas.width, canvas.height)
    const k = Math.min(ratio, limit / Math.max(from.width, from.height))
    photo.width = Math.ceil(from.width * k)
    photo.height = Math.ceil(from.height * k)
    ctx.drawImage(img, 0, 0, photo.width, photo.height)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, photo)
    gl.generateMipmap(gl.TEXTURE_2D)
    if (gl.getError() !== gl.NO_ERROR) return null
    gl.uniform2f(size, from.width, from.height)
    const mesh = funnel(from, target)
    const { columns, rows } = mesh
    let index = 0
    for (const t of rows) for (const s of columns) {
      const p = mesh.point(s, t)
      vertices[index + 2] = (p.x - from.left) / from.width
      vertices[index + 3] = (p.y - from.top) / from.height
      index += 4
    }
    host.append(canvas)
    return (u: number) => {
      const transform = mesh.at(u)
      let index = 0
      for (const t of rows) for (const s of columns) {
        const p = transform(s, t)
        vertices[index] = 2 * (p.x - bounds.left) / bounds.width - 1
        vertices[index + 1] = 1 - 2 * (p.y - bounds.top) / bounds.height
        index += 4
      }
      gl.uniform1f(opacity, 0.45 * smooth(u * DURATION / 80))
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0)
    }
  }
  return { canvas, prepare }
}

let renderer: ReturnType<typeof createRenderer> | undefined
let finish: (() => void) | undefined
let bounce: Animation | undefined

export function stopGenie() {
  finish?.()
  bounce?.cancel()
}

export function prepareGenie() {
  if (renderer !== undefined) return
  try { renderer = createRenderer() } catch { renderer = null }
}

/** 保存当前画面后立即交还翻页操作。下一张开始时结束上一张，包括倒放的等待。 */
export function genie(img: HTMLImageElement, from: DOMRect, can: HTMLElement, back = false): Promise<void> {
  stopGenie()
  const host = can.closest<HTMLElement>('.main-view, .cv .view')
  const icon = can.querySelector('svg')
  if (!host || !icon || !from.width || !from.height || !img.complete || !img.naturalWidth) return Promise.resolve()
  prepareGenie()
  if (!renderer) return Promise.resolve()
  const box = icon.getBoundingClientRect()
  // 快捷键调用时顶栏可能还在滑入，取它停稳后的桶口。
  const top = can.closest('.top-actions')
  const offset = top ? parseFloat(getComputedStyle(top).translate.split(' ')[1]) || 0 : 0
  const target = { x: box.left + box.width / 2, y: box.top + box.height / 2 - offset, width: box.width / 2 }
  const { canvas, prepare } = renderer
  let draw
  try { draw = prepare(img, from, host, target) } catch { return Promise.resolve() }
  if (!draw) return Promise.resolve()
  const render = draw
  const lid = icon.querySelector('path')?.animate([
    { transform: 'rotate(0deg)' }, { transform: 'rotate(-42deg)', offset: 0.2 },
    { transform: 'rotate(-42deg)', offset: 0.93 }, { transform: 'rotate(0deg)' },
  ], { duration: DURATION, direction: back ? 'reverse' : 'normal' })

  // 对照的最后一张会立即隐藏说明栏。只让桶覆盖继承的 visibility，
  // 吸入时保持原位，回弹后自动恢复继承，不延迟换图或撤销。
  if (!back) {
    bounce = icon.animate({ visibility: ['visible', 'visible'], scale: [1, 1.18, 1] },
      { delay: DURATION, duration: 180, fill: 'backwards' })
  }

  return new Promise(resolve => {
    let raf = 0
    const start = performance.now()
    const done = () => {
      cancelAnimationFrame(raf)
      lid?.cancel()
      canvas.remove()
      finish = undefined
      resolve()
    }
    finish = done
    function frame(now: number) {
      const u = clamp((now - start) / DURATION)
      if (!host?.isConnected || u === 1) {
        done()
        return
      }
      render(back ? 1 - u : u)
      raf = requestAnimationFrame(frame)
    }
    frame(start)
  })
}

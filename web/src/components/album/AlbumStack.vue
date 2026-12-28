<template>
  <div class="stack" :class="[{ 'is-empty': empty }, enter && `enter-${enter}`]" aria-hidden="true">
    <!-- 数组第一张是封面，叠在最上面：倒着渲染，后渲染的压在上面 -->
    <div v-for="p in shown" :key="p.key" class="pr" :class="`depth-${p.depth}`">
      <img v-if="p.url" :key="p.url" :ref="(el) => watchImg(el as HTMLImageElement | null, p.url!)" :src="p.url" alt=""
        loading="lazy" decoding="async" draggable="false" :class="imgClass(p.url)" @load="onLoad(p.url)" />
      <span v-else class="blank"></span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 相册墙上的“叠放相纸”：最多 3 张，第一张在最上；悬停时下面两张向两侧散开，
 * 由使用它的页面通过 .depth-N 写散开的样式（见 AlbumWall）。没有照片的相册画一张空白相纸。只用缩略图，不读原图。
 *
 * 入场（enter）：wait = 先藏着等待；full = 整叠相纸由上而下轻落，落位的同时下面两张顺势张开、露出边；
 * short = 滚入视口时的简短版；born = 新建相册：三张相纸从上方错开依次轻落叠成一叠，封面的图片随后淡入，落定后整叠泛起一次很轻的暖光。
 * 起始延迟由外层写在 --enter-delay 上（会被继承）。不传则直接静止呈现。
 * 缩略图先以空白纸面出现，加载完成后再淡入；浏览器缓存里已就绪的图直接显示，不闪。
 */
import { computed, reactive } from 'vue'

// urls：从上到下的缩略图地址；null 表示照片还没取到（占位）
const props = defineProps<{ urls: (string | null)[]; empty?: boolean; enter?: 'wait' | 'full' | 'short' | 'born' }>()

const shown = computed(() => {
  const list = props.empty ? [null] : props.urls
  return list.map((url, depth) => ({ url, depth, key: depth })).reverse()
})

// ---- 缩略图淡入 ----
// fade：打开页面后才加载完，淡入；instant：挂载时已在缓存里就绪，直接显示
const ready = reactive<Record<string, 'fade' | 'instant'>>({})

function watchImg(img: HTMLImageElement | null, url: string) {
  if (img && !ready[url] && img.complete && img.naturalWidth > 0) ready[url] = 'instant'
}

function onLoad(url: string) {
  if (!ready[url]) ready[url] = 'fade'
}

const imgClass = (url: string) => (ready[url] ? ['is-ready', `is-${ready[url]}`] : '')
</script>

<style scoped>
.stack {
  position: relative;
  /* 固定成一个层叠上下文，并且压在卡片的标题之上：
     否则入场动画播放时 .stack 因动画而自成层叠上下文，播完这层上下文消失，下面几张相纸的 z-index 就“漏”到外层，
     相纸的投影在动画结束那一帧突然盖到标题和日期上，看上去像整张卡片被“压实”了一下 */
  z-index: 1;
  aspect-ratio: 4 / 3;
  margin: 14px 18px 18px 4px;
}

.pr {
  position: absolute;
  inset: 0;
  padding: 6px;
  background: var(--card-paper);
  box-shadow: var(--card-shadow);
  transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.pr img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0; /* 加载完成前只露出纸面 */
}

.pr img.is-ready {
  opacity: 1;
}

.pr img.is-fade {
  transition: opacity 0.2s ease-out;
}

.blank {
  display: block;
  width: 100%;
  height: 100%;
  background: color-mix(in srgb, var(--p-line) 55%, transparent);
}

.is-empty .blank {
  background: none;
  border: 1px dashed var(--p-line);
}

/* depth 0 = 最上面（封面），1 = 中间，2 = 最底下 */
/* 平移量按 --stack-scale 缩放：比相册墙小的预览用它等比缩小静止错位和展开幅度，默认 1 */
.depth-2 {
  z-index: 1;
  transform: rotate(-4deg) translate(calc(-6px * var(--stack-scale, 1)), calc(4px * var(--stack-scale, 1)));
}
.depth-1 {
  z-index: 2;
  transform: rotate(3deg) translate(calc(8px * var(--stack-scale, 1)), calc(-2px * var(--stack-scale, 1)));
}
.depth-0 {
  z-index: 3; /* 封面始终压在最前 */
}

/* 悬停 / 键盘聚焦：下面两张相纸微微张开，封面轻轻抬起（克制的幅度）。
   由使用页面在悬停目标（叠放本身或它的外层）上加 .stack-host；外层不是链接本身时，按直接放在它里面的链接是否聚焦 */
.stack-host:hover .depth-2,
.stack-host:focus-visible .depth-2,
.stack-host:has(> :focus-visible) .depth-2 {
  transform: rotate(-6.5deg) translate(calc(-16px * var(--stack-scale, 1)), calc(5px * var(--stack-scale, 1)));
}
.stack-host:hover .depth-1,
.stack-host:focus-visible .depth-1,
.stack-host:has(> :focus-visible) .depth-1 {
  transform: rotate(5.5deg) translate(calc(18px * var(--stack-scale, 1)), calc(-4px * var(--stack-scale, 1)));
}
.stack-host:hover .depth-0,
.stack-host:focus-visible .depth-0,
.stack-host:has(> :focus-visible) .depth-0 {
  transform: translateY(calc(-3px * var(--stack-scale, 1)));
}

/* ---- 入场 ----
   只写起点：终点是元素本来的 transform / opacity，所以播完不留痕迹，悬停散开照旧走上面的 transition。
   fill 只用 backwards（延迟期间停在起点），不用 forwards，免得盖住悬停的 transform。
   曲线单调减速、没有过冲，到位后干脆刹停，不回弹。
   整叠、底下两张与标题的动画在同一时刻结束（延迟 + 时长相等），结束那一帧不会先后各“落一下”。 */
.stack {
  --ease-stop: cubic-bezier(0.16, 1, 0.3, 1);
  --dur: 480ms; /* 整叠落位的时长，也是整段入场的总长 */
  --d1: 140ms; /* 中间相纸开始张开的延迟 */
  --l1: 340ms; /* 中间相纸张开的时长，d1 + l1 = dur */
  --d2: 160ms;
  --l2: 320ms;
  --drop-y: -30px; /* 落下前比静止位高多少 */
  --drop-scale: 0.96;
}

.stack.enter-short {
  --dur: 340ms;
  --d1: 70ms;
  --l1: 270ms;
  --d2: 90ms;
  --l2: 250ms;
  --drop-y: -18px;
  --drop-scale: 0.975;
}

.stack.enter-wait {
  opacity: 0;
}

.stack.enter-full,
.stack.enter-short {
  animation: stack-drop var(--dur) var(--ease-stop) backwards;
  animation-delay: var(--enter-delay, 0ms);
}

/* 底下两张起初齐整地藏在封面正后方，落位过程中展开到各自的静止角度 */
.stack.enter-full .depth-1,
.stack.enter-short .depth-1 {
  animation: pr-spread var(--l1) var(--ease-stop) backwards;
  animation-delay: calc(var(--enter-delay, 0ms) + var(--d1));
}
.stack.enter-full .depth-2,
.stack.enter-short .depth-2 {
  animation: pr-spread var(--l2) var(--ease-stop) backwards;
  animation-delay: calc(var(--enter-delay, 0ms) + var(--d2));
}

@keyframes stack-drop {
  from {
    opacity: 0;
    transform: translateY(var(--drop-y)) scale(var(--drop-scale));
  }
}

@keyframes pr-spread {
  from {
    transform: rotate(0deg) translate(0, 0);
  }
}

/* ---- 新建相册：相纸一张张落下 ----
   用独立的 translate / opacity 属性做动画，不碰 transform：相纸静止的倾斜角度、悬停时的散开都照旧。
   最底下的先落，封面最后落，错开 160ms；曲线和入场同一条，到位即停、不回弹。
   图片等整叠落稳了再淡入；落定后一次暖光从整叠背后泛起、约两秒褪去，没有线条也没有边框。 */
.stack.enter-born {
  --born-ease: cubic-bezier(0.22, 1, 0.36, 1);
  --born-drop: -72px; /* 落下前比静止位高多少 */
  --born-dur: 680ms;
  --born-gap: 160ms;
  --born-fade-at: 760ms; /* 封面落稳（320 + 680 = 1000ms）前一点，图片开始淡入 */
  --born-glow: color-mix(in srgb, #b88a2c 58%, transparent);
}

:global(.dark) .stack.enter-born {
  --born-glow: color-mix(in srgb, #d6ae62 44%, transparent);
}

.stack.enter-born .pr {
  animation: born-drop var(--born-dur) var(--born-ease) backwards;
}
.stack.enter-born .depth-2 {
  animation-delay: var(--enter-delay, 0ms);
}
.stack.enter-born .depth-1 {
  animation-delay: calc(var(--enter-delay, 0ms) + var(--born-gap));
}
.stack.enter-born .depth-0 {
  animation-delay: calc(var(--enter-delay, 0ms) + var(--born-gap) * 2);
}

.stack.enter-born .pr img {
  animation: born-img 420ms ease-out backwards;
  animation-delay: calc(var(--enter-delay, 0ms) + var(--born-fade-at));
}

.stack.enter-born::after {
  content: '';
  position: absolute;
  inset: 4px;
  z-index: 0; /* 在所有相纸后面，只在纸边外露出一圈柔光 */
  pointer-events: none;
  box-shadow: 0 0 44px 14px var(--born-glow);
  opacity: 0;
  animation: born-glow 2400ms ease-out backwards;
  animation-delay: calc(var(--enter-delay, 0ms) + 900ms);
}

@keyframes born-drop {
  from {
    opacity: 0;
    translate: 0 var(--born-drop);
  }
  35% {
    opacity: 1;
  }
}

@keyframes born-img {
  from {
    opacity: 0;
  }
}

@keyframes born-glow {
  from,
  to {
    opacity: 0;
  }
  22% {
    opacity: 1;
  }
}

/* 低动效：没有入场，缩略图也不淡入，悬停散开直接到位。
   下面用的是 scoped 样式里最直白的写法 html[…] .xx（编译后给 .xx 加上本组件的标记）。
   不要写成 :global(html[…]) .xx：Vue 的 scoped 会把 :global() 后面的后代部分丢掉，规则变成只作用在 <html> 上，等于没写。
   要用 :global() 就把整条选择器都包进去，像下面新建相册的那几条 */
html[data-motion='low'] .pr {
  transition: none;
}

html[data-motion='low'] .stack,
html[data-motion='low'] .stack .pr {
  animation: none;
  opacity: 1;
}

html[data-motion='low'] .pr img {
  opacity: 1;
  transition: none;
}

/* 低动效：新建的相册不落下也没有暖光（卡片整体的淡入在 AlbumWall）。 */
:global(html[data-motion='low'] .stack.enter-born .pr),
:global(html[data-motion='low'] .stack.enter-born .pr img) {
  animation: none;
}

:global(html[data-motion='low'] .stack.enter-born::after) {
  display: none;
}
</style>

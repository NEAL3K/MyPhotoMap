<template>
  <section class="first-empty" :aria-label="ui('还没有图库')">
    <div class="rope-stage" aria-hidden="true">
      <svg class="rope" viewBox="0 0 1000 80" preserveAspectRatio="none">
        <path d="M-10 10 Q 500 70 1010 10" />
      </svg>
      <div class="line">
        <div
          v-for="(p, i) in POLAROIDS"
          :key="i"
          class="pol"
          :style="p.wrapStyle"
        >
          <div class="clip"></div>
          <div class="card">
            <div class="ph">
              <div class="dev" :style="p.devStyle"></div>
              <span class="q" :style="p.qStyle">?</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="empty-copy">
      <h2 class="empty-title">{{ ui('这面墙在等第一张照片') }}</h2>
      <p class="empty-desc">{{ ui('添加一个放照片的文件夹，就能开始。') }}</p>
      <button
        type="button"
        class="empty-btn"
        :aria-label="ui('添加图库')"
        @click="openLibrary({ startAdd: true })"
      >{{ ui('添加图库') }}</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ui } from '../../composables/uiText'
import { openLibrary } from '../../composables/settingsControl'

// 沿二次贝塞尔绳子 M-10 10 Q 500 70 1010 10 放置 5 张空白相纸
const XS = [0.14, 0.32, 0.5, 0.68, 0.86]
const POLAROIDS = XS.map((x, i) => {
  const y = 10 + 120 * x * (1 - x)
  return {
    wrapStyle: {
      left: `${x * 100}%`,
      top: `${y + 4}px`,
      animationDelay: `${-i * 0.9}s`,
      animationDuration: `${3.8 + i * 0.35}s`,
    },
    devStyle: {
      animationDelay: `${i * 1.7}s`,
    },
    qStyle: {
      animationDelay: `${i * 1.3 + 0.5}s`,
    },
  }
})
</script>

<style scoped>
.first-empty {
  --fe-rope: #9c8b74;
  --fe-clip: #b48a5a;
  --fe-card: #fffdf9;
  --fe-card-shadow: 0 8px 20px rgba(45, 38, 28, 0.16);
  --fe-ph-a: #e7e1d7;
  --fe-ph-b: #f1ece4;
  --fe-q: #938a7c;
  --fe-dev: #3b352e;
  --fe-title: #2d2925;
  --fe-desc: #6e675e;
  --fe-btn-bg: #2d2925;
  --fe-btn-fg: #f7f4ee;
  --fe-btn-hover: #171513;
  --fe-focus: #6e5a44;

  max-width: 960px;
  margin: 40px auto 72px;
  padding: 28px 0 40px;
  text-align: center;
}

html.dark .first-empty {
  --fe-rope: #8a7a66;
  --fe-clip: #b48a5a;
  --fe-card: #f4f1ea;
  --fe-card-shadow: 0 8px 18px rgba(0, 0, 0, 0.45);
  --fe-ph-a: #d9d4ca;
  --fe-ph-b: #e3ded4;
  --fe-q: #a39d92;
  --fe-dev: #2b2723;
  --fe-title: #ece7df;
  --fe-desc: #a49e94;
  --fe-btn-bg: #ece7df;
  --fe-btn-fg: #171513;
  --fe-btn-hover: #ffffff;
  --fe-focus: #ece7df;
}

.rope-stage {
  position: relative;
  width: 100%;
  height: 196px;
  overflow: hidden;
  padding-top: 24px;
}

.rope {
  position: absolute;
  left: 0;
  top: 24px;
  width: 100%;
  height: 80px;
  overflow: visible;
  pointer-events: none;
}

.rope path {
  stroke: var(--fe-rope);
  stroke-width: 2;
  fill: none;
}

.line {
  position: absolute;
  left: 0;
  right: 0;
  top: 24px;
  height: 156px;
  pointer-events: none;
}

.pol {
  --pol-w: 92px;
  position: absolute;
  top: 0;
  width: var(--pol-w);
  margin-left: calc(var(--pol-w) / -2);
  transform-origin: 50% -6px;
  animation: fe-sway 4.2s ease-in-out infinite;
}

.clip {
  position: absolute;
  left: 50%;
  top: -14px;
  width: 10px;
  height: 20px;
  margin-left: -5px;
  background: var(--fe-clip);
  border-radius: 2px;
  box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.18);
}

.card {
  background: var(--fe-card);
  padding: 7px 7px 22px;
  border-radius: 2px;
  box-shadow: var(--fe-card-shadow);
}

.ph {
  position: relative;
  height: 78px;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: repeating-linear-gradient(135deg, var(--fe-ph-a) 0 6px, var(--fe-ph-b) 6px 12px);
  color: var(--fe-q);
  font-size: 24px;
  font-weight: 700;
}

.q {
  opacity: 0;
  animation: fe-qp 6s ease-in-out infinite;
}

.dev {
  position: absolute;
  inset: 0;
  background: var(--fe-dev);
  opacity: 0;
  animation: fe-dev 9s ease-in-out infinite;
}

@keyframes fe-sway {
  0%, 100% { transform: rotate(-4deg); }
  50% { transform: rotate(4deg); }
}

@keyframes fe-qp {
  0%, 60%, 100% { opacity: 0; }
  70%, 85% { opacity: 1; }
}

@keyframes fe-dev {
  0%, 40%, 100% { opacity: 0; }
  48% { opacity: 0.85; }
  62% { opacity: 0; }
}

.empty-copy {
  margin-top: 12px;
  padding: 0 24px;
}

.empty-title {
  margin: 0 0 8px;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.4px;
  color: var(--fe-title);
}

.empty-desc {
  margin: 0 0 20px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--fe-desc);
}

.empty-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 8px 22px;
  border: 0;
  border-radius: 999px;
  background: var(--fe-btn-bg);
  color: var(--fe-btn-fg);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.2s ease;
}

.empty-btn:hover {
  background: var(--fe-btn-hover);
}

.empty-btn:focus-visible {
  outline: 2px solid var(--fe-focus);
  outline-offset: 3px;
}

/* 应用低动效设置与系统「减少动态效果」：停掉晃动、显影与问号闪烁，保留静态问号 */
html[data-motion='low'] .pol,
html[data-motion='low'] .q,
html[data-motion='low'] .dev {
  animation: none;
}

html[data-motion='low'] .q {
  opacity: 0.8;
}

html[data-motion='low'] .empty-btn {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .pol,
  .q,
  .dev {
    animation: none;
  }

  .q {
    opacity: 0.8;
  }

  .empty-btn {
    transition: none;
  }
}

@media (max-width: 560px) {
  .pol {
    --pol-w: 68px;
  }

  .ph {
    height: 56px;
    font-size: 18px;
  }

  .card {
    padding: 5px 5px 16px;
  }
}
</style>

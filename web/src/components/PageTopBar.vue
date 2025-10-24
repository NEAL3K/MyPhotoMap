<template>
  <header class="topbar dark">
    <h1 class="title-art" :data-text="title">{{ title }}</h1>
    <nav class="nav">
      <RouterLink to="/">画廊</RouterLink>
      <RouterLink to="/map">足迹</RouterLink>
      <RouterLink to="/celestial">星图</RouterLink>
    </nav>
    <div class="tools">
      <button class="btn" :class="{ 'btn--day': modelMapTheme === 'day' }" @click="handleScan" :disabled="scanning">
        {{ scanning ? '扫描中...' : '扫描' }}
      </button>
      <select class="select" :class="{ 'select--day': modelMapTheme === 'day' }" v-model="modelLang">
        <option value="zh">中文</option>
        <option value="en">English</option>
      </select>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'

type MapTheme = 'day' | 'night'
type Lang = 'zh' | 'en'

const props = defineProps<{ title: string; mapTheme: MapTheme; lang: Lang }>()
const emit = defineEmits<{
  (e: 'update:mapTheme', v: MapTheme): void
  (e: 'update:lang', v: Lang): void
}>()

const modelMapTheme = computed({ get: () => props.mapTheme, set: v => emit('update:mapTheme', v) })
const modelLang = computed({ get: () => props.lang, set: v => emit('update:lang', v) })

const scanning = ref(false)

const handleScan = async () => {
  if (scanning.value) return

  try {
    // 让用户手动输入绝对路径
    const folderPath = prompt(
      '请输入要扫描的文件夹完整路径：\n\n支持的路径示例：\n• C:\\Users\\YourName\\Pictures\n• D:\\Photos\\2023\n• E:\\Backup\\Family\n\n可以扫描任意磁盘上的文件夹',
      'C:\\Users\\YourName\\Pictures'
    )

    if (!folderPath || folderPath.trim() === '') {
      return // 用户取消了输入
    }

    const trimmedPath = folderPath.trim()

    if (!confirm(`确定要扫描文件夹 "${trimmedPath}" 吗？\n\n这将：\n• 读取其中的图片文件\n• 提取EXIF信息和地理位置\n• 生成缩略图\n• 保存到数据库（不复制原图）`)) {
      return
    }

    scanning.value = true

    // 调用扫描API，传递完整路径
    const response = await fetch('/api/scan', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        folderPath: trimmedPath
      })
    })

    if (!response.ok) {
      const errorText = await response.text()
      throw new Error(errorText || '扫描失败')
    }

    const result = await response.json()
    console.log('扫描结果:', result)

    // 显示扫描结果（若发生清理失效图片则提示）
    const cleaned = Number(result?.result?.cleaned || 0)
    const cleanedLine = cleaned > 0 ? `\n• 清理: ${cleaned} 张失效图片` : ''
    const scanMessage = `✅ 扫描完成！\n\n📊 统计结果：\n• 新增: ${result.result.added} 张照片\n• 更新: ${result.result.updated} 张照片\n• 跳过: ${result.result.skipped} 张文件\n• 错误: ${result.result.errors} 个文件${cleanedLine}\n\n🔄 页面即将刷新以显示新照片...`
    alert(scanMessage)

    // 扫描完成后自动刷新页面
    window.location.reload()

  } catch (error: any) {
    console.error('扫描错误:', error)
    alert('扫描失败: ' + (error.message || error))
  } finally {
    scanning.value = false
  }
}

</script>

<style scoped>
.topbar {
  /* 固定在顶部，覆盖在地图之上 */
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  /* 两端对齐：nav 在左，tools 在右 */
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  /* 提供充足高度，避免标题发光被裁切。但不代表实际高度 */
  min-height: 48px;
  color: var(--ui-text);
  /* border-bottom: 1px solid var(--ui-border); */
  /* 更明显的毛玻璃：增加模糊半径并确保背景半透明 */
  /* 回退色，保证有 alpha */
  /* background-color: rgba(255, 255, 255, 0.08); */
  /* 支持时使用变量混合 */
  /* background-color: color-mix(in srgb, var(--ui-bg) 20%, transparent); */
  /* ↓↓↓ 就是这两行的blur控制模糊效果 ↓↓↓ */
  /* backdrop-filter: blur(1px) saturate(120%); */
  /* -webkit-backdrop-filter: blur(px) saturate(120%); */
  /* ↑↑↑ 就是这两行的blur控制模糊效果 ↑↑↑ */
  z-index: 20;
}


/* 按钮初始弹出动画 */
@keyframes popIn {
  0% {
    opacity: 0;
    transform: scale(0.5);
  }
  60% {
    transform: scale(1.05); /* 轻微超调，增加弹性感 */
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
}

/* 动态渐变炫彩 + 霓虹光晕（参考你的样式），并保持居中不裁切 */
@keyframes gradient-flow {
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
}

/* --- 合并标题与光晕的共同样式 --- */
.title-art,
.title-art::before {
  /* 共享的动态渐变背景 */
  color: transparent;
  background-image: linear-gradient(-45deg, #ff007f, #00f2ff, #ff6c00, #4c00ff);
  -webkit-background-clip: text;
  background-clip: text;
  background-size: 300% 300%;
  animation: gradient-flow 10s ease-in-out infinite;
}

.title-art {
  /* 居中方案：绝对铺满 + 网格居中，避免 50%/-50% 的上偏问题 */
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  width: 100%;
  text-align: center;
  pointer-events: none; /* 不遮挡两侧控件点击 */

  /* 字体与排版（不过度限制具体字体，兼容中文） */
  font-size: 36px;
  font-weight: 800;
  letter-spacing: .5px;
  /* 优先使用本机已安装的方正新楷体_GBK，其次常见楷体作为后备 */
  font-family: 'FZNewKaiTi-GBK', 'FZNewKaiTi_GBK', '方正新楷体_GBK', '方正新楷体',
               'KaiTi', 'STKaiti', 'Kaiti SC', 'Kaiti TC', serif;
  line-height: 1.1;

  z-index: 1; /* 位于光晕层之上 */
}

.title-art::before {
  /* 复制文字作为光晕层 */
  content: attr(data-text);
  position: absolute;
  inset: 0; /* 覆盖整个标题区域 */
  display: grid;
  place-items: center;
  text-align: center;
  z-index: 0;

  /* 霓虹光晕效果（使用模糊滤镜） */
  filter: blur(12px);
  opacity: 0.8;
}

.nav {
  display: flex;
  gap: 24px; /* 增大间距，让链接更舒展 */
  margin: 0; /* 由 topbar 的 space-between 控制布局 */
  position: relative; /* 保证在标题光晕之上 */
  z-index: 2;
}
.nav, .nav a {
  text-decoration: none;
  color: inherit;
  /* 透明度影响易读性 */
  /* opacity: .9; */

  font-family: 'FZNewKaiTi-GBK', 'FZNewKaiTi_GBK', '方正新楷体_GBK', '方正新楷体',
               'KaiTi', 'STKaiti', 'Kaiti SC', 'Kaiti TC', serif;
  font-size: 20px;
}

/* --- 辉光与动效--- */
.nav {
  display: flex;
  gap: 24px; /* 增大间距，让链接更舒展 */
  margin: 0; /* 由 topbar 的 space-between 控制布局 */
  position: relative; /* 保证在标题光晕之上 */
  z-index: 2;
}

/* 穿透 scoped，统一样式与动效 */
.nav :deep(a) {
  position: relative; /* 为下划线动画做准备 */
  display: inline-flex;
  align-items: center;
  gap: 8px; /* 兼容图标+文字 */
  text-decoration: none;
  color: rgba(255, 255, 255, 0.7); /* 未选中时稍暗 */
  /* 与标题一致的楷体族 */
  font-family: 'FZNewKaiTi-GBK', 'FZNewKaiTi_GBK', '方正新楷体_GBK', '方正新楷体',
               'KaiTi', 'STKaiti', 'Kaiti SC', 'Kaiti TC', serif;
  font-size: 20px;
  padding: 4px 12px; /* 统一水平内边距，避免激活态引发布局位移 */
  transition: color 0.3s ease, text-shadow 0.3s ease;
  /* 初始弹出动画 */
  animation: popIn 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) backwards;
}

/* 为三个导航链接设置错列延迟 */
.nav :deep(a:nth-child(1)) { animation-delay: 0s; }    /* 画廊 */
.nav :deep(a:nth-child(2)) { animation-delay: 0.1s; }  /* 足迹 */
.nav :deep(a:nth-child(3)) { animation-delay: 0.2s; }  /* 星图 */

/* 悬停时的颜色 */
.nav :deep(a:hover) { color: #f6f9cc; }

/* 从中间展开的下划线动画（星轨） */
.nav :deep(a)::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 0;
  height: 1px;
  background-color: #f0e68c; /* 淡金色 */
  transition: width 0.3s ease-in-out;
}

.nav :deep(a:hover)::after {
  width: 100%;
}

/* 为当前被选中的导航链接添加一个沉浸式的微光背景效果 */
.nav :deep(a.router-link-exact-active),
.nav :deep(a.router-link-active) {
  color: #f0e68c;
  /* 金色高亮 */
  text-shadow: 0 0 8px rgba(240, 230, 140, 0.7);
  /* 柔和辉光 */
  background: radial-gradient(circle,
      /* 0.08代表透明度只有8%（很弱），0%表示这个颜色从圆心开始 */
      rgba(240, 230, 140, 0.08) 0%,
      /* 渐变的结束颜色和起始色相同，但透明度是 0，即完全透明。
      70% 表示从圆心到半径 70% 的位置，颜色就完全变为透明了 */
      rgba(240, 230, 140, 0) 70%);
  border-radius: 8px;
  padding: 4px 12px;
  /* 留出背景空间 */
}

.nav :deep(a.router-link-exact-active)::after,
.nav :deep(a.router-link-active)::after {
  width: 100%;
  height: 1px;
  background-color: #f0e68c;
}

.tools {
  display: flex;
  gap: 8px;
  margin-left: 0;
}

/* --- 合并按钮和下拉框的通用样式 --- */
.btn,
.select {
  border: 1px solid var(--ui-border);
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--ui-bg-elevated);
  color: var(--ui-text);  
  /* 与标题一致的楷体，并放大字号以提升可读性 */
  font-family: 'FZNewKaiTi-GBK', 'FZNewKaiTi_GBK', '方正新楷体_GBK', '方正新楷体',
               'KaiTi', 'STKaiti', 'Kaiti SC', 'Kaiti TC', serif;
  font-size: 20px;
  cursor: pointer;
  /* 核心：弹性过渡效果 */
  transition:
    transform 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275),
    background-color 0.2s ease,
    border-color 0.2s ease;
  /* 初始弹出动画（错列延迟） */
  /*只能用backwards（原因未知）。用both会导致hover里的变换无效。用forwards和none会导致cubic-bezier失效 */
  animation: popIn 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) backwards;
  /* animation-delay: 0.1s; 比按钮晚 0.1s，形成错列效果 */
}

/* 错列效果 */
.btn {
  animation-delay: 0.0s;
}
.select {
  animation-delay: 0.1s;
}

/* --- 合并hover时弹出动画 --- */
.btn:hover:not(:disabled),
.select:hover {
  background: rgba(0, 0, 0, 0);
  transform: scale(1.1);
}

/* 合并点击时缩小的效果 */
.select:active,
.btn:active:not(:disabled) {
  transform: scale(0.95);
  /* 为了让点击反馈更迅速，可以单独为 active 状态设置一个更快的过渡 */
  /* transition-duration: 0.5s; */
}

/* 合并日间模式样式 */
.btn.btn--day,
.select.select--day {
  /* 日间模式下使用浅色方案 */
  /* 按钮背景颜色 */
  background: rgba(255, 255, 255, 0.9); /* 淡淡的灰白色 */
  /* 按钮文字颜色 */
  color: #111827;
  /* 按钮边框颜色 */
  border-color: rgba(255, 255, 255, 0.9);
}

.btn.btn--day:hover:not(:disabled),
.select.select--day:hover {
  /* 不透明，完全发光 */
  background: rgb(255, 255, 255);

  /* box-shadow: [inset] <offset-x> <offset-y> <blur-radius> [spread-radius] <color>;
  inset：有就是内阴影（往里发光/凹陷），没有就是外阴影（漂浮感）。
  offset-x / offset-y：阴影在 x/y 方向的位移（px）。
  blur-radius：模糊半径，越大越柔。
  spread-radius（可选）：阴影面积向外(+)/向内(-)扩张的量。 */
  box-shadow:
    0 0 8px rgb(255, 255, 255);
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
  transform: none;
}
</style>
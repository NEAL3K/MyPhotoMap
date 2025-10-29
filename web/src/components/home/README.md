# Home Page Components

这个目录包含了首页的所有组件，实现了赛博朋克风格的照片展示界面。

## 组件概览

### 1. FloatingPhotos.vue
背景浮动照片组件，实现多层深度的3D照片浮动效果。

**主要功能**：
- 随机选取指定数量的照片（默认15张）
- 自适应算法分布照片位置，避免重叠
- 5层深度空间，每层有不同的：
  - 模糊度（近清晰，远模糊）
  - 透明度（近不透明，远透明）
  - 缩放比例（近大，远小）
- 3D翻转交互：点击照片可翻转查看另一张随机照片
- 自动切换：每6-10秒随机翻转一张照片
- GPU加速优化，使用 `transform` 和 `will-change`

**Props**：
```typescript
{
  photos: Photo[]  // 照片数组
  count?: number   // 显示数量，默认15
}
```

**性能优化**：
- 图片懒加载，透明度从0淡入
- 使用CSS 3D transforms实现GPU加速
- 响应式适配：移动端自动隐藏部分照片

### 2. MarqueeCarousel.vue
跑马灯轮播组件，实现水平无限循环滚动效果。

**主要功能**：
- 无缝循环滚动（复制内容实现）
- 照片框规格：
  - 固定高度：450px（桌面）/ 360px（平板）/ 300px（手机）
  - 宽度：400px，保持照片比例
- 动态霓虹边框，渐变色循环动画
- 悬停效果：
  - 减速至原速度的30%
  - 显示照片信息（标题、日期）
  - 轻微放大（scale: 1.05）
- 随机故障效果（glitch）：30%概率触发
- 扫描线动画，增强科技感

**Props**：
```typescript
{
  photos: Photo[]  // 照片数组
  speed?: number   // 滚动速度(px/s)，默认50
}
```

**视觉效果**：
- 霓虹边框：紫/蓝/粉渐变，3秒循环
- 扫描线：青色光线从上往下扫描
- 故障效果：色调偏移 + 位移抖动
- 磨砂玻璃背景：`backdrop-filter: blur(10px)`

### 3. Home.vue
首页容器组件，整合所有子组件。

**主要功能**：
- 赛博朋克渐变背景（深紫到黑色）
- Canvas粒子系统：
  - 100个粒子随机漂移
  - 距离<120px时绘制连线
  - 页面不可见时自动暂停
- 巨大的渐变标题，带霓虹光晕
- 向下滚动指示器，动画提示
- 滚动切换路由：向下滚动超过30px阈值跳转到 `/gallery`
- 加载状态和错误提示

**技术实现**：
- 使用 Pinia store 获取照片数据
- Canvas 2D API 绘制粒子和连线
- 滚轮事件防抖（100ms）
- 响应式监听窗口大小变化
- Visibility API 控制动画暂停/恢复

## 样式规范

### 赛博朋克配色
```css
--cyber-bg-start: #0a0a1f;     /* 深紫黑 */
--cyber-bg-end: #1a0a2e;       /* 紫黑 */
--cyber-primary: #e94560;      /* 粉红 */
--cyber-secondary: #0f3460;    /* 深蓝 */
--cyber-accent: #16c2d5;       /* 青色 */
--cyber-purple: #b900ff;       /* 紫色 */
```

### 动画时长标准
- 快速交互：0.2-0.3s（悬停、点击）
- 中等过渡：0.6-0.8s（翻转、淡入淡出）
- 循环动画：3-15s（渐变、扫描线、背景）

### 响应式断点
- 桌面：> 1024px
- 平板：768px - 1024px
- 手机：< 768px

## 性能优化

### 1. GPU加速
所有动画使用 `transform` 和 `opacity`，避免触发布局重排：
```css
will-change: transform, opacity;
transform: translateZ(0);
```

### 2. 动画暂停
页面不可见时使用 Visibility API 暂停所有动画：
```typescript
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // 暂停动画
  }
})
```

### 3. 事件防抖
滚轮事件添加100ms防抖，避免频繁触发：
```typescript
wheelDebounceTimer = setTimeout(() => {
  router.push('/gallery')
}, 100)
```

### 4. 自适应粒子数
粒子数量根据屏幕大小动态计算：
```typescript
const particleCount = Math.min(100,
  Math.floor((canvas.width * canvas.height) / 15000)
)
```

## 使用方法

```vue
<template>
  <Home />
</template>

<script setup>
import Home from '@/pages/Home.vue'
</script>
```

## 调整参数

### 修改浮动照片数量
编辑 `Home.vue:30`：
```vue
<FloatingPhotos :photos="photos" :count="20" />
```

### 修改跑马灯速度
编辑 `Home.vue:35`：
```vue
<MarqueeCarousel :photos="photos" :speed="80" />
```

### 修改滚动阈值
编辑 `Home.vue:50`：
```typescript
if (e.deltaY > 50) { // 改为更大的值
  router.push('/gallery')
}
```

## 浏览器兼容性

- Chrome 90+
- Firefox 88+
- Safari 14+
- Edge 90+

需要支持的特性：
- CSS 3D Transforms
- CSS backdrop-filter
- Canvas 2D API
- Intersection Observer
- Visibility API

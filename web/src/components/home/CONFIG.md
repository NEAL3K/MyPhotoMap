# 首页组件配置说明

## 快速修改参数

所有可调整的尺寸和参数都在组件顶部定义为常量，方便快速修改。

---

## MarqueeCarousel.vue（跑马灯 - 克隆无缝版）

打开文件 `web/src/components/home/MarqueeCarousel.vue`，找到第 47-57 行：

```typescript
// ========== 配置常量 ==========
const PHOTO_WIDTH = 300           // 照片宽度 (px)
const PHOTO_HEIGHT = 400          // 照片高度 (px)
const PHOTO_GAP = 20              // 照片间距 (px)
const CONTAINER_HEIGHT = 500      // 容器高度 (px)
const BORDER_RADIUS = 16          // 圆角大小 (px)
const SCROLL_SPEED = 50           // 滚动速度 (px/s)
const GLITCH_PROBABILITY = 0.5    // 故障效果触发概率 (0-1)
const GLITCH_INTERVAL = 2000      // 故障效果触发间隔 (ms)
const GLITCH_DURATION = 300       // 故障效果持续时间 (ms)
```

### ✨ 全新无缝循环机制

**重大改进**：组件采用**克隆元素方案**，实现真正的无缝循环！

#### 核心特性：
1. **自动计算照片数量**：根据容器宽度和卡片尺寸，自动计算需要多少张照片才能填满屏幕
   - 移除了 `VISIBLE_PHOTOS` 参数，不再需要手动指定
   - 系统会自动确保有足够的照片形成完美循环

2. **克隆无缝循环**：渲染两组完全相同的照片
   - 第一组从右向左滚动
   - 当第一组滚出视口时，第二组（克隆）无缝接替
   - 动画重置时视觉上完全连贯，**无任何闪动或空白**

3. **智能动态替换**：每完成一轮循环，随机替换一张照片
   - Vue 响应式自动更新，两组同步变化
   - 不破坏动画连续性
   - 逐步展示所有照片

### 🎯 参数说明

**只需要两个核心参数**：尺寸 + 速度

- `PHOTO_WIDTH` / `PHOTO_HEIGHT`：照片尺寸
- `PHOTO_GAP`：照片间距
- `SCROLL_SPEED`：滚动速度（px/s）
  - 间距和速度**完全独立**
  - 调整间距不影响速度，调整速度不影响间距

### 常见调整示例

**让照片更大**：
```typescript
const PHOTO_WIDTH = 350   // 改为 350
const PHOTO_HEIGHT = 450  // 改为 450
const CONTAINER_HEIGHT = 550  // 容器也要相应增大
```

**调整滚动速度**：
```typescript
const SCROLL_SPEED = 80   // 改为 80（更快）
const SCROLL_SPEED = 30   // 改为 30（更慢）
```

**调整照片间距**（不影响速度）：
```typescript
const PHOTO_GAP = 30  // 增大间距，视觉更宽松
const PHOTO_GAP = 10  // 减小间距，视觉更紧凑
```

**减少故障效果**：
```typescript
const GLITCH_PROBABILITY = 0.2  // 从 0.5 改为 0.2（20%触发）
const GLITCH_INTERVAL = 5000    // 从 2000 改为 5000（每5秒检查一次）
```

**完全关闭故障效果**：
```typescript
const GLITCH_PROBABILITY = 0  // 设为 0，永不触发
```

---

## 保存后立即生效

修改任何常量后，只需：
1. **保存文件** (Ctrl+S)
2. **刷新浏览器** (或自动热更新)

就能看到效果！

---

## 注意事项

1. **照片高度与容器高度的关系**：
   - 照片高度应该小于容器高度
   - 建议：`PHOTO_HEIGHT ≈ CONTAINER_HEIGHT × 0.75`

2. **间距建议**：
   - 间距通常为照片宽度的 5-10%
   - 例如：`PHOTO_GAP ≈ PHOTO_WIDTH × 0.1`

3. **性能考虑**：
   - 照片数量由系统自动计算，无需担心
   - 使用克隆方案，性能优秀
   - 移动端会自动缩小尺寸（见响应式部分）

---

## 响应式尺寸

移动端和平板端的尺寸在 CSS 的 `@media` 部分硬编码：

- **平板** (宽度 < 1024px): 容器 360px, 照片 280×320px
- **移动端** (宽度 < 768px): 容器 300px, 照片 240×280px

如需修改，编辑文件底部的 `@media` 查询部分（404-444行）。

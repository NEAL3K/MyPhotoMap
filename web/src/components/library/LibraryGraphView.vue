<template>
  <div class="lgv" :class="{ 'is-all': mode === 'all' }">
    <!-- 顶部栏 -->
    <div v-if="mode === 'all'" class="lgv-all-head">
      <div class="lgv-all-top">
        <button type="button" class="lgv-back" aria-label="返回图库详情" @click="emit('close')">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </button>
        <div>
          <h3 class="lgv-all-title">全部图库 · {{ libs.length }} 个</h3>
          <p class="lgv-all-sub">
            已选 {{ selectedLibs.length }} 个 · {{ agg.photos.toLocaleString() }} 张 · 原图 {{ formatSize(agg.origBytes) }}
            <template v-if="cacheReady"> · 缓存 {{ formatBytes(totalCacheBytes) }}</template>
          </p>
        </div>
      </div>
      <div class="lgv-scope-bar">
        <button ref="scopeBtnRef" type="button" class="lgv-scope-btn" :class="{ open: scopeOpen }"
          aria-haspopup="dialog" :aria-expanded="scopeOpen" :aria-label="scopeLabelText"
          @click.stop="scopeOpen = !scopeOpen">
          <span class="lgv-scope-k">范围：</span>
          <span class="lgv-scope-v">{{ scopeValueText }}</span>
          <svg class="lgv-scope-caret" :class="{ open: scopeOpen }" viewBox="0 0 16 16" width="12" height="12"
            fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
            aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
        </button>
      </div>

      <!-- 范围选择浮层（样式沿用 RowMenu / 弹窗规范） -->
      <Teleport to="body">
        <div v-if="scopeOpen" ref="scopePopRef" class="settings-dialog lgv-pop lgv-scope-pop"
          role="dialog" aria-label="选择统计和操作的图库范围" @click.stop>
          <div class="lgv-scope-top">
            <span class="lgv-scope-count">已选 {{ selectedKeys.size }} / {{ libs.length }}</span>
            <div class="lgv-scope-acts">
              <button type="button" class="lgv-scope-act" :disabled="selectedKeys.size === libs.length"
                @click="selectAllScope">全选</button>
              <span class="lgv-scope-dot" aria-hidden="true">·</span>
              <button type="button" class="lgv-scope-act" :disabled="selectedKeys.size === 0"
                @click="clearScope">清空</button>
            </div>
          </div>
          <div class="lgv-scope-list" role="group" aria-label="图库列表">
            <button v-for="l in libs" :key="keyOf(l)" type="button" class="lgv-scope-item"
              role="checkbox" :aria-checked="selectedKeys.has(keyOf(l)) ? 'true' : 'false'"
              @click="toggleChip(keyOf(l))">
              <span class="lgv-scope-box" :class="{ on: selectedKeys.has(keyOf(l)) }" aria-hidden="true">
                <svg v-if="selectedKeys.has(keyOf(l))" viewBox="0 0 16 16" width="11" height="11" fill="none"
                  stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M3.5 8.5l3 3 6-6.5" />
                </svg>
              </span>
              <span class="lgv-scope-name" v-tooltip.overflow="nameOf(l)">{{ nameOf(l) }}</span>
              <span class="lgv-scope-num">{{ l.photoCount.toLocaleString() }} 张</span>
            </button>
          </div>
        </div>
      </Teleport>
    </div>
    <div v-else class="lgv-single-head">
      <h4 class="lgv-single-title">空间与维护</h4>
      <span class="lgv-single-tot">
        原图 <b>{{ formatSize(agg.origBytes) }}</b>
        <template v-if="cacheReady"> · 缓存 <b>{{ formatBytes(totalCacheBytes) }}</b></template>
      </span>
    </div>

    <!-- 细容量条（原图 ≈ 压缩；悬停或选中节点时对应色块提亮、其他压暗） -->
    <div class="lgv-cap-wrap">
      <div class="lgv-cap-bar" aria-label="空间占比">
        <button type="button" class="lgv-seg is-orig" :class="segClass('orig')"
          v-tooltip="`原图：${formatSize(agg.origBytes)}（不按比例）`"
          @mouseenter="hoverBarKey = 'orig'" @mouseleave="hoverBarKey = null"
          @click.stop="toggleNode('orig')">
          <span>{{ formatSize(agg.origBytes) }}</span>
        </button>
        <span class="lgv-brk" aria-hidden="true">≈</span>
        <div v-if="barSegments.length" class="lgv-cache-track">
          <button v-for="s in barSegments" :key="s.key" type="button" class="lgv-seg"
            :class="[s.tone, segClass(s.key), { run: s.running }]"
            :style="{ flex: `${s.weight} 0 5px` }"
            v-tooltip="`${s.label}：${formatBytes(s.bytes)}${s.running ? '（运行中）' : ''}`"
            :aria-label="`${s.label}：${formatBytes(s.bytes)}`"
            @mouseenter="hoverBarKey = s.key" @mouseleave="hoverBarKey = null"
            @click.stop="toggleNode(s.key)"></button>
        </div>
        <div v-else class="lgv-cap-empty">{{ cacheReady ? '暂无缓存' : waitText }}</div>
      </div>
    </div>

    <!-- 派生关系树（从「原图」开始，无图库根节点，不能增删图库） -->
    <div class="lgv-canvas" :class="{ 'has-card': !!selectedNode }">
      <svg class="lgv-svg" :viewBox="`0 0 ${VIEW_W} ${VIEW_H}`"
        :aria-label="mode === 'all' ? '全部图库派生关系图' : '派生关系图'">
        <defs>
          <!-- 半实心圆点（全部图库状态不一致时使用） -->
          <clipPath id="lgv-half-left">
            <rect x="-12" y="-12" width="12" height="24" />
          </clipPath>
        </defs>

        <!-- ===== 连线层（整条线不响应点击，只有中点圆点能点） ===== -->

        <!-- 原图 → 缩略图（锁定） -->
        <path class="lgv-edge" :class="{ run: agg.thumb.running }"
          :d="curve(ORIG_R, ORIG_CY, C2_X, posThumb.cy)" />

        <!-- 原图 → HEIC 转换 -->
        <path v-if="agg.heic.state !== 'off'" class="lgv-edge" :class="{ run: agg.heic.running }"
          :d="curve(ORIG_R, ORIG_CY, C2_X, posHeic.cy)" />
        <g v-else>
          <path class="lgv-edge off-seg" :d="curveStartHalf(ORIG_R, ORIG_CY, C2_X, posHeic.cy)" />
          <path class="lgv-edge off-seg" :d="curveEndHalf(ORIG_R, ORIG_CY, C2_X, posHeic.cy)" />
        </g>

        <!-- 原图 → 高像素预览 -->
        <path v-if="agg.preview.mode !== 'off'" class="lgv-edge"
          :class="{
            dashed: agg.preview.mode === 'on-demand' || agg.preview.mode === 'mixed',
            run: agg.preview.running,
          }"
          :d="curve(ORIG_R, ORIG_CY, C2_X, posPreview.cy)" />
        <g v-else>
          <path class="lgv-edge off-seg" :d="curveStartHalf(ORIG_R, ORIG_CY, C2_X, posPreview.cy)" />
          <path class="lgv-edge off-seg" :d="curveEndHalf(ORIG_R, ORIG_CY, C2_X, posPreview.cy)" />
        </g>

        <!-- 原图 → 位置 GPS（无开关） -->
        <path class="lgv-edge" :d="curve(ORIG_R, ORIG_CY, C2_X, posGps.cy)" />

        <!-- 缩略图 → 迷你缩略图 -->
        <path v-if="agg.mini.state !== 'off'" class="lgv-edge" :class="{ run: agg.mini.running }"
          :d="curve(C2_R, posThumb.cy, C3_X, posMini.cy)" />
        <g v-else>
          <path class="lgv-edge off-seg" :d="curveStartHalf(C2_R, posThumb.cy, C3_X, posMini.cy)" />
          <path class="lgv-edge off-seg" :d="curveEndHalf(C2_R, posThumb.cy, C3_X, posMini.cy)" />
        </g>

        <!-- 缩略图 → 占位图 -->
        <path v-if="agg.hash.state !== 'off'" class="lgv-edge" :class="{ run: agg.hash.running }"
          :d="curve(C2_R, posThumb.cy, C3_X, posHash.cy)" />
        <g v-else>
          <path class="lgv-edge off-seg" :d="curveStartHalf(C2_R, posThumb.cy, C3_X, posHash.cy)" />
          <path class="lgv-edge off-seg" :d="curveEndHalf(C2_R, posThumb.cy, C3_X, posHash.cy)" />
        </g>

        <!-- 位置 GPS → 地名 -->
        <path v-if="agg.geo.state !== 'off'" class="lgv-edge" :class="{ run: agg.geo.running }"
          :d="curve(C2_R, posGps.cy, C3_X, posGeo.cy)" />
        <g v-else>
          <path class="lgv-edge off-seg" :d="curveStartHalf(C2_R, posGps.cy, C3_X, posGeo.cy)" />
          <path class="lgv-edge off-seg" :d="curveEndHalf(C2_R, posGps.cy, C3_X, posGeo.cy)" />
        </g>

        <!-- ===== 节点层（管文件，点击弹出维护卡片） ===== -->

        <!-- 原图 -->
        <g class="lgv-node" :class="nodeClass('orig')" role="button" tabindex="0"
          :aria-pressed="selectedNode === 'orig'" aria-label="原图：点击查看详情与扫描"
          @mouseenter="hoverNodeKey = 'orig'" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode('orig')" @keydown.enter.prevent="toggleNode('orig')" @keydown.space.prevent="toggleNode('orig')">
          <rect :x="ORIG_X" :y="ORIG_Y" :width="ORIG_W" :height="ORIG_H" rx="10" />
          <rect class="lgv-accent sc-orig" :x="ORIG_X" :y="ORIG_Y + 12" width="3.5" :height="ORIG_H - 24" rx="2" />
          <text class="lgv-title" :x="ORIG_X + 14" :y="ORIG_Y + 25">原图</text>
          <text class="lgv-sub" :x="ORIG_X + 14" :y="ORIG_Y + 43">{{ formatSize(agg.origBytes) }} · {{ agg.photos.toLocaleString() }} 张</text>
          <g v-if="agg.scan.running" :transform="`translate(${ORIG_R - 20}, ${ORIG_CY})`">
            <circle class="lgv-ring-bg" r="8.5" />
            <circle class="lgv-ring-fg run" r="8.5" :stroke-dasharray="ringDash(agg.scan.progress, 8.5)" transform="rotate(-90)" />
          </g>
        </g>

        <!-- 缩略图 -->
        <g class="lgv-node" :class="nodeClass('thumb')" role="button" tabindex="0"
          :aria-pressed="selectedNode === 'thumb'" aria-label="缩略图：点击管理文件"
          @mouseenter="hoverNodeKey = 'thumb'" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode('thumb')" @keydown.enter.prevent="toggleNode('thumb')" @keydown.space.prevent="toggleNode('thumb')">
          <rect :x="C2_X" :y="posThumb.y" :width="C2_W" :height="C2_H" rx="9" />
          <rect class="lgv-accent sc-thumb" :x="C2_X" :y="posThumb.y + 11" width="3.5" :height="C2_H - 22" rx="2" />
          <text class="lgv-title" :x="C2_X + 13" :y="posThumb.y + 21">缩略图</text>
          <text class="lgv-sub" :x="C2_X + 13" :y="posThumb.y + 39">{{ agg.thumb.desc }}</text>
          <g v-if="agg.thumb.running" :transform="`translate(${C2_R - 19}, ${posThumb.cy})`">
            <circle class="lgv-ring-bg" r="8" />
            <circle class="lgv-ring-fg run" r="8" :stroke-dasharray="ringDash(agg.thumb.progress, 8)" transform="rotate(-90)" />
          </g>
          <circle v-else class="lgv-dot" :class="agg.thumb.dotTone" :cx="C2_R - 16" :cy="posThumb.cy" r="4" />
        </g>

        <!-- HEIC 转换 -->
        <g class="lgv-node" :class="[nodeClass('heic'), { off: agg.heic.state === 'off' }]" role="button" tabindex="0"
          :aria-pressed="selectedNode === 'heic'" aria-label="HEIC 转换：点击管理文件"
          @mouseenter="hoverNodeKey = 'heic'" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode('heic')" @keydown.enter.prevent="toggleNode('heic')" @keydown.space.prevent="toggleNode('heic')">
          <rect :x="C2_X" :y="posHeic.y" :width="C2_W" :height="C2_H" rx="9" />
          <rect class="lgv-accent sc-heic" :x="C2_X" :y="posHeic.y + 11" width="3.5" :height="C2_H - 22" rx="2" />
          <text class="lgv-title" :x="C2_X + 13" :y="posHeic.y + 21">HEIC 转换</text>
          <text class="lgv-sub" :x="C2_X + 13" :y="posHeic.y + 39">{{ agg.heic.desc }}</text>
          <g v-if="agg.heic.running" :transform="`translate(${C2_R - 19}, ${posHeic.cy})`">
            <circle class="lgv-ring-bg" r="8" />
            <circle class="lgv-ring-fg run" r="8" :stroke-dasharray="ringDash(agg.heic.progress, 8)" transform="rotate(-90)" />
          </g>
          <circle v-else class="lgv-dot" :class="agg.heic.dotTone" :cx="C2_R - 16" :cy="posHeic.cy" r="4" />
        </g>

        <!-- 高像素预览 -->
        <g class="lgv-node" :class="[nodeClass('preview'), { off: agg.preview.mode === 'off' }]" role="button" tabindex="0"
          :aria-pressed="selectedNode === 'preview'" aria-label="高像素预览：点击管理文件"
          @mouseenter="hoverNodeKey = 'preview'" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode('preview')" @keydown.enter.prevent="toggleNode('preview')" @keydown.space.prevent="toggleNode('preview')">
          <rect :x="C2_X" :y="posPreview.y" :width="C2_W" :height="C2_H" rx="9" />
          <rect class="lgv-accent sc-preview" :x="C2_X" :y="posPreview.y + 11" width="3.5" :height="C2_H - 22" rx="2" />
          <text class="lgv-title" :x="C2_X + 13" :y="posPreview.y + 21">高像素预览</text>
          <text class="lgv-sub" :x="C2_X + 13" :y="posPreview.y + 39">{{ agg.preview.desc }}</text>
          <g v-if="agg.preview.running" :transform="`translate(${C2_R - 19}, ${posPreview.cy})`">
            <circle class="lgv-ring-bg" r="8" />
            <circle class="lgv-ring-fg run" r="8" :stroke-dasharray="ringDash(agg.preview.progress, 8)" transform="rotate(-90)" />
          </g>
          <circle v-else class="lgv-dot" :class="agg.preview.dotTone" :cx="C2_R - 16" :cy="posPreview.cy" r="4" />
        </g>

        <!-- 位置 GPS -->
        <g class="lgv-node" :class="nodeClass('gps')" role="button" tabindex="0"
          :aria-pressed="selectedNode === 'gps'" aria-label="位置 GPS：点击查看详情"
          @mouseenter="hoverNodeKey = 'gps'" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode('gps')" @keydown.enter.prevent="toggleNode('gps')" @keydown.space.prevent="toggleNode('gps')">
          <rect :x="C2_X" :y="posGps.y" :width="C2_W" :height="C2_H" rx="9" />
          <rect class="lgv-accent sc-gps" :x="C2_X" :y="posGps.y + 11" width="3.5" :height="C2_H - 22" rx="2" />
          <text class="lgv-title" :x="C2_X + 13" :y="posGps.y + 21">位置 GPS</text>
          <text class="lgv-sub" :x="C2_X + 13" :y="posGps.y + 39">带 GPS {{ agg.gpsPct }}%</text>
        </g>

        <!-- 迷你缩略图 -->
        <g class="lgv-node" :class="[nodeClass('mini-thumb'), { off: agg.mini.state === 'off' }]" role="button" tabindex="0"
          :aria-pressed="selectedNode === 'mini-thumb'" aria-label="迷你缩略图：点击管理文件"
          @mouseenter="hoverNodeKey = 'mini-thumb'" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode('mini-thumb')" @keydown.enter.prevent="toggleNode('mini-thumb')" @keydown.space.prevent="toggleNode('mini-thumb')">
          <rect :x="C3_X" :y="posMini.y" :width="C3_W" :height="C3_H" rx="9" />
          <rect class="lgv-accent sc-mini" :x="C3_X" :y="posMini.y + 10" width="3.5" :height="C3_H - 20" rx="2" />
          <text class="lgv-title" :x="C3_X + 13" :y="posMini.y + 19">迷你缩略图</text>
          <text class="lgv-sub" :x="C3_X + 13" :y="posMini.y + 35">{{ agg.mini.desc }}</text>
          <g v-if="agg.mini.running" :transform="`translate(${C3_R - 19}, ${posMini.cy})`">
            <circle class="lgv-ring-bg" r="7.5" />
            <circle class="lgv-ring-fg run" r="7.5" :stroke-dasharray="ringDash(agg.mini.progress, 7.5)" transform="rotate(-90)" />
          </g>
          <circle v-else class="lgv-dot" :class="agg.mini.dotTone" :cx="C3_R - 16" :cy="posMini.cy" r="3.8" />
        </g>

        <!-- 占位图 -->
        <g class="lgv-node" :class="[nodeClass('thumbhash'), { off: agg.hash.state === 'off' }]" role="button" tabindex="0"
          :aria-pressed="selectedNode === 'thumbhash'" aria-label="占位图：点击管理文件"
          @mouseenter="hoverNodeKey = 'thumbhash'" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode('thumbhash')" @keydown.enter.prevent="toggleNode('thumbhash')" @keydown.space.prevent="toggleNode('thumbhash')">
          <rect :x="C3_X" :y="posHash.y" :width="C3_W" :height="C3_H" rx="9" />
          <rect class="lgv-accent sc-hash" :x="C3_X" :y="posHash.y + 10" width="3.5" :height="C3_H - 20" rx="2" />
          <text class="lgv-title" :x="C3_X + 13" :y="posHash.y + 19">占位图</text>
          <text class="lgv-sub" :x="C3_X + 13" :y="posHash.y + 35">{{ agg.hash.desc }}</text>
          <g v-if="agg.hash.running" :transform="`translate(${C3_R - 19}, ${posHash.cy})`">
            <circle class="lgv-ring-bg" r="7.5" />
            <circle class="lgv-ring-fg run" r="7.5" :stroke-dasharray="ringDash(agg.hash.progress, 7.5)" transform="rotate(-90)" />
          </g>
          <circle v-else class="lgv-dot" :class="agg.hash.dotTone" :cx="C3_R - 16" :cy="posHash.cy" r="3.8" />
        </g>

        <!-- 地名 -->
        <g class="lgv-node" :class="[nodeClass('geocode'), { off: agg.geo.state === 'off' }]" role="button" tabindex="0"
          :aria-pressed="selectedNode === 'geocode'" aria-label="地名：点击管理查询"
          @mouseenter="hoverNodeKey = 'geocode'" @mouseleave="hoverNodeKey = null"
          @click.stop="toggleNode('geocode')" @keydown.enter.prevent="toggleNode('geocode')" @keydown.space.prevent="toggleNode('geocode')">
          <rect :x="C3_X" :y="posGeo.y" :width="C3_W" :height="C3_H" rx="9" />
          <rect class="lgv-accent sc-info" :x="C3_X" :y="posGeo.y + 10" width="3.5" :height="C3_H - 20" rx="2" />
          <text class="lgv-title" :x="C3_X + 13" :y="posGeo.y + 19">地名</text>
          <text class="lgv-sub" :x="C3_X + 13" :y="posGeo.y + 35">{{ agg.geo.desc }}</text>
          <g v-if="agg.geo.running" :transform="`translate(${C3_R - 19}, ${posGeo.cy})`">
            <circle class="lgv-ring-bg" r="7.5" />
            <circle class="lgv-ring-fg run" r="7.5" :stroke-dasharray="ringDash(agg.geo.progress, 7.5)" transform="rotate(-90)" />
          </g>
          <circle v-else class="lgv-dot" :class="agg.geo.dotTone" :cx="C3_R - 16" :cy="posGeo.cy" r="3.8" />
        </g>

        <!-- ===== 线中点圆点开关层（只有圆点响应点击） ===== -->

        <!-- 锁：原图 → 缩略图 -->
        <g :transform="`translate(${midX(ORIG_R, C2_X)}, ${midY(ORIG_CY, posThumb.cy)})`"
          v-tooltip="'相册墙离不开缩略图，无法停用'">
          <circle class="lgv-lock-bg" r="9.5" />
          <g transform="translate(-5.5, -5.5)">
            <rect x="2.2" y="5" width="6.6" height="4.8" rx="1" class="lgv-lock-ico" />
            <path d="M3.7 5V3.7a1.8 1.8 0 0 1 3.6 0V5" class="lgv-lock-ico" />
          </g>
        </g>

        <!-- 圆点：原图 → HEIC 转换 -->
        <g class="lgv-dot-ctl" :transform="`translate(${midX(ORIG_R, C2_X)}, ${midY(ORIG_CY, posHeic.cy)})`"
          role="button" tabindex="0" :aria-label="featureAria('heic', agg.heic.state)"
          v-tooltip="edgeTip('heic', agg.heic.state, agg.heic.countText)"
          @click.stop="onFeatureDotClick($event, 'heic', agg.heic.state)"
          @keydown.enter.prevent="onFeatureDotClick($event, 'heic', agg.heic.state)"
          @keydown.space.prevent="onFeatureDotClick($event, 'heic', agg.heic.state)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.heic.state" r="8" />
          <circle v-if="agg.heic.state === 'on'" class="lgv-sw-fill" r="3.4" />
          <circle v-else-if="agg.heic.state === 'mixed'" class="lgv-sw-half" r="6.4" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- 圆点：原图 → 高像素预览 -->
        <g class="lgv-dot-ctl" :transform="`translate(${midX(ORIG_R, C2_X)}, ${midY(ORIG_CY, posPreview.cy)})`"
          role="button" tabindex="0" aria-label="切换高像素预览生成方式"
          v-tooltip="previewTip"
          @click.stop="openPreviewPop($event)"
          @keydown.enter.prevent="openPreviewPop($event)"
          @keydown.space.prevent="openPreviewPop($event)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.preview.mode" r="8.5" />
          <circle v-if="agg.preview.mode === 'eager'" class="lgv-sw-fill" r="3.5" />
          <path v-else-if="agg.preview.mode === 'on-demand'" class="lgv-sw-dash-ico" d="M-4 0h2.4M1.6 0h2.4" />
          <circle v-else-if="agg.preview.mode === 'mixed'" class="lgv-sw-half" r="6.8" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- 圆点：缩略图 → 迷你缩略图 -->
        <g class="lgv-dot-ctl" :transform="`translate(${midX(C2_R, C3_X)}, ${midY(posThumb.cy, posMini.cy)})`"
          role="button" tabindex="0" :aria-label="featureAria('mini-thumb', agg.mini.state)"
          v-tooltip="edgeTip('mini-thumb', agg.mini.state, agg.mini.countText)"
          @click.stop="onFeatureDotClick($event, 'mini-thumb', agg.mini.state)"
          @keydown.enter.prevent="onFeatureDotClick($event, 'mini-thumb', agg.mini.state)"
          @keydown.space.prevent="onFeatureDotClick($event, 'mini-thumb', agg.mini.state)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.mini.state" r="8" />
          <circle v-if="agg.mini.state === 'on'" class="lgv-sw-fill" r="3.4" />
          <circle v-else-if="agg.mini.state === 'mixed'" class="lgv-sw-half" r="6.4" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- 圆点：缩略图 → 占位图 -->
        <g class="lgv-dot-ctl" :transform="`translate(${midX(C2_R, C3_X)}, ${midY(posThumb.cy, posHash.cy)})`"
          role="button" tabindex="0" :aria-label="featureAria('thumbhash', agg.hash.state)"
          v-tooltip="edgeTip('thumbhash', agg.hash.state, agg.hash.countText)"
          @click.stop="onFeatureDotClick($event, 'thumbhash', agg.hash.state)"
          @keydown.enter.prevent="onFeatureDotClick($event, 'thumbhash', agg.hash.state)"
          @keydown.space.prevent="onFeatureDotClick($event, 'thumbhash', agg.hash.state)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.hash.state" r="8" />
          <circle v-if="agg.hash.state === 'on'" class="lgv-sw-fill" r="3.4" />
          <circle v-else-if="agg.hash.state === 'mixed'" class="lgv-sw-half" r="6.4" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- 圆点：位置 GPS → 地名 -->
        <g class="lgv-dot-ctl" :transform="`translate(${midX(C2_R, C3_X)}, ${posGeo.cy})`"
          role="button" tabindex="0" :aria-label="featureAria('geocode', agg.geo.state)"
          v-tooltip="edgeTip('geocode', agg.geo.state, agg.geo.countText)"
          @click.stop="onFeatureDotClick($event, 'geocode', agg.geo.state)"
          @keydown.enter.prevent="onFeatureDotClick($event, 'geocode', agg.geo.state)"
          @keydown.space.prevent="onFeatureDotClick($event, 'geocode', agg.geo.state)">
          <circle r="18" fill="transparent" />
          <circle class="lgv-sw-ring" :class="agg.geo.state" r="8" />
          <circle v-if="agg.geo.state === 'on'" class="lgv-sw-fill" r="3.4" />
          <circle v-else-if="agg.geo.state === 'mixed'" class="lgv-sw-half" r="6.4" clip-path="url(#lgv-half-left)" />
          <path v-else class="lgv-sw-plus" :d="plusPath(0, 0, 3.6)" />
        </g>

        <!-- ===== 全部图库状态不一致时的计数小标签（避免使用含糊的「混合」） ===== -->
        <g v-if="agg.heic.state === 'mixed'" class="lgv-cnt-tag"
          :transform="`translate(${midX(ORIG_R, C2_X)}, ${midY(ORIG_CY, posHeic.cy) - 16})`">
          <rect x="-24" y="-7.5" width="48" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.heic.countText }}</text>
        </g>
        <g v-if="agg.preview.mode === 'mixed'" class="lgv-cnt-tag"
          :transform="`translate(${C2_X + C2_W / 2}, ${posPreview.y - 8})`">
          <rect :x="-pvTagW / 2" y="-7.5" :width="pvTagW" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.preview.countText }}</text>
        </g>
        <g v-if="agg.mini.state === 'mixed'" class="lgv-cnt-tag"
          :transform="`translate(${midX(C2_R, C3_X)}, ${midY(posThumb.cy, posMini.cy) - 16})`">
          <rect x="-24" y="-7.5" width="48" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.mini.countText }}</text>
        </g>
        <g v-if="agg.hash.state === 'mixed'" class="lgv-cnt-tag"
          :transform="`translate(${midX(C2_R, C3_X)}, ${midY(posThumb.cy, posHash.cy) + 17})`">
          <rect x="-24" y="-7.5" width="48" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.hash.countText }}</text>
        </g>
        <g v-if="agg.geo.state === 'mixed'" class="lgv-cnt-tag"
          :transform="`translate(${midX(C2_R, C3_X)}, ${posGeo.cy - 17})`">
          <rect x="-24" y="-7.5" width="48" height="15" rx="7.5" />
          <text text-anchor="middle" y="3.5">{{ agg.geo.countText }}</text>
        </g>
      </svg>

      <!-- 图例 -->
      <div class="lgv-legend" aria-hidden="true">
        <span><i class="sw solid"></i>已开启</span>
        <span><i class="sw dashed"></i>查看时生成</span>
        <span><i class="sw off"></i>已停用</span>
        <span><i class="sw run"></i>运行中</span>
        <span><i class="sw lock"></i>不可停用</span>
        <span class="lgv-legend-hint">点节点管文件 · 点圆点管开关</span>
      </div>
    </div>

    <!-- 节点详情卡片（单图库完整维护操作 / 全部图库明细与预览上限） -->
    <Transition name="lgv-card-fade">
      <LibraryGraphCard
        v-if="selectedNode"
        ref="cardRef"
        :node-key="selectedNode"
        :mode="mode"
        :single-lib="singleLib"
        :selected-libs="targetLibs"
        :rows-by-key="rowsByKey"
        :summaries="summaries"
        :storage-by-key="storageByKey"
        :active-tasks="activeTasks"
        :open-disabled="openDisabled"
        :open-tip="openTip"
        :batch-busy="batchBusy"
        @close="selectedNode = null"
        @select-lib="emit('select-lib', $event)"
        @open-folder="emit('open-folder', $event)"
        @set-preview-mode="(m, ts) => emit('set-preview-mode', m, ts)"
        @batch-kind-fill="(k, ts) => emit('batch-kind-fill', k, ts)"
        @batch-kind-rebuild="(k, ts) => emit('batch-kind-rebuild', k, ts)"
        @batch-kind-delete="(k, ts) => emit('batch-kind-delete', k, ts)"
      />
    </Transition>

    <!-- 高像素预览三选一气泡 -->
    <Teleport to="body">
      <div v-if="pvPopOpen" ref="pvPopRef" class="settings-dialog lgv-pop" role="menu" :style="pvPopStyle" @click.stop>
        <button type="button" role="menuitem" class="lgv-pop-item" :class="{ on: agg.preview.mode === 'eager' }"
          @click="pickPreviewMode('eager')">
          <span class="lgv-line-swatch solid"></span>
          <span>预先生成</span>
          <span class="lgv-pop-sub">扫描时生成</span>
        </button>
        <button type="button" role="menuitem" class="lgv-pop-item" :class="{ on: agg.preview.mode === 'on-demand' }"
          @click="pickPreviewMode('on-demand')">
          <span class="lgv-line-swatch dashed"></span>
          <span>查看时生成</span>
          <span class="lgv-pop-sub">打开时生成</span>
        </button>
        <div class="lgv-pop-sep"></div>
        <button type="button" role="menuitem" class="lgv-pop-item danger" :class="{ on: agg.preview.mode === 'off' }"
          @click="pickPreviewMode('off')">
          <span class="lgv-line-swatch off"></span>
          <span>不生成</span>
          <span class="lgv-pop-sub">退回原图</span>
        </button>
      </div>
    </Teleport>

    <!-- 全部图库状态不一致时的二选一气泡 -->
    <Teleport to="body">
      <div v-if="featPopKey" ref="featPopRef" class="settings-dialog lgv-pop" role="menu" :style="featPopStyle" @click.stop>
        <button type="button" role="menuitem" class="lgv-pop-item" @click="pickFeatureState(false)">
          <span class="lgv-line-swatch solid"></span>
          <span>全部开启「{{ featName(featPopKey) }}」</span>
        </button>
        <button type="button" role="menuitem" class="lgv-pop-item danger" @click="pickFeatureState(true)">
          <span class="lgv-line-swatch off"></span>
          <span>全部停用「{{ featName(featPopKey) }}」</span>
        </button>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import LibraryGraphCard, { type CacheKind, type GraphNodeKey } from './LibraryGraphCard.vue'
import type { MaintRowSpec } from './LibraryMaintPanel.vue'
import type { TaskInfo } from '../../composables/tasks'
import type { StorageParts } from '../../composables/libraryStorage'
import { formatBytes, formatSize, keyOf, nameOf, type FeatureKey, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'

const props = defineProps<{
  mode: 'single' | 'all'
  libs: LibraryInfo[]
  singleLib: LibraryInfo | null
  rowsByKey: Partial<Record<string, MaintRowSpec>>
  summaries: Record<string, LibraryMaintSummary>
  storageByKey: Record<string, StorageParts>
  activeTasks: TaskInfo[]
  cacheReady: boolean
  waitText: string
  openDisabled?: boolean
  openTip?: string
  batchBusy?: boolean
  resetKey?: string | null
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'select-lib', lib: LibraryInfo): void
  (e: 'open-folder', lib: LibraryInfo): void
  (e: 'disconnect-feature', feature: FeatureKey, targets: LibraryInfo[]): void
  (e: 'reconnect-feature', feature: FeatureKey, targets: LibraryInfo[]): void
  (e: 'set-preview-mode', mode: PreviewMode, targets: LibraryInfo[]): void
  (e: 'batch-kind-fill', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-rebuild', kind: CacheKind, targets: LibraryInfo[]): void
  (e: 'batch-kind-delete', kind: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', targets: LibraryInfo[]): void
}>()

// ===== 全部图库模式下的范围选择器（默认全选） =====
const selectedKeys = ref<Set<string>>(new Set(props.libs.map(keyOf)))
const scopeOpen = ref(false)
const scopeBtnRef = ref<HTMLButtonElement>()
const scopePopRef = ref<HTMLElement>()
let stopScopeFloat: (() => void) | undefined

const scopeValueText = computed(() => {
  const n = selectedKeys.value.size
  const total = props.libs.length
  if (n === 0) return '未选择图库'
  if (n === total) return `全部 ${total} 个图库`
  return `${n} / ${total} 个图库`
})
const scopeLabelText = computed(() => `范围：${scopeValueText.value}，点击切换选择的图库`)

async function placeScopePop() {
  const anchor = scopeBtnRef.value
  const pop = scopePopRef.value
  if (!anchor || !pop) return
  const { x, y } = await computePosition(anchor, pop, {
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [offset(5), flip({ padding: 10 }), shift({ padding: 10 })],
  })
  Object.assign(pop.style, { left: `${x}px`, top: `${y}px` })
}

watch(scopeOpen, async (v) => {
  stopScopeFloat?.()
  stopScopeFloat = undefined
  if (!v) return
  await nextTick()
  if (scopeBtnRef.value && scopePopRef.value) {
    stopScopeFloat = autoUpdate(scopeBtnRef.value, scopePopRef.value, placeScopePop)
  }
})

watch(
  () => props.libs.map(keyOf),
  (keys) => {
    const valid = new Set(keys)
    const next = new Set([...selectedKeys.value].filter((k) => valid.has(k)))
    selectedKeys.value = next.size === 0 && keys.length > 0 && props.mode === 'all' ? new Set(keys) : next
  },
)
watch(
  () => props.mode,
  (m) => {
    selectedNode.value = null
    scopeOpen.value = false
    if (m === 'all') selectedKeys.value = new Set(props.libs.map(keyOf))
  },
)
watch(() => props.resetKey, () => {
  selectedNode.value = null
})

function toggleChip(k: string) {
  const next = new Set(selectedKeys.value)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  selectedKeys.value = next
}
function selectAllScope() {
  selectedKeys.value = new Set(props.libs.map(keyOf))
}
function clearScope() {
  selectedKeys.value = new Set()
}

const selectedLibs = computed(() => props.libs.filter((l) => selectedKeys.value.has(keyOf(l))))
const targetLibs = computed(() => (props.mode === 'all' ? selectedLibs.value : props.singleLib ? [props.singleLib] : []))

// ===== 节点选中 & 容量条联动 =====
const selectedNode = ref<GraphNodeKey | null>(null)
const hoverNodeKey = ref<GraphNodeKey | null>(null)
const hoverBarKey = ref<GraphNodeKey | null>(null)
const cardRef = ref<{ $el?: HTMLElement } | null>(null)

function toggleNode(k: GraphNodeKey) {
  selectedNode.value = selectedNode.value === k ? null : k
  if (selectedNode.value) {
    void nextTick(() => {
      cardRef.value?.$el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    })
  }
}

const focusKey = computed<GraphNodeKey | null>(() => {
  const k = hoverNodeKey.value ?? hoverBarKey.value ?? selectedNode.value
  if (!k || k === 'gps' || k === 'geocode') return null
  return k
})

function segClass(k: GraphNodeKey) {
  if (!focusKey.value) return ''
  return focusKey.value === k ? 'on' : 'dim'
}

function nodeClass(k: GraphNodeKey) {
  return {
    selected: selectedNode.value === k,
    'bar-hl': hoverBarKey.value === k,
  }
}

// ===== SVG 紧凑布局常量 =====
const VIEW_W = 740
const VIEW_H = 342
const ORIG_X = 6
const ORIG_W = 142
const ORIG_H = 58
const ORIG_Y = 142
const ORIG_R = ORIG_X + ORIG_W
const ORIG_CY = ORIG_Y + ORIG_H / 2

const C2_X = 240
const C2_W = 196
const C2_H = 52
const C2_R = C2_X + C2_W

const C3_X = 538
const C3_W = 196
const C3_H = 46
const C3_R = C3_X + C3_W

const posMini = { y: 10, cy: 33 }
const posHash = { y: 74, cy: 97 }
const posThumb = { y: 39, cy: 65 }
const posHeic = { y: 118, cy: 144 }
const posPreview = { y: 194, cy: 220 }
const posGps = { y: 270, cy: 296 }
const posGeo = { y: 273, cy: 296 }

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const cx = (x1 + x2) / 2
  return `M${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`
}
const midX = (x1: number, x2: number) => (x1 + x2) / 2
const midY = (y1: number, y2: number) => (y1 + y2) / 2
// 断线两半（在圆点周围留出缺口）
function bezierPoint(x1: number, y1: number, x2: number, y2: number, t: number) {
  const cx = (x1 + x2) / 2
  const mt = 1 - t
  const x = mt * mt * mt * x1 + 3 * mt * mt * t * cx + 3 * mt * t * t * cx + t * t * t * x2
  const y = mt * mt * mt * y1 + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t * t * t * y2
  return { x, y }
}
const curveStartHalf = (x1: number, y1: number, x2: number, y2: number) => {
  const p = bezierPoint(x1, y1, x2, y2, 0.36)
  return `M${x1} ${y1} L${p.x.toFixed(1)} ${p.y.toFixed(1)}`
}
const curveEndHalf = (x1: number, y1: number, x2: number, y2: number) => {
  const p = bezierPoint(x1, y1, x2, y2, 0.64)
  return `M${p.x.toFixed(1)} ${p.y.toFixed(1)} L${x2} ${y2}`
}
const plusPath = (x: number, y: number, r: number) => `M${x - r} ${y}h${r * 2}M${x} ${y - r}v${r * 2}`
const ringDash = (ratio: number, r: number) => {
  const c = 2 * Math.PI * r
  const v = Math.max(0.12, Math.min(1, ratio)) * c
  return `${v.toFixed(1)} ${c.toFixed(1)}`
}

// ===== 聚合统计 =====
type EdgeState = 'on' | 'off' | 'mixed'
type PreviewAggMode = PreviewMode | 'mixed'

function taskProgress(kind: TaskInfo['kind'], roots: Set<string | null>) {
  const running = props.activeTasks.filter((t) => t.kind === kind && t.status === 'running' && roots.has(t.target))
  if (!running.length) return { running: false, progress: 0 }
  let p = 0
  let n = 0
  for (const t of running) {
    if (t.total > 0) {
      p += Math.min(t.processed, t.total)
      n += t.total
    }
  }
  return { running: true, progress: n > 0 ? p / n : 0.28 }
}

function featureAgg(targets: LibraryInfo[], key: FeatureKey): { state: EdgeState; countText: string } {
  if (!targets.length) return { state: 'on', countText: '' }
  const onCount = targets.filter((l) => !l.disabledFeatures?.[key]).length
  if (onCount === targets.length) return { state: 'on', countText: '' }
  if (onCount === 0) return { state: 'off', countText: '' }
  return { state: 'mixed', countText: `${onCount}/${targets.length} 已开` }
}

const agg = computed(() => {
  const ts = targetLibs.value
  const rootSet = new Set<string | null>(ts.map((l) => l.root))
  let photos = 0
  let origBytes = 0
  let gpsCount = 0
  let namedGroups = 0
  let placeGroups = 0
  let thumbDone = 0
  let thumbBytes = 0
  let miniDone = 0
  let miniBytes = 0
  let hashDone = 0
  let hashBytes = 0
  let heicEligible = 0
  let heicDone = 0
  let heicBytes = 0
  let pvEligible = 0
  let pvDone = 0
  let pvBytes = 0

  for (const l of ts) {
    const k = keyOf(l)
    const s = props.summaries[k]
    const st = props.storageByKey[k]
    photos += l.photoCount
    origBytes += l.totalSize
    gpsCount += l.gpsCount
    namedGroups += l.namedGroups
    placeGroups += l.placeGroups
    if (s) {
      thumbDone += s.thumbDone
      miniDone += s.miniDone
      hashDone += s.thumbhashDone
      hashBytes += s.thumbhashBytes
      heicEligible += s.heicEligible
      heicDone += s.heicDone
      pvEligible += s.previewEligible
      pvDone += s.previewDone
      pvBytes += s.previewBytes
    }
    if (st) {
      thumbBytes += st.thumbs.bytes
      miniBytes += st.miniThumbs.bytes
      heicBytes += st.previews.bytes
      if (st.screenPreviews.bytes > 0) {
        pvBytes += st.screenPreviews.bytes - (s?.previewBytes ?? 0)
      }
    }
  }
  pvBytes = Math.max(0, pvBytes)

  const miniA = featureAgg(ts, 'mini-thumb')
  const hashA = featureAgg(ts, 'thumbhash')
  const heicA = featureAgg(ts, 'heic')
  const geoA = featureAgg(ts, 'geocode')

  // 高像素预览三态分布（避免含糊的「混合」）
  let pvMode: PreviewAggMode = 'eager'
  let pvCountText = ''
  if (ts.length > 0) {
    let eager = 0
    let onDemand = 0
    let off = 0
    for (const l of ts) {
      if (l.previewMode === 'eager') eager++
      else if (l.previewMode === 'on-demand') onDemand++
      else off++
    }
    const kinds = [eager > 0, onDemand > 0, off > 0].filter(Boolean).length
    if (kinds === 1) {
      pvMode = eager > 0 ? 'eager' : onDemand > 0 ? 'on-demand' : 'off'
    } else {
      pvMode = 'mixed'
      const parts: string[] = []
      if (eager > 0) parts.push(`预先 ${eager}`)
      if (onDemand > 0) parts.push(`查看时 ${onDemand}`)
      if (off > 0) parts.push(`停用 ${off}`)
      pvCountText = parts.join(' · ')
    }
  }

  const gpsPctVal = photos && gpsCount ? Math.floor((gpsCount * 1000) / photos) / 10 : 0
  const gpsPct = gpsPctVal === 0 && gpsCount > 0 ? '<0.1' : String(gpsPctVal)

  const dotOf = (state: EdgeState, done: number, total: number) => {
    if (state === 'off') return 'off'
    if (total === 0) return 'muted'
    return done >= total ? 'ok' : 'warn'
  }

  return {
    photos,
    origBytes,
    gpsPct,
    scan: taskProgress('scan', rootSet),
    thumb: {
      bytes: thumbBytes,
      ...taskProgress('thumb', rootSet),
      dotTone: dotOf('on', thumbDone, photos),
      desc: `${formatBytes(thumbBytes)} · ${photos === 0 ? '无照片' : thumbDone >= photos ? '已完成' : `差 ${(photos - thumbDone).toLocaleString()}`}`,
    },
    mini: {
      ...miniA,
      bytes: miniBytes,
      ...taskProgress('mini-thumb', rootSet),
      dotTone: dotOf(miniA.state, miniDone, photos),
      desc: miniA.state === 'off'
        ? `已停用${miniBytes > 0 ? ` · ${formatBytes(miniBytes)}` : ''}`
        : `${formatBytes(miniBytes)} · ${photos === 0 ? '无照片' : miniDone >= photos ? '已完成' : `差 ${(photos - miniDone).toLocaleString()}`}`,
    },
    hash: {
      ...hashA,
      bytes: hashBytes,
      ...taskProgress('thumbhash', rootSet),
      dotTone: dotOf(hashA.state, hashDone, photos),
      desc: hashA.state === 'off'
        ? `已停用${hashBytes > 0 ? ` · ${formatBytes(hashBytes)}` : ''}`
        : `${formatBytes(hashBytes)} · ${photos === 0 ? '无照片' : hashDone >= photos ? '已完成' : `差 ${(photos - hashDone).toLocaleString()}`}`,
    },
    heic: {
      ...heicA,
      bytes: heicBytes,
      ...taskProgress('heic', rootSet),
      dotTone: dotOf(heicA.state, heicDone, heicEligible),
      desc: heicA.state === 'off'
        ? `已停用${heicBytes > 0 ? ` · ${formatBytes(heicBytes)}` : ''}`
        : heicEligible === 0
          ? '无 HEIC 照片'
          : `${formatBytes(heicBytes)} · ${heicDone >= heicEligible ? '已完成' : `${heicDone}/${heicEligible}`}`,
    },
    preview: {
      mode: pvMode,
      countText: pvCountText,
      bytes: pvBytes,
      ...taskProgress('preview', rootSet),
      dotTone: dotOf(pvMode === 'off' ? 'off' : 'on', pvDone, pvEligible),
      desc: pvMode === 'off'
        ? `已停用${pvBytes > 0 ? ` · ${formatBytes(pvBytes)}` : ''}`
        : pvEligible === 0
          ? '无高像素图片'
          : pvMode === 'on-demand'
            ? `${formatBytes(pvBytes)} · 查看时生成`
            : pvMode === 'mixed'
              ? `${formatBytes(pvBytes)} · ${pvDone}/${pvEligible}`
              : `${formatBytes(pvBytes)} · ${pvDone >= pvEligible ? '已完成' : `${pvDone}/${pvEligible}`}`,
    },
    geo: {
      ...geoA,
      ...taskProgress('geocode', rootSet),
      dotTone: dotOf(geoA.state, namedGroups, placeGroups),
      desc: geoA.state === 'off'
        ? `已停用自动 · ${namedGroups}/${placeGroups}`
        : placeGroups === 0
          ? '无 GPS 地点'
          : `已有 ${namedGroups}/${placeGroups}`,
    },
  }
})

const pvTagW = computed(() => Math.max(76, agg.value.preview.countText.length * 7 + 16))

const totalCacheBytes = computed(
  () => agg.value.thumb.bytes + agg.value.mini.bytes + agg.value.hash.bytes + agg.value.heic.bytes + agg.value.preview.bytes,
)

const barSegments = computed(() => {
  const raw: { key: GraphNodeKey; label: string; tone: string; bytes: number; running: boolean }[] = [
    { key: 'thumb', label: '缩略图', tone: 'sc-thumb', bytes: agg.value.thumb.bytes, running: agg.value.thumb.running },
    { key: 'mini-thumb', label: '迷你缩略图', tone: 'sc-mini', bytes: agg.value.mini.bytes, running: agg.value.mini.running },
    { key: 'thumbhash', label: '占位图', tone: 'sc-hash', bytes: agg.value.hash.bytes, running: agg.value.hash.running },
    { key: 'heic', label: 'HEIC 转换', tone: 'sc-heic', bytes: agg.value.heic.bytes, running: agg.value.heic.running },
    { key: 'preview', label: '高像素预览', tone: 'sc-preview', bytes: agg.value.preview.bytes, running: agg.value.preview.running },
  ]
  return raw
    .filter((s) => s.bytes > 0 || s.running)
    .map((s) => ({ ...s, weight: Math.max(s.bytes, s.running ? 64 * 1024 : 1) }))
})

// ===== 圆点开关操作与气泡菜单 =====
const FEAT_NAMES: Record<FeatureKey, string> = {
  'mini-thumb': '迷你缩略图',
  thumbhash: '占位图',
  heic: 'HEIC 转换',
  geocode: '自动查地名',
}
const featName = (k: FeatureKey) => FEAT_NAMES[k]

function featureAria(key: FeatureKey, state: EdgeState) {
  if (state === 'off') return `开启${FEAT_NAMES[key]}`
  if (state === 'mixed') return `统一设置${FEAT_NAMES[key]}`
  return `停用${FEAT_NAMES[key]}`
}

function edgeTip(key: FeatureKey, state: EdgeState, countText: string) {
  if (state === 'off') return `已停用，点圆点重新开启「${FEAT_NAMES[key]}」`
  if (state === 'mixed') return `${countText}，点圆点统一开启或停用`
  return `已开启，点圆点停用「${FEAT_NAMES[key]}」`
}

const previewTip = computed(() => {
  const m = agg.value.preview.mode
  if (m === 'eager') return '预先生成（点圆点切换）'
  if (m === 'on-demand') return '查看时生成（点圆点切换）'
  if (m === 'off') return '已停用（点圆点重新开启）'
  return `${agg.value.preview.countText}（点圆点统一设置）`
})

const pvPopOpen = ref(false)
const pvPopRef = ref<HTMLElement>()
const pvPopStyle = ref<Record<string, string>>({})

function openPreviewPop(e: Event) {
  if (!targetLibs.value.length) return
  featPopKey.value = null
  const rect = (e.currentTarget as Element).getBoundingClientRect()
  const left = Math.min(window.innerWidth - 220, Math.max(12, rect.left + rect.width / 2 - 102))
  const top = Math.min(window.innerHeight - 150, Math.max(12, rect.bottom + 8))
  pvPopStyle.value = { left: `${left}px`, top: `${top}px` }
  pvPopOpen.value = !pvPopOpen.value
}
function pickPreviewMode(mode: PreviewMode) {
  pvPopOpen.value = false
  if (!targetLibs.value.length) return
  emit('set-preview-mode', mode, targetLibs.value)
}

const featPopKey = ref<FeatureKey | null>(null)
const featPopRef = ref<HTMLElement>()
const featPopStyle = ref<Record<string, string>>({})

function onFeatureDotClick(e: Event, feature: FeatureKey, state: EdgeState) {
  const targets = targetLibs.value
  if (!targets.length) return
  if (state === 'off') {
    emit('reconnect-feature', feature, targets)
  } else if (state === 'on') {
    emit('disconnect-feature', feature, targets)
  } else {
    pvPopOpen.value = false
    const rect = (e.currentTarget as Element).getBoundingClientRect()
    const left = Math.min(window.innerWidth - 220, Math.max(12, rect.left + rect.width / 2 - 102))
    const top = Math.min(window.innerHeight - 110, Math.max(12, rect.bottom + 8))
    featPopStyle.value = { left: `${left}px`, top: `${top}px` }
    featPopKey.value = featPopKey.value === feature ? null : feature
  }
}

function pickFeatureState(disabled: boolean) {
  const k = featPopKey.value
  featPopKey.value = null
  if (!k || !targetLibs.value.length) return
  if (disabled) emit('disconnect-feature', k, targetLibs.value)
  else emit('reconnect-feature', k, targetLibs.value)
}

function onDocPointer(e: PointerEvent) {
  const t = e.target as Node
  if (scopeOpen.value && !scopeBtnRef.value?.contains(t) && !scopePopRef.value?.contains(t)) scopeOpen.value = false
  if (pvPopOpen.value && !pvPopRef.value?.contains(t)) pvPopOpen.value = false
  if (featPopKey.value && !featPopRef.value?.contains(t)) featPopKey.value = null
}

function onDocKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (scopeOpen.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    scopeOpen.value = false
    scopeBtnRef.value?.focus()
  } else if (pvPopOpen.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    pvPopOpen.value = false
  } else if (featPopKey.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    featPopKey.value = null
  } else if (selectedNode.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    selectedNode.value = null
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointer)
  document.addEventListener('keydown', onDocKey, true)
})
onBeforeUnmount(() => {
  stopScopeFloat?.()
  document.removeEventListener('pointerdown', onDocPointer)
  document.removeEventListener('keydown', onDocKey, true)
})
</script>

<style scoped>
.lgv {
  margin-top: 28px;
}

.lgv.is-all {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  margin-top: 0;
  padding: 18px 36px 24px;
  box-sizing: border-box;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

/* 单图库头部 */
.lgv-single-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.lgv-single-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  font-weight: 600;
  letter-spacing: 0.07em;
  color: var(--ui-text-muted);
}

.lgv-single-tot {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.lgv-single-tot b {
  font-weight: 600;
  color: var(--ui-text-highlighted);
}

/* 全部图库头部 */
.lgv-all-head {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 12px;
  flex-shrink: 0;
}

.lgv-all-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.lgv-back {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.lgv-back:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.lgv-back:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgv-all-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

.lgv-all-sub {
  margin: 2px 0 0;
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

/* 范围选择器（低调单行下拉按钮） */
.lgv-scope-bar {
  display: flex;
  align-items: center;
  padding-left: 42px;
}

.lgv-scope-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 30px;
  padding: 0 10px 0 10px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 8px;
  background: transparent;
  color: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.lgv-scope-btn:hover,
.lgv-scope-btn.open {
  background: var(--ui-bg-accented);
  border-color: color-mix(in srgb, var(--ui-text-muted) 65%, transparent);
}

.lgv-scope-btn:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgv-scope-k {
  color: var(--ui-text-muted);
}

.lgv-scope-v {
  font-variant-numeric: tabular-nums;
}

.lgv-scope-caret {
  margin-left: 4px;
  color: var(--ui-text-muted);
  transition: transform 0.15s ease;
}

.lgv-scope-caret.open {
  transform: rotate(180deg);
}

/* 细容量条 */
.lgv-cap-wrap {
  margin-bottom: 10px;
  flex-shrink: 0;
}

.lgv-cap-bar {
  display: flex;
  align-items: stretch;
  height: 12px;
  gap: 4px;
}

.lgv-cache-track {
  display: flex;
  flex: 1;
  min-width: 0;
  gap: 2px;
}

.lgv-cap-empty {
  display: grid;
  flex: 1;
  place-items: center;
  border-radius: 4px;
  background: var(--ui-bg-accented);
  font-size: 10px;
  color: var(--ui-text-muted);
}

.lgv-seg {
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: var(--sc, #888);
  cursor: pointer;
  transition: opacity 0.15s ease, transform 0.15s ease, filter 0.15s ease;
}

.lgv-seg:hover,
.lgv-seg.on {
  opacity: 1;
  filter: brightness(1.1);
  transform: scaleY(1.25);
}

.lgv-seg.dim {
  opacity: 0.24;
}

.lgv-seg.is-orig {
  flex: 0 0 88px;
  display: grid;
  place-items: center;
  padding: 0 6px;
  background: repeating-linear-gradient(135deg, rgba(113, 113, 122, 0.28) 0 5px, rgba(113, 113, 122, 0.18) 5px 10px);
  font-size: 10px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
  white-space: nowrap;
}

html.dark .lgv-seg.is-orig {
  background: repeating-linear-gradient(135deg, #4b4b54 0 5px, #5a5a64 5px 10px);
  color: #f0f0f2;
}

.lgv-seg.run {
  background-image: repeating-linear-gradient(
    135deg,
    var(--sc, #888) 0 5px,
    color-mix(in srgb, var(--sc, #888) 60%, #000) 5px 10px
  );
  background-size: 14px 14px;
  animation: lgv-stripe 1s linear infinite;
}

@keyframes lgv-stripe {
  to { background-position: 14px 0; }
}

.lgv-brk {
  display: grid;
  place-items: center;
  width: 11px;
  font-size: 12px;
  line-height: 1;
  color: var(--ui-text-muted);
}

/* 关系树画布 */
.lgv-canvas {
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-bg-accented) 48%, var(--ui-bg));
  padding: 12px 14px 8px;
  box-sizing: border-box;
  flex-shrink: 0;
}

html.dark .lgv-canvas {
  background: #17171a;
}

.lgv-svg {
  width: 100%;
  height: auto;
  display: block;
  overflow: visible;
}

/* 连线（不响应点击） */
.lgv-edge {
  fill: none;
  stroke: color-mix(in srgb, var(--ui-text-muted) 65%, transparent);
  stroke-width: 1.5;
  pointer-events: none;
  transition: stroke 0.15s ease, opacity 0.15s ease;
}

.lgv-edge.dashed {
  stroke-dasharray: 5 4;
}

.lgv-edge.off-seg {
  stroke: color-mix(in srgb, var(--ui-text-muted) 38%, transparent);
  stroke-dasharray: 2 4;
}

.lgv-edge.run {
  stroke: var(--sd-warn);
  stroke-width: 2;
  stroke-dasharray: 6 4;
  animation: lgv-dash 0.85s linear infinite;
}

@keyframes lgv-dash {
  to { stroke-dashoffset: -10; }
}

/* 锁定标记 */
.lgv-lock-bg {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.2;
}

html.dark .lgv-lock-bg {
  fill: #232326;
  stroke: #3f3f46;
}

.lgv-lock-ico {
  fill: none;
  stroke: var(--ui-text-muted);
  stroke-width: 1.3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* 圆点开关（唯一响应连线点击的地方） */
.lgv-dot-ctl {
  cursor: pointer;
}

.lgv-dot-ctl:focus-visible {
  outline: none;
}

.lgv-dot-ctl:focus-visible .lgv-sw-ring {
  stroke: var(--ui-text-highlighted);
  stroke-width: 2.2;
}

.lgv-sw-ring {
  fill: var(--ui-bg);
  stroke: var(--ui-text-muted);
  stroke-width: 1.4;
  transition: transform 0.14s ease, stroke 0.14s ease, fill 0.14s ease;
}

html.dark .lgv-sw-ring {
  fill: #232326;
}

.lgv-sw-ring.off {
  stroke: var(--sd-ok);
}

.lgv-sw-ring.on-demand {
  stroke-dasharray: 3 2;
}

.lgv-dot-ctl:hover .lgv-sw-ring {
  transform: scale(1.18);
  stroke: var(--ui-text-highlighted);
  fill: var(--ui-bg-accented);
}

.lgv-dot-ctl:hover .lgv-sw-ring.off {
  stroke: var(--sd-ok);
  fill: color-mix(in srgb, var(--sd-ok) 18%, var(--ui-bg));
}

.lgv-sw-fill {
  fill: var(--ui-text-highlighted);
  transition: transform 0.14s ease;
}

.lgv-sw-half {
  fill: var(--ui-text-highlighted);
}

.lgv-sw-dash-ico {
  fill: none;
  stroke: var(--ui-text-highlighted);
  stroke-width: 1.6;
  stroke-linecap: round;
}

.lgv-sw-plus {
  fill: none;
  stroke: var(--sd-ok);
  stroke-width: 1.7;
  stroke-linecap: round;
}

/* 状态不一致计数标签 */
.lgv-cnt-tag {
  pointer-events: none;
}

.lgv-cnt-tag rect {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1;
}

html.dark .lgv-cnt-tag rect {
  fill: #26262a;
  stroke: #404048;
}

.lgv-cnt-tag text {
  fill: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 9.5px;
}

/* 节点 */
.lgv-node {
  cursor: pointer;
}

.lgv-node rect:first-of-type {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.25;
  transition: stroke 0.15s ease, fill 0.15s ease, opacity 0.15s ease;
}

html.dark .lgv-node rect:first-of-type {
  fill: #232326;
  stroke: #36363d;
}

.lgv-node:hover rect:first-of-type,
.lgv-node.bar-hl rect:first-of-type {
  stroke: color-mix(in srgb, var(--ui-text-highlighted) 65%, transparent);
  fill: var(--ui-bg-accented);
}

.lgv-node.selected rect:first-of-type {
  stroke: var(--ui-text-highlighted);
  stroke-width: 1.8;
  fill: var(--ui-bg-accented);
}

.lgv-node:focus-visible {
  outline: none;
}

.lgv-node:focus-visible rect:first-of-type {
  stroke: var(--ui-text-highlighted);
  stroke-width: 2.2;
}

.lgv-node.off {
  opacity: 0.56;
}

.lgv-node.off rect:first-of-type {
  stroke-dasharray: 4 3;
}

.lgv-accent {
  fill: var(--sc, #71717a);
  stroke: none;
  pointer-events: none;
}

.lgv-title {
  fill: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: 13px;
  pointer-events: none;
}

.lgv-sub {
  fill: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

.lgv-dot {
  fill: var(--ui-text-muted);
  pointer-events: none;
}

.lgv-dot.ok { fill: var(--sd-ok); }
.lgv-dot.warn { fill: var(--sd-warn); }
.lgv-dot.off,
.lgv-dot.muted { fill: color-mix(in srgb, var(--ui-text-muted) 45%, transparent); }

.lgv-ring-bg {
  fill: none;
  stroke: color-mix(in srgb, var(--sd-warn) 25%, transparent);
  stroke-width: 2.6;
}

.lgv-ring-fg.run {
  fill: none;
  stroke: var(--sd-warn);
  stroke-width: 2.6;
  stroke-linecap: round;
}

/* 图例 */
.lgv-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 6px;
  padding: 2px 4px;
  font-size: 11px;
  color: var(--ui-text-muted);
}

.lgv-legend span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.lgv-legend-hint {
  margin-left: auto;
  opacity: 0.8;
}

.lgv-legend .sw {
  display: inline-block;
  width: 14px;
  height: 0;
  border-top: 1.8px solid var(--ui-text-muted);
}

.lgv-legend .sw.dashed { border-top-style: dashed; }
.lgv-legend .sw.off { border-top-style: dotted; opacity: 0.6; }
.lgv-legend .sw.run { border-top-color: var(--sd-warn); border-top-style: dashed; }
.lgv-legend .sw.lock {
  width: 8px;
  height: 8px;
  border: 1.3px solid var(--ui-text-muted);
  border-radius: 2px;
}

/* 卡片过渡 */
.lgv-card-fade-enter-active,
.lgv-card-fade-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.lgv-card-fade-enter-from,
.lgv-card-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

/* 类别色 */
.sc-orig { --sc: #71717a; }
.sc-thumb { --sc: #4f8ef7; }
.sc-mini { --sc: #8b76e8; }
.sc-hash { --sc: #2fb3a3; }
.sc-heic { --sc: #d96ea6; }
.sc-preview { --sc: #e59a24; }
.sc-gps { --sc: #4f8ef7; }
.sc-info { --sc: #5ba972; }

html[data-motion='low'] .lgv-edge.run,
html[data-motion='low'] .lgv-seg.run {
  animation: none;
}

html[data-motion='low'] .lgv-edge,
html[data-motion='low'] .lgv-seg,
html[data-motion='low'] .lgv-sw-ring,
html[data-motion='low'] .lgv-node rect:first-of-type,
html[data-motion='low'] .lgv-scope-btn,
html[data-motion='low'] .lgv-scope-caret,
html[data-motion='low'] .lgv-card-fade-enter-active,
html[data-motion='low'] .lgv-card-fade-leave-active {
  transition: none;
}
</style>

<style>
.lgv-pop {
  position: fixed;
  z-index: 1250;
  min-width: 204px;
  padding: 5px;
  border-radius: 10px;
  border: 1px solid #d6d0c3;
  background: #faf8f3;
  color: var(--ui-text);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.2);
  font-family: var(--sd-font, var(--font-kaiti));
}

html.dark .lgv-pop {
  border-color: #3d3d42;
  background: #28282c;
  color: #ececee;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.52);
}

.lgv-pop-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.lgv-pop-item:hover {
  background: rgba(127, 127, 127, 0.14);
}

.lgv-pop-item.on {
  background: rgba(127, 127, 127, 0.18);
  font-weight: 600;
}

.lgv-pop-item.danger {
  color: var(--ui-error, #e5484d);
}

.lgv-pop-item.danger:hover {
  background: rgba(229, 72, 77, 0.12);
}

.lgv-pop-sub {
  margin-left: auto;
  font-size: 11px;
  color: var(--ui-text-muted);
  font-weight: 400;
}

.lgv-pop-sep {
  height: 1px;
  margin: 4px 6px;
  background: rgba(127, 127, 127, 0.22);
}

.lgv-line-swatch {
  display: inline-block;
  width: 14px;
  height: 0;
  flex-shrink: 0;
  border-top: 2px solid currentColor;
}

.lgv-line-swatch.dashed { border-top-style: dashed; }
.lgv-line-swatch.off { border-top-style: dotted; }

/* 范围选择浮层 */
.lgv-scope-pop {
  width: 280px;
  padding: 6px;
}

.lgv-scope-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 8px 6px;
  border-bottom: 1px solid rgba(127, 127, 127, 0.16);
}

.lgv-scope-count {
  font-size: 11px;
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
}

.lgv-scope-acts {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.lgv-scope-act {
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-highlighted);
  font-family: inherit;
  font-size: 12px;
  cursor: pointer;
}

.lgv-scope-act:hover:not(:disabled) {
  background: rgba(127, 127, 127, 0.14);
}

.lgv-scope-act:disabled {
  opacity: 0.35;
  cursor: default;
}

.lgv-scope-act:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgv-scope-dot {
  font-size: 12px;
  color: var(--ui-text-muted);
}

.lgv-scope-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
  max-height: 312px;
  margin-top: 4px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.lgv-scope-item {
  display: grid;
  grid-template-columns: 15px 1fr auto;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 32px;
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.lgv-scope-item:hover {
  background: rgba(127, 127, 127, 0.12);
}

.lgv-scope-item:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: -2px;
}

.lgv-scope-box {
  display: grid;
  place-items: center;
  width: 15px;
  height: 15px;
  box-sizing: border-box;
  border: 1.5px solid var(--ui-text-muted);
  border-radius: 4px;
  color: #faf8f3;
}

html.dark .lgv-scope-box {
  color: #1f1f22;
}

.lgv-scope-box.on {
  border-color: var(--ui-text-highlighted);
  background: var(--ui-text-highlighted);
}

html.dark .lgv-scope-box.on {
  border-color: #f4f4f5;
  background: #f4f4f5;
}

.lgv-scope-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lgv-scope-num {
  font-size: 11px;
  color: var(--ui-text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>

<template>
  <div class="lgv">
    <!-- 顶部栏：当前视图说明 + 批量模式下勾选要作用的图库 -->
    <div class="lgv-head">
      <div class="lgv-head-info">
        <span v-if="batchMode" class="lgv-head-title">全部图库汇总 · 已选 {{ batchSelectedLibs.length }} / {{ libs.length }} 个</span>
        <span v-else-if="activeLib" class="lgv-head-title">{{ nameOf(activeLib) }} · 生成关系图</span>
        <span class="lgv-head-hint">
          {{ batchMode ? '点击连线可批量断开 / 重连或切换预览方式' : '点击连线可断开 / 重连；点左侧根节点进入批量汇总' }}
        </span>
      </div>
      <div v-if="batchMode && libs.length" class="lgv-batch-chips" role="group" aria-label="选择批量作用的图库">
        <button type="button" class="lgv-chip-act"
          @click="toggleBatchAll">{{ batchSelectedKeys.size === libs.length ? '清空' : '全选' }}</button>
        <button v-for="l in libs" :key="keyOf(l)" type="button" class="lgv-chip"
          :class="{ on: batchSelectedKeys.has(keyOf(l)) }"
          :aria-pressed="batchSelectedKeys.has(keyOf(l))"
          @click="toggleBatchKey(keyOf(l))">{{ nameOf(l) }}</button>
      </div>
    </div>

    <!-- 关系图画布 -->
    <div class="lgv-canvas-wrap">
      <svg class="lgv-svg" :viewBox="`0 0 ${VIEW_W} ${viewH}`" :aria-label="batchMode ? '全部图库生成关系图' : '图库生成关系图'">
        <!-- ① 根节点「图库」 → 每个图库节点（断开 = 移除图库，仅单图库模式） -->
        <g v-for="ln in libLayout" :key="'e-lib-' + ln.key">
          <path class="lgv-edge"
            :class="{
              active: batchMode ? batchSelectedKeys.has(ln.key) : ln.key === activeKey,
              muted: batchMode ? !batchSelectedKeys.has(ln.key) : ln.key !== activeKey,
              run: isLibRunning(ln.lib),
            }"
            :d="curve(ROOT_X + ROOT_W, rootY, LIB_X, ln.cy)" />
          <!-- 仅单图库模式下可点击断开此线（移除图库） -->
          <g v-if="!batchMode && ln.key === activeKey" class="lgv-edge-ctl" role="button" tabindex="0"
            :aria-label="`移除图库 ${nameOf(ln.lib)}`"
            v-tooltip="`断开将移除图库「${nameOf(ln.lib)}」（原图不动）`"
            @click.stop="emit('remove-lib', ln.lib)"
            @keydown.enter.prevent="emit('remove-lib', ln.lib)"
            @keydown.space.prevent="emit('remove-lib', ln.lib)">
            <circle :cx="midX(ROOT_X + ROOT_W, LIB_X)" :cy="midY(rootY, ln.cy)" r="18" fill="transparent" />
            <circle class="lgv-badge danger" :cx="midX(ROOT_X + ROOT_W, LIB_X)" :cy="midY(rootY, ln.cy)" r="9" />
            <path class="lgv-badge-ico danger" :d="crossPath(midX(ROOT_X + ROOT_W, LIB_X), midY(rootY, ln.cy), 3.2)" />
          </g>
        </g>

        <!-- ② 选中图库（或批量汇总根节点） → 原图 -->
        <path v-if="activeLibLayout && !batchMode" class="lgv-edge active"
          :class="{ run: isLibScanning(activeLibLayout.lib) }"
          :d="curve(LIB_X + LIB_W, activeLibLayout.cy, ORIG_X, treeY)" />
        <g v-else-if="batchMode">
          <path v-for="ln in libLayout.filter((x) => batchSelectedKeys.has(x.key))" :key="'e-bo-' + ln.key"
            class="lgv-edge active" :class="{ run: isLibScanning(ln.lib) }"
            :d="curve(LIB_X + LIB_W, ln.cy, ORIG_X, treeY)" />
        </g>

        <!-- ③ 原图 → 缩略图（锁定，不可断开） -->
        <g>
          <path class="lgv-edge active" :class="{ run: agg.thumb.running }"
            :d="curve(ORIG_X + ORIG_W, treeY, C4_X, posThumb.y + C4_H / 2)" />
          <g class="lgv-edge-lock" v-tooltip="'相册墙离不开缩略图，此连线已锁定，不可断开'">
            <circle class="lgv-lock-bg" :cx="midX(ORIG_X + ORIG_W, C4_X)" :cy="midY(treeY, posThumb.y + C4_H / 2)" r="10" />
            <g :transform="`translate(${midX(ORIG_X + ORIG_W, C4_X) - 6}, ${midY(treeY, posThumb.y + C4_H / 2) - 6})`">
              <rect x="2.5" y="5.5" width="7" height="5" rx="1" class="lgv-lock-ico" />
              <path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" class="lgv-lock-ico" />
            </g>
          </g>
        </g>

        <!-- ④ 缩略图 → 迷你缩略图（可断开 / 重连） -->
        <g>
          <path class="lgv-edge"
            :class="{
              active: agg.mini.state !== 'off',
              off: agg.mini.state === 'off',
              mixed: agg.mini.state === 'mixed',
              run: agg.mini.running,
            }"
            :d="curve(C4_X + C4_W, posThumb.y + C4_H / 2, C5_X, posMini.y + C5_H / 2)" />
          <g class="lgv-edge-ctl" role="button" tabindex="0"
            :aria-label="agg.mini.state === 'off' ? '重新连接迷你缩略图' : '断开迷你缩略图'"
            v-tooltip="edgeTip('mini-thumb', agg.mini.state)"
            @click.stop="onToggleFeature('mini-thumb', agg.mini.state)"
            @keydown.enter.prevent="onToggleFeature('mini-thumb', agg.mini.state)"
            @keydown.space.prevent="onToggleFeature('mini-thumb', agg.mini.state)">
            <circle :cx="midX(C4_X + C4_W, C5_X)" :cy="midY(posThumb.y + C4_H / 2, posMini.y + C5_H / 2)" r="18" fill="transparent" />
            <circle class="lgv-badge" :class="{ off: agg.mini.state === 'off' }"
              :cx="midX(C4_X + C4_W, C5_X)" :cy="midY(posThumb.y + C4_H / 2, posMini.y + C5_H / 2)" r="9" />
            <path class="lgv-badge-ico" :class="{ off: agg.mini.state === 'off' }"
              :d="agg.mini.state === 'off'
                ? plusPath(midX(C4_X + C4_W, C5_X), midY(posThumb.y + C4_H / 2, posMini.y + C5_H / 2), 3.6)
                : crossPath(midX(C4_X + C4_W, C5_X), midY(posThumb.y + C4_H / 2, posMini.y + C5_H / 2), 3)" />
          </g>
        </g>

        <!-- ⑤ 缩略图 → 占位图（可断开 / 重连） -->
        <g>
          <path class="lgv-edge"
            :class="{
              active: agg.hash.state !== 'off',
              off: agg.hash.state === 'off',
              mixed: agg.hash.state === 'mixed',
              run: agg.hash.running,
            }"
            :d="curve(C4_X + C4_W, posThumb.y + C4_H / 2, C5_X, posHash.y + C5_H / 2)" />
          <g class="lgv-edge-ctl" role="button" tabindex="0"
            :aria-label="agg.hash.state === 'off' ? '重新连接占位图' : '断开占位图'"
            v-tooltip="edgeTip('thumbhash', agg.hash.state)"
            @click.stop="onToggleFeature('thumbhash', agg.hash.state)"
            @keydown.enter.prevent="onToggleFeature('thumbhash', agg.hash.state)"
            @keydown.space.prevent="onToggleFeature('thumbhash', agg.hash.state)">
            <circle :cx="midX(C4_X + C4_W, C5_X)" :cy="midY(posThumb.y + C4_H / 2, posHash.y + C5_H / 2)" r="18" fill="transparent" />
            <circle class="lgv-badge" :class="{ off: agg.hash.state === 'off' }"
              :cx="midX(C4_X + C4_W, C5_X)" :cy="midY(posThumb.y + C4_H / 2, posHash.y + C5_H / 2)" r="9" />
            <path class="lgv-badge-ico" :class="{ off: agg.hash.state === 'off' }"
              :d="agg.hash.state === 'off'
                ? plusPath(midX(C4_X + C4_W, C5_X), midY(posThumb.y + C4_H / 2, posHash.y + C5_H / 2), 3.6)
                : crossPath(midX(C4_X + C4_W, C5_X), midY(posThumb.y + C4_H / 2, posHash.y + C5_H / 2), 3)" />
          </g>
        </g>

        <!-- ⑥ 原图 → HEIC 转换（可断开 / 重连） -->
        <g>
          <path class="lgv-edge"
            :class="{
              active: agg.heic.state !== 'off',
              off: agg.heic.state === 'off',
              mixed: agg.heic.state === 'mixed',
              run: agg.heic.running,
            }"
            :d="curve(ORIG_X + ORIG_W, treeY, C4_X, posHeic.y + C4_H / 2)" />
          <g class="lgv-edge-ctl" role="button" tabindex="0"
            :aria-label="agg.heic.state === 'off' ? '重新连接 HEIC 转换' : '断开 HEIC 转换'"
            v-tooltip="edgeTip('heic', agg.heic.state)"
            @click.stop="onToggleFeature('heic', agg.heic.state)"
            @keydown.enter.prevent="onToggleFeature('heic', agg.heic.state)"
            @keydown.space.prevent="onToggleFeature('heic', agg.heic.state)">
            <circle :cx="midX(ORIG_X + ORIG_W, C4_X)" :cy="midY(treeY, posHeic.y + C4_H / 2)" r="18" fill="transparent" />
            <circle class="lgv-badge" :class="{ off: agg.heic.state === 'off' }"
              :cx="midX(ORIG_X + ORIG_W, C4_X)" :cy="midY(treeY, posHeic.y + C4_H / 2)" r="9" />
            <path class="lgv-badge-ico" :class="{ off: agg.heic.state === 'off' }"
              :d="agg.heic.state === 'off'
                ? plusPath(midX(ORIG_X + ORIG_W, C4_X), midY(treeY, posHeic.y + C4_H / 2), 3.6)
                : crossPath(midX(ORIG_X + ORIG_W, C4_X), midY(treeY, posHeic.y + C4_H / 2), 3)" />
          </g>
        </g>

        <!-- ⑦ 原图 → 高像素图片预览（三态：实线=预先生成 / 虚线=查看时生成 / 断开=不生成） -->
        <g>
          <path class="lgv-edge"
            :class="{
              active: agg.preview.mode === 'eager',
              dashed: agg.preview.mode === 'on-demand',
              off: agg.preview.mode === 'off',
              mixed: agg.preview.mode === 'mixed',
              run: agg.preview.running,
            }"
            :d="curve(ORIG_X + ORIG_W, treeY, C4_X, posPreview.y + C4_H / 2)" />
          <g class="lgv-edge-ctl" role="button" tabindex="0"
            aria-label="切换高像素图片预览生成方式"
            v-tooltip="previewEdgeTip"
            @click.stop="openPreviewPop($event)"
            @keydown.enter.prevent="openPreviewPop($event)"
            @keydown.space.prevent="openPreviewPop($event)">
            <circle :cx="midX(ORIG_X + ORIG_W, C4_X)" :cy="midY(treeY, posPreview.y + C4_H / 2)" r="20" fill="transparent" />
            <circle class="lgv-badge is-pv" :class="{ off: agg.preview.mode === 'off', dash: agg.preview.mode === 'on-demand' }"
              :cx="midX(ORIG_X + ORIG_W, C4_X)" :cy="midY(treeY, posPreview.y + C4_H / 2)" r="9.5" />
            <circle v-if="agg.preview.mode === 'eager'" class="lgv-pv-dot"
              :cx="midX(ORIG_X + ORIG_W, C4_X)" :cy="midY(treeY, posPreview.y + C4_H / 2)" r="3.2" />
            <path v-else-if="agg.preview.mode === 'on-demand'" class="lgv-badge-ico"
              :d="`M${midX(ORIG_X + ORIG_W, C4_X) - 4.5} ${midY(treeY, posPreview.y + C4_H / 2)}h2.5M${midX(ORIG_X + ORIG_W, C4_X) + 2} ${midY(treeY, posPreview.y + C4_H / 2)}h2.5`" />
            <path v-else-if="agg.preview.mode === 'off'" class="lgv-badge-ico off"
              :d="plusPath(midX(ORIG_X + ORIG_W, C4_X), midY(treeY, posPreview.y + C4_H / 2), 3.6)" />
            <text v-else class="lgv-pv-q" :x="midX(ORIG_X + ORIG_W, C4_X)" :y="midY(treeY, posPreview.y + C4_H / 2) + 3.5" text-anchor="middle">…</text>
          </g>
        </g>

        <!-- ⑧ 原图 → 位置（GPS） -->
        <path class="lgv-edge active" :d="curve(ORIG_X + ORIG_W, treeY, C4_X, posGps.y + C4_H / 2)" />

        <!-- ⑨ 位置（GPS） → 地名（可断开 / 重连） -->
        <g>
          <path class="lgv-edge"
            :class="{
              active: agg.geo.state !== 'off',
              off: agg.geo.state === 'off',
              mixed: agg.geo.state === 'mixed',
              run: agg.geo.running,
            }"
            :d="curve(C4_X + C4_W, posGps.y + C4_H / 2, C5_X, posGeo.y + C5_H / 2)" />
          <g class="lgv-edge-ctl" role="button" tabindex="0"
            :aria-label="agg.geo.state === 'off' ? '重新连接自动地名查询' : '断开自动地名查询'"
            v-tooltip="edgeTip('geocode', agg.geo.state)"
            @click.stop="onToggleFeature('geocode', agg.geo.state)"
            @keydown.enter.prevent="onToggleFeature('geocode', agg.geo.state)"
            @keydown.space.prevent="onToggleFeature('geocode', agg.geo.state)">
            <circle :cx="midX(C4_X + C4_W, C5_X)" :cy="midY(posGps.y + C4_H / 2, posGeo.y + C5_H / 2)" r="18" fill="transparent" />
            <circle class="lgv-badge" :class="{ off: agg.geo.state === 'off' }"
              :cx="midX(C4_X + C4_W, C5_X)" :cy="midY(posGps.y + C4_H / 2, posGeo.y + C5_H / 2)" r="9" />
            <path class="lgv-badge-ico" :class="{ off: agg.geo.state === 'off' }"
              :d="agg.geo.state === 'off'
                ? plusPath(midX(C4_X + C4_W, C5_X), midY(posGps.y + C4_H / 2, posGeo.y + C5_H / 2), 3.6)
                : crossPath(midX(C4_X + C4_W, C5_X), midY(posGps.y + C4_H / 2, posGeo.y + C5_H / 2), 3)" />
          </g>
        </g>

        <!-- ===== 节点 ===== -->

        <!-- 根节点：「图库」（可点击进入批量模式） -->
        <g class="lgv-node-btn" :class="{ selected: batchMode }" role="button" tabindex="0"
          :aria-pressed="batchMode" aria-label="图库根节点：点击切换全部图库汇总"
          @click="emit('select-batch')" @keydown.enter.prevent="emit('select-batch')" @keydown.space.prevent="emit('select-batch')">
          <rect :x="ROOT_X" :y="rootY - ROOT_H / 2" :width="ROOT_W" :height="ROOT_H" rx="10" />
          <text class="lgv-title" :x="ROOT_X + 14" :y="rootY - 4">图库</text>
          <text class="lgv-sub" :x="ROOT_X + 14" :y="rootY + 14">{{ libs.length }} 个 · 汇总</text>
        </g>
        <!-- 根节点上的「+」：添加图库（放在正上方，与右侧移除连线徽标彻底分开） -->
        <g class="lgv-add-btn" role="button" tabindex="0" aria-label="添加图库" v-tooltip="'添加图库'"
          @click.stop="emit('add-lib')" @keydown.enter.prevent="emit('add-lib')" @keydown.space.prevent="emit('add-lib')">
          <circle :cx="ROOT_X + ROOT_W / 2" :cy="rootY - ROOT_H / 2 - 18" r="11" />
          <path :d="plusPath(ROOT_X + ROOT_W / 2, rootY - ROOT_H / 2 - 18, 4.2)" />
        </g>

        <!-- 图库子节点（可点击切换当前图库） -->
        <g v-for="ln in libLayout" :key="'n-lib-' + ln.key" class="lgv-node-btn"
          :class="{ selected: !batchMode && ln.key === activeKey, dimmed: batchMode && !batchSelectedKeys.has(ln.key) }"
          role="button" tabindex="0"
          :aria-pressed="!batchMode && ln.key === activeKey"
          :aria-label="`切换到图库 ${nameOf(ln.lib)}`"
          @click="emit('select-lib', ln.lib)"
          @keydown.enter.prevent="emit('select-lib', ln.lib)"
          @keydown.space.prevent="emit('select-lib', ln.lib)">
          <rect :x="LIB_X" :y="ln.cy - LIB_H / 2" :width="LIB_W" :height="LIB_H" rx="9" />
          <text class="lgv-title" :x="LIB_X + 12" :y="ln.cy - 3">{{ trunc(nameOf(ln.lib), 14) }}</text>
          <text class="lgv-sub" :x="LIB_X + 12" :y="ln.cy + 13">
            {{ ln.lib.photoCount.toLocaleString() }} 张 · {{ formatSize(ln.lib.totalSize) }}
            <tspan v-if="ln.lib.root !== null && !ln.lib.online" class="lgv-warn-t"> 离线</tspan>
          </text>
        </g>

        <!-- 原图（不可点击，无悬停效果） -->
        <g class="lgv-node">
          <rect :x="ORIG_X" :y="treeY - ORIG_H / 2" :width="ORIG_W" :height="ORIG_H" rx="10" />
          <text class="lgv-title" :x="ORIG_X + 13" :y="treeY - 4">原图</text>
          <text class="lgv-sub" :x="ORIG_X + 13" :y="treeY + 14">{{ formatSize(agg.origBytes) }} · {{ agg.photos.toLocaleString() }} 张</text>
        </g>

        <!-- 缩略图 -->
        <g class="lgv-node">
          <rect :x="C4_X" :y="posThumb.y" :width="C4_W" :height="C4_H" rx="10" />
          <text class="lgv-title" :x="C4_X + 13" :y="posThumb.y + 22">缩略图</text>
          <text class="lgv-sub" :x="C4_X + 13" :y="posThumb.y + 40">{{ agg.thumb.desc }}</text>
          <circle class="lgv-ring-bg" :cx="C4_X + C4_W - 22" :cy="posThumb.y + C4_H / 2" r="9.5" />
          <circle class="lgv-ring-fg" :class="agg.thumb.ringTone" :cx="C4_X + C4_W - 22" :cy="posThumb.y + C4_H / 2" r="9.5"
            :stroke-dasharray="ringDash(agg.thumb.ratio)" :transform="`rotate(-90 ${C4_X + C4_W - 22} ${posThumb.y + C4_H / 2})`" />
        </g>

        <!-- 迷你缩略图 -->
        <g class="lgv-node" :class="{ off: agg.mini.state === 'off' }">
          <rect :x="C5_X" :y="posMini.y" :width="C5_W" :height="C5_H" rx="10" />
          <text class="lgv-title" :x="C5_X + 13" :y="posMini.y + 20">迷你缩略图</text>
          <text class="lgv-sub" :x="C5_X + 13" :y="posMini.y + 37">{{ agg.mini.desc }}</text>
          <circle class="lgv-ring-bg" :cx="C5_X + C5_W - 22" :cy="posMini.y + C5_H / 2" r="9" />
          <circle class="lgv-ring-fg" :class="agg.mini.ringTone" :cx="C5_X + C5_W - 22" :cy="posMini.y + C5_H / 2" r="9"
            :stroke-dasharray="ringDash(agg.mini.ratio, 9)" :transform="`rotate(-90 ${C5_X + C5_W - 22} ${posMini.y + C5_H / 2})`" />
        </g>

        <!-- 占位图 -->
        <g class="lgv-node" :class="{ off: agg.hash.state === 'off' }">
          <rect :x="C5_X" :y="posHash.y" :width="C5_W" :height="C5_H" rx="10" />
          <text class="lgv-title" :x="C5_X + 13" :y="posHash.y + 20">占位图</text>
          <text class="lgv-sub" :x="C5_X + 13" :y="posHash.y + 37">{{ agg.hash.desc }}</text>
          <circle class="lgv-ring-bg" :cx="C5_X + C5_W - 22" :cy="posHash.y + C5_H / 2" r="9" />
          <circle class="lgv-ring-fg" :class="agg.hash.ringTone" :cx="C5_X + C5_W - 22" :cy="posHash.y + C5_H / 2" r="9"
            :stroke-dasharray="ringDash(agg.hash.ratio, 9)" :transform="`rotate(-90 ${C5_X + C5_W - 22} ${posHash.y + C5_H / 2})`" />
        </g>

        <!-- HEIC 转换 -->
        <g class="lgv-node" :class="{ off: agg.heic.state === 'off' }">
          <rect :x="C4_X" :y="posHeic.y" :width="C4_W" :height="C4_H" rx="10" />
          <text class="lgv-title" :x="C4_X + 13" :y="posHeic.y + 22">HEIC 转换</text>
          <text class="lgv-sub" :x="C4_X + 13" :y="posHeic.y + 40">{{ agg.heic.desc }}</text>
          <circle class="lgv-ring-bg" :cx="C4_X + C4_W - 22" :cy="posHeic.y + C4_H / 2" r="9.5" />
          <circle class="lgv-ring-fg" :class="agg.heic.ringTone" :cx="C4_X + C4_W - 22" :cy="posHeic.y + C4_H / 2" r="9.5"
            :stroke-dasharray="ringDash(agg.heic.ratio)" :transform="`rotate(-90 ${C4_X + C4_W - 22} ${posHeic.y + C4_H / 2})`" />
        </g>

        <!-- 高像素图片预览 -->
        <g class="lgv-node" :class="{ off: agg.preview.mode === 'off' }">
          <rect :x="C4_X" :y="posPreview.y" :width="C4_W" :height="C4_H" rx="10" />
          <text class="lgv-title" :x="C4_X + 13" :y="posPreview.y + 22">高像素图片预览</text>
          <text class="lgv-sub" :x="C4_X + 13" :y="posPreview.y + 40">{{ agg.preview.desc }}</text>
          <circle class="lgv-ring-bg" :cx="C4_X + C4_W - 22" :cy="posPreview.y + C4_H / 2" r="9.5" />
          <circle class="lgv-ring-fg" :class="agg.preview.ringTone" :cx="C4_X + C4_W - 22" :cy="posPreview.y + C4_H / 2" r="9.5"
            :stroke-dasharray="ringDash(agg.preview.ratio)" :transform="`rotate(-90 ${C4_X + C4_W - 22} ${posPreview.y + C4_H / 2})`" />
        </g>

        <!-- 位置（GPS） -->
        <g class="lgv-node">
          <rect :x="C4_X" :y="posGps.y" :width="C4_W" :height="C4_H" rx="10" />
          <text class="lgv-title" :x="C4_X + 13" :y="posGps.y + 22">位置（GPS）</text>
          <text class="lgv-sub" :x="C4_X + 13" :y="posGps.y + 40">带 GPS {{ agg.gpsPct }}%</text>
          <circle class="lgv-ring-bg" :cx="C4_X + C4_W - 22" :cy="posGps.y + C4_H / 2" r="9.5" />
          <circle class="lgv-ring-fg water" :cx="C4_X + C4_W - 22" :cy="posGps.y + C4_H / 2" r="9.5"
            :stroke-dasharray="ringDash(agg.gpsRatio)" :transform="`rotate(-90 ${C4_X + C4_W - 22} ${posGps.y + C4_H / 2})`" />
        </g>

        <!-- 地名 -->
        <g class="lgv-node" :class="{ off: agg.geo.state === 'off' }">
          <rect :x="C5_X" :y="posGeo.y" :width="C5_W" :height="C5_H" rx="10" />
          <text class="lgv-title" :x="C5_X + 13" :y="posGeo.y + 20">地名</text>
          <text class="lgv-sub" :x="C5_X + 13" :y="posGeo.y + 37">{{ agg.geo.desc }}</text>
          <circle class="lgv-ring-bg" :cx="C5_X + C5_W - 22" :cy="posGeo.y + C5_H / 2" r="9" />
          <circle class="lgv-ring-fg" :class="agg.geo.ringTone" :cx="C5_X + C5_W - 22" :cy="posGeo.y + C5_H / 2" r="9"
            :stroke-dasharray="ringDash(agg.geo.ratio, 9)" :transform="`rotate(-90 ${C5_X + C5_W - 22} ${posGeo.y + C5_H / 2})`" />
        </g>
      </svg>

      <!-- 高像素预览三态选择气泡 -->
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
            <span class="lgv-pop-sub">打开时当场生成</span>
          </button>
          <div class="lgv-pop-sep"></div>
          <button type="button" role="menuitem" class="lgv-pop-item danger" :class="{ on: agg.preview.mode === 'off' }"
            @click="pickPreviewMode('off')">
            <span class="lgv-line-swatch off"></span>
            <span>断开（不生成）</span>
            <span class="lgv-pop-sub">退回原图、瓦片失效</span>
          </button>
        </div>
      </Teleport>
    </div>

    <!-- 图例 -->
    <div class="lgv-legend" aria-hidden="true">
      <span><i class="sw solid"></i>实线：已启用 / 预先生成</span>
      <span><i class="sw dashed"></i>虚线：查看时生成</span>
      <span><i class="sw off"></i>断线：已停用</span>
      <span><i class="sw run"></i>流动：任务运行中</span>
      <span><i class="sw lock"></i>锁：不可断开</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { TaskInfo } from '../../composables/tasks'
import type { StorageParts } from '../../composables/libraryStorage'
import { formatBytes, formatSize, keyOf, nameOf, type FeatureKey, type LibraryInfo, type LibraryMaintSummary, type PreviewMode } from './types'

const props = defineProps<{
  libs: LibraryInfo[]
  activeKey: string | null
  batchMode: boolean
  summaries: Record<string, LibraryMaintSummary>
  storageByKey: Record<string, StorageParts>
  activeTasks: TaskInfo[]
}>()

const emit = defineEmits<{
  (e: 'select-lib', lib: LibraryInfo): void
  (e: 'select-batch'): void
  (e: 'add-lib'): void
  (e: 'remove-lib', lib: LibraryInfo): void
  (e: 'disconnect-feature', feature: FeatureKey, targets: LibraryInfo[]): void
  (e: 'reconnect-feature', feature: FeatureKey, targets: LibraryInfo[]): void
  (e: 'set-preview-mode', mode: PreviewMode, targets: LibraryInfo[]): void
}>()

// 批量模式下选中的图库（默认全选）
const batchSelectedKeys = ref<Set<string>>(new Set(props.libs.map(keyOf)))
watch(
  () => props.libs.map(keyOf),
  (keys) => {
    const valid = new Set(keys)
    const next = new Set([...batchSelectedKeys.value].filter((k) => valid.has(k)))
    if (next.size === 0 && keys.length > 0 && props.batchMode) {
      batchSelectedKeys.value = new Set(keys)
    } else {
      batchSelectedKeys.value = next
    }
  },
)
watch(
  () => props.batchMode,
  (on) => {
    if (on && batchSelectedKeys.value.size === 0) {
      batchSelectedKeys.value = new Set(props.libs.map(keyOf))
    }
  },
)

function toggleBatchKey(k: string) {
  const next = new Set(batchSelectedKeys.value)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  batchSelectedKeys.value = next
}
function toggleBatchAll() {
  batchSelectedKeys.value = batchSelectedKeys.value.size === props.libs.length
    ? new Set()
    : new Set(props.libs.map(keyOf))
}

const activeLib = computed(() => props.libs.find((l) => keyOf(l) === props.activeKey) ?? null)
const batchSelectedLibs = computed(() => props.libs.filter((l) => batchSelectedKeys.value.has(keyOf(l))))
const targetLibs = computed(() => (props.batchMode ? batchSelectedLibs.value : activeLib.value ? [activeLib.value] : []))

// ===== SVG 布局常量 =====
const VIEW_W = 1020
const ROOT_X = 18
const ROOT_W = 104
const ROOT_H = 54
const LIB_X = 182
const LIB_W = 148
const LIB_H = 46
const LIB_GAP = 12
const ORIG_X = 378
const ORIG_W = 132
const ORIG_H = 56
const C4_X = 588
const C4_W = 168
const C4_H = 54
const C5_X = 824
const C5_W = 178
const C5_H = 50

const listH = computed(() => Math.max(1, props.libs.length) * (LIB_H + LIB_GAP) - LIB_GAP)
const viewH = computed(() => Math.max(410, listH.value + 72))
const treeY = computed(() => Math.round(viewH.value / 2))
const rootY = computed(() => treeY.value)

const libLayout = computed(() => {
  const startY = Math.round((viewH.value - listH.value) / 2)
  return props.libs.map((lib, i) => ({
    key: keyOf(lib),
    lib,
    cy: startY + i * (LIB_H + LIB_GAP) + LIB_H / 2,
  }))
})
const activeLibLayout = computed(() => libLayout.value.find((x) => x.key === props.activeKey) ?? null)

const posThumb = computed(() => ({ y: treeY.value - 134 }))
const posMini = computed(() => ({ y: treeY.value - 168 }))
const posHash = computed(() => ({ y: treeY.value - 102 }))
const posHeic = computed(() => ({ y: treeY.value - 54 }))
const posPreview = computed(() => ({ y: treeY.value + 24 }))
const posGps = computed(() => ({ y: treeY.value + 104 }))
const posGeo = computed(() => ({ y: treeY.value + 106 }))

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const cx = (x1 + x2) / 2
  return `M${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`
}
const midX = (x1: number, x2: number) => (x1 + x2) / 2
const midY = (y1: number, y2: number) => (y1 + y2) / 2
const crossPath = (x: number, y: number, r: number) => `M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`
const plusPath = (x: number, y: number, r: number) => `M${x - r} ${y}h${r * 2}M${x} ${y - r}v${r * 2}`
const ringDash = (ratio: number, r = 9.5) => {
  const c = 2 * Math.PI * r
  const filled = Math.max(0, Math.min(1, ratio)) * c
  return `${filled.toFixed(1)} ${c.toFixed(1)}`
}
const trunc = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + '…' : s)

// ===== 任务状态判断 =====
const hasTask = (kind: TaskInfo['kind'], roots: Set<string | null>) =>
  props.activeTasks.some((t) => t.kind === kind && t.status === 'running' && roots.has(t.target))
const isLibScanning = (l: LibraryInfo) =>
  props.activeTasks.some((t) => t.kind === 'scan' && t.status === 'running' && t.target === l.root)
const isLibRunning = (l: LibraryInfo) =>
  props.activeTasks.some((t) => t.status === 'running' && t.target === l.root)

// ===== 聚合统计（单图库或批量选中图库） =====
type EdgeState = 'on' | 'off' | 'mixed'
type PreviewAggMode = PreviewMode | 'mixed'

function featureState(targets: LibraryInfo[], key: FeatureKey): EdgeState {
  if (!targets.length) return 'on'
  const offs = targets.filter((l) => l.disabledFeatures?.[key]).length
  if (offs === 0) return 'on'
  if (offs === targets.length) return 'off'
  return 'mixed'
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
        // 用真实磁盘占用代替估算值
        pvBytes += st.screenPreviews.bytes - (s?.previewBytes ?? 0)
      }
    }
  }

  const ratio = (done: number, total: number) => (total > 0 ? Math.min(1, done / total) : 1)
  const tone = (state: EdgeState, r: number, running: boolean, total: number) => {
    if (state === 'off') return 'muted'
    if (running) return 'warn'
    if (total === 0) return 'muted'
    return r >= 1 ? 'ok' : 'warn'
  }

  const gpsRatio = photos > 0 ? gpsCount / photos : 0
  const gpsPctVal = photos && gpsCount ? Math.floor((gpsCount * 1000) / photos) / 10 : 0
  const gpsPct = gpsPctVal === 0 && gpsCount > 0 ? '<0.1' : String(gpsPctVal)

  const miniState = featureState(ts, 'mini-thumb')
  const hashState = featureState(ts, 'thumbhash')
  const heicState = featureState(ts, 'heic')
  const geoState = featureState(ts, 'geocode')

  let pvMode: PreviewAggMode = 'eager'
  if (ts.length > 0) {
    const modes = new Set(ts.map((l) => l.previewMode))
    pvMode = modes.size === 1 ? [...modes][0] : 'mixed'
  }

  const rThumb = hasTask('thumb', rootSet)
  const rMini = hasTask('mini-thumb', rootSet)
  const rHash = hasTask('thumbhash', rootSet)
  const rHeic = hasTask('heic', rootSet)
  const rPv = hasTask('preview', rootSet)
  const rGeo = hasTask('geocode', rootSet)

  return {
    photos,
    origBytes,
    gpsRatio,
    gpsPct,
    thumb: {
      ratio: ratio(thumbDone, photos),
      running: rThumb,
      ringTone: tone('on', ratio(thumbDone, photos), rThumb, photos),
      desc: `${formatBytes(thumbBytes)} · ${thumbDone >= photos && photos > 0 ? '已完成' : `${thumbDone}/${photos}`}`,
    },
    mini: {
      state: miniState,
      ratio: ratio(miniDone, photos),
      running: rMini,
      ringTone: tone(miniState, ratio(miniDone, photos), rMini, photos),
      desc: miniState === 'off'
        ? `已停用 · ${miniBytes > 0 ? formatBytes(miniBytes) : '—'}`
        : `${formatBytes(miniBytes)} · ${miniDone >= photos && photos > 0 ? '已完成' : `差 ${Math.max(0, photos - miniDone)}`}`,
    },
    hash: {
      state: hashState,
      ratio: ratio(hashDone, photos),
      running: rHash,
      ringTone: tone(hashState, ratio(hashDone, photos), rHash, photos),
      desc: hashState === 'off'
        ? `已停用 · ${hashBytes > 0 ? formatBytes(hashBytes) : '—'}`
        : `${formatBytes(hashBytes)} · ${hashDone >= photos && photos > 0 ? '已完成' : `差 ${Math.max(0, photos - hashDone)}`}`,
    },
    heic: {
      state: heicState,
      ratio: ratio(heicDone, heicEligible),
      running: rHeic,
      ringTone: tone(heicState, ratio(heicDone, heicEligible), rHeic, heicEligible),
      desc: heicState === 'off'
        ? `已停用 · ${heicBytes > 0 ? formatBytes(heicBytes) : '—'}`
        : heicEligible === 0
          ? '无 HEIC 照片'
          : `${formatBytes(heicBytes)} · ${heicDone >= heicEligible ? '已完成' : `${heicDone}/${heicEligible}`}`,
    },
    preview: {
      mode: pvMode,
      ratio: ratio(pvDone, pvEligible),
      running: rPv,
      ringTone: tone(pvMode === 'off' ? 'off' : 'on', ratio(pvDone, pvEligible), rPv, pvEligible),
      desc: pvMode === 'off'
        ? `已停用 · ${pvBytes > 0 ? formatBytes(pvBytes) : '—'}`
        : pvEligible === 0
          ? '无高像素图片'
          : `${formatBytes(Math.max(0, pvBytes))} · ${pvMode === 'on-demand' ? '查看时' : pvMode === 'mixed' ? '混合' : `${pvDone}/${pvEligible}`}`,
    },
    geo: {
      state: geoState,
      ratio: ratio(namedGroups, placeGroups),
      running: rGeo,
      ringTone: tone(geoState, ratio(namedGroups, placeGroups), rGeo, placeGroups),
      desc: geoState === 'off'
        ? `已停用自动 · ${namedGroups}/${placeGroups}`
        : placeGroups === 0
          ? '无 GPS 地点'
          : `已有 ${namedGroups}/${placeGroups}`,
    },
  }
})

const previewEdgeTip = computed(() => {
  const m = agg.value.preview.mode
  if (m === 'eager') return '实线：预先生成（点击切换）'
  if (m === 'on-demand') return '虚线：查看时生成（点击切换）'
  if (m === 'off') return '已断开：不生成预览（点击切换）'
  return '各图库设置混合（点击统一设置）'
})

function edgeTip(key: FeatureKey, state: EdgeState) {
  const names: Record<FeatureKey, string> = {
    'mini-thumb': '迷你缩略图',
    thumbhash: '占位图',
    heic: 'HEIC 转换',
    geocode: '自动查地名',
  }
  if (state === 'off') return `点击重新连接「${names[key]}」`
  if (state === 'mixed') return `当前选中图库状态混合，点击统一断开或重连`
  return `点击断开「${names[key]}」`
}

function onToggleFeature(feature: FeatureKey, state: EdgeState) {
  const targets = targetLibs.value
  if (!targets.length) return
  if (state === 'off') emit('reconnect-feature', feature, targets)
  else emit('disconnect-feature', feature, targets)
}

// ===== 高像素预览三态选择气泡 =====
const pvPopOpen = ref(false)
const pvPopRef = ref<HTMLElement>()
const pvPopStyle = ref<Record<string, string>>({})

function openPreviewPop(e: Event) {
  if (!targetLibs.value.length) return
  const el = e.currentTarget as Element
  const rect = el.getBoundingClientRect()
  const left = Math.min(window.innerWidth - 220, Math.max(12, rect.left + rect.width / 2 - 104))
  const top = Math.min(window.innerHeight - 150, Math.max(12, rect.bottom + 8))
  pvPopStyle.value = { left: `${left}px`, top: `${top}px` }
  pvPopOpen.value = !pvPopOpen.value
}

function pickPreviewMode(mode: PreviewMode) {
  pvPopOpen.value = false
  if (!targetLibs.value.length) return
  emit('set-preview-mode', mode, targetLibs.value)
}

function onDocPointer(e: PointerEvent) {
  if (!pvPopOpen.value) return
  if (pvPopRef.value?.contains(e.target as Node)) return
  pvPopOpen.value = false
}
function onDocKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && pvPopOpen.value) {
    e.stopImmediatePropagation()
    e.preventDefault()
    pvPopOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('pointerdown', onDocPointer)
  document.addEventListener('keydown', onDocKey, true)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocPointer)
  document.removeEventListener('keydown', onDocKey, true)
})
</script>

<style scoped>
.lgv {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  padding: 16px 24px 18px;
  box-sizing: border-box;
  gap: 12px;
}

.lgv-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
}

.lgv-head-info {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.lgv-head-title {
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
}

.lgv-head-hint {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lgv-batch-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.lgv-chip-act {
  height: 26px;
  padding: 0 10px;
  border: 1px dashed var(--ui-border-accented);
  border-radius: 999px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.lgv-chip-act:hover {
  color: var(--ui-text-highlighted);
  border-color: var(--ui-text-muted);
}

.lgv-chip {
  height: 26px;
  padding: 0 11px;
  border: 1px solid var(--ui-border-accented);
  border-radius: 999px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.lgv-chip:hover {
  color: var(--ui-text-highlighted);
}

.lgv-chip.on {
  border-color: var(--ui-text-highlighted);
  background: var(--ui-text-highlighted);
  color: var(--ui-bg);
}

.lgv-chip-act:focus-visible,
.lgv-chip:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lgv-canvas-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-bg-accented) 48%, var(--ui-bg));
  padding: 12px;
  box-sizing: border-box;
}

html.dark .lgv-canvas-wrap {
  background: #17171a;
}

.lgv-svg {
  width: 100%;
  min-width: 720px;
  height: auto;
  max-height: 100%;
  display: block;
  overflow: visible;
}

/* 连线 */
.lgv-edge {
  fill: none;
  stroke: var(--ui-border-accented);
  stroke-width: 1.6;
  transition: stroke 0.15s ease, opacity 0.15s ease;
}

.lgv-edge.active {
  stroke: color-mix(in srgb, var(--ui-text-muted) 80%, transparent);
}

.lgv-edge.muted {
  opacity: 0.35;
}

.lgv-edge.dashed {
  stroke: color-mix(in srgb, var(--ui-text-muted) 85%, transparent);
  stroke-dasharray: 5 4;
}

.lgv-edge.mixed {
  stroke: color-mix(in srgb, var(--ui-text-muted) 75%, transparent);
  stroke-dasharray: 4 3;
}

.lgv-edge.off {
  stroke: color-mix(in srgb, var(--ui-text-muted) 42%, transparent);
  stroke-dasharray: 2 5;
  opacity: 0.55;
}

.lgv-edge.run {
  stroke: var(--sd-warn);
  stroke-width: 2;
  stroke-dasharray: 6 5;
  animation: lgv-dash 0.85s linear infinite;
}

@keyframes lgv-dash {
  to {
    stroke-dashoffset: -11;
  }
}

/* 连线操作点（仅这里有悬停效果） */
.lgv-edge-ctl {
  cursor: pointer;
}

.lgv-edge-ctl:focus-visible {
  outline: none;
}

.lgv-edge-ctl:focus-visible .lgv-badge {
  stroke: var(--ui-text-highlighted);
  stroke-width: 2.2;
}

.lgv-badge {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.4;
  transition: stroke 0.15s ease, fill 0.15s ease, transform 0.15s ease;
}

.lgv-badge.off {
  stroke: var(--sd-ok);
  stroke-dasharray: none;
}

.lgv-badge.dash {
  stroke-dasharray: 3 2;
}

.lgv-badge.danger {
  stroke: color-mix(in srgb, #e5484d 65%, var(--ui-border-accented));
}

.lgv-edge-ctl:hover .lgv-badge {
  fill: var(--ui-bg-accented);
  stroke: var(--ui-text-highlighted);
}

.lgv-edge-ctl:hover .lgv-badge.danger {
  stroke: #e5484d;
  fill: rgba(229, 72, 77, 0.16);
}

.lgv-edge-ctl:hover .lgv-badge.off {
  stroke: var(--sd-ok);
  fill: color-mix(in srgb, var(--sd-ok) 18%, var(--ui-bg));
}

.lgv-badge-ico {
  fill: none;
  stroke: var(--ui-text-muted);
  stroke-width: 1.6;
  stroke-linecap: round;
}

.lgv-badge-ico.off {
  stroke: var(--sd-ok);
}

.lgv-badge-ico.danger {
  stroke: #e5484d;
}

.lgv-pv-dot {
  fill: var(--ui-text-highlighted);
}

.lgv-pv-q {
  fill: var(--ui-text-muted);
  font-size: 11px;
}

/* 锁定标记 */
.lgv-lock-bg {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.2;
}

.lgv-lock-ico {
  fill: none;
  stroke: var(--ui-text-muted);
  stroke-width: 1.3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* 不可点节点：无悬停高亮、无手型指针 */
.lgv-node rect {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.2;
}

html.dark .lgv-node rect {
  fill: #232326;
  stroke: #34343a;
}

.lgv-node.off rect {
  stroke-dasharray: 4 3;
  opacity: 0.65;
}

.lgv-node.off text {
  opacity: 0.65;
}

/* 可点节点（根节点 & 图库节点）：有清晰 hover 与 focus-visible */
.lgv-node-btn {
  cursor: pointer;
}

.lgv-node-btn rect {
  fill: var(--ui-bg);
  stroke: var(--ui-border-accented);
  stroke-width: 1.3;
  transition: stroke 0.15s ease, fill 0.15s ease;
}

html.dark .lgv-node-btn rect {
  fill: #232326;
  stroke: #3a3a41;
}

.lgv-node-btn:hover rect {
  stroke: var(--ui-text-highlighted);
  fill: var(--ui-bg-accented);
}

.lgv-node-btn.selected rect {
  stroke: var(--ui-text-highlighted);
  stroke-width: 1.8;
  fill: var(--ui-bg-accented);
}

.lgv-node-btn.dimmed {
  opacity: 0.45;
}

.lgv-node-btn:focus-visible {
  outline: none;
}

.lgv-node-btn:focus-visible rect {
  stroke: var(--ui-text-highlighted);
  stroke-width: 2.2;
}

/* 根节点上的「+」按钮 */
.lgv-add-btn {
  cursor: pointer;
}

.lgv-add-btn circle {
  fill: var(--ui-bg);
  stroke: var(--ui-text-muted);
  stroke-width: 1.4;
  transition: fill 0.15s ease, stroke 0.15s ease;
}

.lgv-add-btn path {
  fill: none;
  stroke: var(--ui-text-highlighted);
  stroke-width: 1.8;
  stroke-linecap: round;
}

.lgv-add-btn:hover circle {
  fill: var(--ui-text-highlighted);
  stroke: var(--ui-text-highlighted);
}

.lgv-add-btn:hover path {
  stroke: var(--ui-bg);
}

/* 文字与进度环 */
.lgv-title {
  fill: var(--ui-text-highlighted);
  font-family: var(--sd-font);
  font-size: 13px;
}

.lgv-sub {
  fill: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: 11px;
}

.lgv-warn-t {
  fill: var(--sd-warn);
}

.lgv-ring-bg {
  fill: none;
  stroke: var(--ui-border-accented);
  stroke-width: 3;
}

.lgv-ring-fg {
  fill: none;
  stroke: var(--ui-text-muted);
  stroke-width: 3;
  stroke-linecap: round;
}

.lgv-ring-fg.ok {
  stroke: var(--sd-ok);
}

.lgv-ring-fg.warn {
  stroke: var(--sd-warn);
}

.lgv-ring-fg.water {
  stroke: #4f8ef7;
}

.lgv-ring-fg.muted {
  stroke: color-mix(in srgb, var(--ui-text-muted) 40%, transparent);
}

/* 底部图例 */
.lgv-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  flex-shrink: 0;
}

.lgv-legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lgv-legend .sw {
  display: inline-block;
  width: 18px;
  height: 0;
  border-top: 2px solid var(--ui-text-muted);
}

.lgv-legend .sw.dashed {
  border-top-style: dashed;
}

.lgv-legend .sw.off {
  border-top-style: dotted;
  opacity: 0.55;
}

.lgv-legend .sw.run {
  border-top-color: var(--sd-warn);
  border-top-style: dashed;
}

.lgv-legend .sw.lock {
  width: 9px;
  height: 9px;
  border: 1.5px solid var(--ui-text-muted);
  border-radius: 2px;
}

html[data-motion='low'] .lgv-edge.run {
  animation: none;
}

html[data-motion='low'] .lgv-edge,
html[data-motion='low'] .lgv-badge,
html[data-motion='low'] .lgv-node-btn rect,
html[data-motion='low'] .lgv-add-btn circle,
html[data-motion='low'] .lgv-chip {
  transition: none;
}
</style>

<style>
.lgv-pop {
  position: fixed;
  z-index: 1250;
  min-width: 208px;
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

.lgv-line-swatch.dashed {
  border-top-style: dashed;
}

.lgv-line-swatch.off {
  border-top-style: dotted;
}
</style>

<template>
  <Teleport to="body">
    <Transition name="lib-fade">
      <div v-if="show" class="settings-dialog lib-overlay" @click.self="close">
        <div ref="containerRef" class="lib-container" role="dialog" aria-modal="true" aria-label="图库" tabindex="-1">
          <header class="lib-top">
            <h2 class="lib-top-title">图库</h2>
            <div class="lib-top-right">
              <!-- 视图切换：列表视图（A+B）/ 关系图视图，记住选择 -->
              <div class="lib-seg" :class="{ graph: maintView === 'graph' }" role="radiogroup" aria-label="图库视图"
                @keydown="onSegKey">
                <span class="lib-seg-thumb" aria-hidden="true"></span>
                <button type="button" role="radio" class="lib-seg-btn" :class="{ on: maintView === 'list' }"
                  :aria-checked="maintView === 'list'" :tabindex="maintView === 'list' ? 0 : -1" aria-label="列表视图"
                  v-tooltip.bottom="'列表视图'" @click="onPickView('list')">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
                  </svg>
                </button>
                <button type="button" role="radio" class="lib-seg-btn" :class="{ on: maintView === 'graph' }"
                  :aria-checked="maintView === 'graph'" :tabindex="maintView === 'graph' ? 0 : -1" aria-label="关系图视图"
                  v-tooltip.bottom="'关系图视图'" @click="onPickView('graph')">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 3v12" />
                    <circle cx="18" cy="6" r="3" />
                    <circle cx="6" cy="18" r="3" />
                    <path d="M18 9a9 9 0 0 1-9 9" />
                  </svg>
                </button>
              </div>
              <button type="button" class="lib-close" aria-label="关闭图库" @click="close">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                  stroke-linecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          </header>

          <div class="lib-layout">
            <aside class="lib-side">
              <div class="lib-side-head" :class="{ selecting: selecting || editingLibs }">
                <template v-if="editingLibs">
                  <button type="button" class="lib-check-all" role="checkbox"
                    :aria-checked="allRemovePicked ? 'true' : someRemovePicked ? 'mixed' : 'false'" @click="toggleAllRemove">
                    <span class="lib-box" :class="{ on: allRemovePicked || someRemovePicked }" aria-hidden="true">
                      <svg v-if="allRemovePicked" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
                        stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
                      <svg v-else-if="someRemovePicked" viewBox="0 0 16 16" width="12" height="12" fill="none"
                        stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h8" /></svg>
                    </span>
                    全选
                  </button>
                  <div class="lib-batch-btns">
                    <button type="button" class="act-btn quiet" @click="exitEditLibs">取消</button>
                  </div>
                </template>
                <template v-else-if="selecting">
                  <button type="button" class="lib-check-all" role="checkbox"
                    :aria-checked="allPicked ? 'true' : somePicked ? 'mixed' : 'false'" @click="toggleAll">
                    <span class="lib-box" :class="{ on: allPicked || somePicked }" aria-hidden="true">
                      <svg v-if="allPicked" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
                        stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5" /></svg>
                      <svg v-else-if="somePicked" viewBox="0 0 16 16" width="12" height="12" fill="none"
                        stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8h8" /></svg>
                    </span>
                    全选
                  </button>
                  <div class="lib-batch-btns">
                    <button type="button" class="act-btn quiet" @click="exitSelect">取消</button>
                    <button type="button" class="act-btn primary" :disabled="!picked.size"
                      @click="startBatchScan">扫描 {{ picked.size }} 个</button>
                  </div>
                </template>
                <template v-else>
                  <span class="tip-host" v-tooltip="removeTitle">
                    <button type="button" class="act-btn quiet" :disabled="!libs.length || blockingTask"
                      @click="enterEditLibs">编辑</button>
                  </span>
                  <button type="button" class="act-btn quiet" :disabled="!canUpdateAll"
                    @click="enterSelect">批量重新扫描</button>
                </template>
              </div>

              <nav class="lib-list" aria-label="图库列表">
                <button v-for="l in displayLibs" :key="keyOf(l)" type="button" class="lib-item"
                  :class="{
                    active: !adding && !batchOpen && !editingLibs && sameRoot(l.root, selKey),
                    'is-off': selecting && !updatable(l),
                    'is-picked': editingLibs && removePicked.has(keyOf(l)),
                  }"
                  :aria-current="!adding && !selecting && !editingLibs && !batchOpen && sameRoot(l.root, selKey) ? 'true' : undefined"
                  :role="selecting || editingLibs ? 'checkbox' : undefined"
                  :aria-checked="editingLibs ? (removePicked.has(keyOf(l)) ? 'true' : 'false') : selecting ? (picked.has(keyOf(l)) ? 'true' : 'false') : undefined"
                  :aria-disabled="selecting && !updatable(l) ? 'true' : undefined"
                  v-tooltip="selecting ? updateTitle(l) : ''" @click="onItemClick(l)">
                  <span v-if="editingLibs" class="lib-box" :class="{ on: removePicked.has(keyOf(l)) }" aria-hidden="true">
                    <svg v-if="removePicked.has(keyOf(l))" viewBox="0 0 16 16" width="12" height="12" fill="none"
                      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path
                        d="M3.5 8.5l3 3 6-6.5" /></svg>
                  </span>
                  <span v-else-if="selecting" class="lib-box" :class="{ on: picked.has(keyOf(l)) }" aria-hidden="true">
                    <svg v-if="picked.has(keyOf(l))" viewBox="0 0 16 16" width="12" height="12" fill="none"
                      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path
                        d="M3.5 8.5l3 3 6-6.5" /></svg>
                  </span>
                  <span class="lib-thumb">
                    <img v-if="l.covers[0]" :src="l.covers[0].thumbnailUrl" alt="" loading="lazy" />
                  </span>
                  <span class="lib-item-text">
                    <span class="lib-item-name">
                      <span class="lib-item-name-text">{{ nameOf(l) }}</span>
                      <span v-if="hasUnreadResult(l)" class="lib-item-dot" aria-label="有新的任务结果"></span>
                    </span>
                    <span class="lib-item-sub">
                      <template v-if="itemStatus(l)">{{ itemStatus(l) }}</template>
                      <template v-else>
                        {{ l.photoCount }} 张 · {{ formatSize(l.totalSize) }}
                        <span v-if="l.root !== null && !l.online" class="lib-warn"> 离线</span>
                      </template>
                    </span>
                  </span>
                </button>
                <button v-if="adding" type="button" class="lib-item active" aria-current="true">
                  <span class="lib-thumb lib-thumb-ph" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                      stroke-linecap="round">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </span>
                  <span class="lib-item-text">
                    <span class="lib-item-name">新图库</span>
                    <span class="lib-item-sub">{{ addSubText }}</span>
                  </span>
                </button>
                <button v-else-if="displayLibs.length && !selecting && !editingLibs" type="button" class="lib-add"
                  aria-label="添加图库" @click="openAdd">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                    stroke-linecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
              </nav>

              <!-- 底部：编辑态显示「移除所选」，正常态显示「全部图库」汇总入口 -->
              <div v-if="libs.length && editingLibs" class="lib-side-foot">
                <button type="button" class="act-btn danger lib-side-remove-btn"
                  :disabled="removePicked.size === 0 || blockingTask" @click="askBatchRemove">
                  移除所选（{{ removePicked.size }} 个）
                </button>
              </div>
              <div v-else-if="libs.length" class="lib-side-foot">
                <button type="button" class="lib-side-sum" :class="{ active: batchOpen }"
                  :disabled="selecting" :aria-pressed="batchOpen" :aria-label="sideLabel"
                  @click="toggleBatchView">
                  <span class="lib-side-line">{{ libs.length }} 个图库 · {{ allPhotos }} 张</span>
                  <span class="lib-side-line lib-side-line2">
                    <span>{{ formatSize(allOriginals) }} ·
                      <template v-if="allCacheReady">缓存 {{ formatBytes(allCacheBytes) }}</template>
                      <template v-else>{{ waitText }}</template>
                    </span>
                    <svg class="lib-side-go" viewBox="0 0 24 24" width="12" height="12" fill="none"
                      stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"
                      aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                  </span>
                </button>
              </div>
            </aside>

            <section class="lib-main">
              <!-- 添加图库：内嵌两步向导 -->
              <LibraryAddView
                v-if="adding"
                ref="addViewRef"
                @cancel="cancelAdd"
                @started="onAddScanStarted"
                @update:step="addStep = $event"
                @update:folder="addFolder = $event"
              />

              <!-- 重新指定图库位置：内嵌两步页，和添加图库同一套样式 -->
              <LibraryRelocateView
                v-else-if="relocating && relocateLib"
                ref="relocateViewRef"
                :library="relocateLib"
                @cancel="cancelRelocate"
                @done="onRelocated"
              />

              <!-- 全部图库视图：按视图切换 批量表 / 全局派生关系图 -->
              <div v-else-if="batchOpen && libs.length" class="lib-batch-wrap">
                <div v-if="batchBanners.length" class="lib-batch-banners" :class="{ 'is-graph': maintView === 'graph' }">
                  <TransitionGroup name="lib-banner-fade">
                    <p v-for="b in batchBanners" :key="b.id" class="lib-banner" :class="{ warn: b.warn }" role="status">
                      <span>{{ b.displayText }}</span>
                      <button type="button" class="lib-banner-x" aria-label="关闭提示" @click="dismissTaskResult(b.key)">
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                          stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                      </button>
                    </p>
                  </TransitionGroup>
                </div>
                <LibraryGraphView v-if="maintView === 'graph'"
                  class="lib-batch-body"
                  mode="all"
                  :libs="libs"
                  :single-lib="null"
                  :rows-by-key="{}"
                  :summaries="maintSummaries"
                  :storage-by-key="storageByKey"
                  :active-tasks="activeTasks"
                  :cache-ready="allCacheReady"
                  :wait-text="waitText"
                  :batch-busy="batchBusy"
                  :other-cache-bytes="otherCacheBytes"
                  :other-cache-files="otherCacheFiles"
                  :has-active-task="hasAnyActiveTask"
                  @close="batchOpen = false"
                  @select-lib="onBatchSelect"
                  @disconnect-feature="askGraphDisconnect"
                  @reconnect-feature="askGraphReconnect"
                  @set-preview-mode="onGraphSetPreviewMode"
                  @batch-kind-fill="askBatchKindFill"
                  @batch-kind-rebuild="askBatchKindRebuild"
                  @batch-kind-delete="askBatchKindDelete"
                  @clean-other-cache="askCleanOtherCache"
                  @limit-saved="onPreviewLimitSaved" />
                <LibraryBatchTable v-else
                  class="lib-batch-body"
                  :libs="libs"
                  :summaries="maintSummaries"
                  :cache-bytes-by-key="cacheBytesByKey"
                  :cache-ready="allCacheReady"
                  :total-cache-bytes="allCacheBytes"
                  :other-cache-bytes="otherCacheBytes"
                  :other-cache-files="otherCacheFiles"
                  :has-active-task="hasAnyActiveTask"
                  :busy="batchBusy"
                  @close="batchOpen = false"
                  @select="onBatchSelect"
                  @set-mode="setPreviewModes"
                  @batch-fill="onBatchFill"
                  @batch-rebuild="askBatchRebuild"
                  @batch-delete-previews="askBatchDeletePreviews"
                  @clean-other-cache="askCleanOtherCache" />
              </div>

              <!-- 单图库详情视图 -->
              <div v-else ref="detailScrollRef" class="lib-scroll">
                <p v-if="loading" class="lib-hint">加载中…</p>
                <div v-else-if="error" class="lib-state">
                  <p class="lib-hint">{{ error }}</p>
                  <button type="button" class="act-btn" @click="load">重试</button>
                </div>
                <div v-else-if="!displayLibs.length" class="lib-state">
                  <p v-if="removedMsg" class="lib-banner" role="status"><span>{{ removedMsg }}</span>
                    <button type="button" class="lib-banner-x" aria-label="关闭提示" @click="dismissRemoved">
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                        stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button></p>
                  <p class="lib-state-title">还没有图库</p>
                  <button type="button" class="act-btn" @click="openAdd">添加图库</button>
                </div>

                <template v-else-if="cur">
                  <p v-if="removedMsg" class="lib-banner" role="status"><span>{{ removedMsg }}</span>
                    <button type="button" class="lib-banner-x" aria-label="关闭提示" @click="dismissRemoved">
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                        stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button></p>
                  <Transition name="lib-banner-fade">
                    <p v-if="curTaskBanner" :key="curTaskBanner.id" class="lib-banner" :class="{ warn: curTaskBanner.warn }" role="status">
                      <span>{{ curTaskBanner.text }}</span>
                      <button type="button" class="lib-banner-x" aria-label="关闭提示" @click="dismissTaskResult(curTaskBanner.key)">
                        <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                          stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                      </button>
                    </p>
                  </Transition>

                  <div class="lib-head">
                    <div class="lib-collage" aria-hidden="true">
                      <div v-for="i in 4" :key="i" class="lib-cell">
                        <img v-if="cur.covers[i - 1]" :src="cur.covers[i - 1].thumbnailUrl" alt="" />
                      </div>
                    </div>
                    <div class="lib-info">
                      <h3 class="lib-name">{{ nameOf(cur) }}</h3>
                      <p v-if="cur.root !== null" class="lib-path">{{ cur.root }}</p>
                      <p v-else class="lib-path">来源文件夹未记录<HelpTip
                          :text="['这些是较早扫描的照片，当时还没有记录来源文件夹', '重新扫描它们所在的文件夹后，会自动归入对应图库']" /></p>
                      <p class="lib-span">{{ spanText(cur) }}</p>
                      <!-- 离线：路径下面给出提示和「重新指定位置」；「未归属」没有入口 -->
                      <div v-if="cur.root !== null && !cur.online" class="lib-offline" role="status">
                        <p class="lib-offline-text">找不到这个文件夹。如果是移动硬盘没插，插上就好；如果文件夹搬了家，可以重新指定位置，照片、相册和封面都会保留。</p>
                        <span class="tip-host" v-tooltip="relocateTitle">
                          <button type="button" class="act-btn" :disabled="relocateDisabled"
                            @click="openRelocate(cur)">重新指定位置</button>
                        </span>
                      </div>
                      <div class="lib-btns">
                        <span class="tip-host" v-tooltip="openTitle(cur)">
                          <button type="button" class="act-btn lib-update" :disabled="openDisabled(cur)"
                            @click="openFolder(cur)">打开文件夹</button>
                        </span>
                        <span v-if="cur.root !== null && cur.online" class="tip-host lib-relocate-host" v-tooltip="relocateTitle">
                          <button type="button" class="lib-link" :disabled="relocateDisabled" aria-label="更改图库位置"
                            @click="openRelocate(cur)">更改位置…</button>
                        </span>
                      </div>
                      <p v-if="openError" class="lib-err">{{ openError }}</p>
                    </div>
                  </div>

                  <div class="lib-stats">
                    <div class="lib-stat">
                      <span class="lib-stat-label">照片</span>
                      <span class="lib-stat-num">{{ isPendingLib(cur) ? '—' : cur.photoCount }}</span>
                    </div>
                    <div class="lib-stat">
                      <span class="lib-stat-label">空间</span>
                      <span class="lib-stat-num">{{ isPendingLib(cur) ? '—' : formatSize(cur.totalSize) }}</span>
                      <span v-if="!isPendingLib(cur)" class="lib-stat-sub">{{ curCacheReady ? (curCacheTotalBytes > 0 ? `缓存 ${formatBytes(curCacheTotalBytes)}` : '无缓存') : waitText }}</span>
                    </div>
                    <div class="lib-stat">
                      <WaterStat tone="water" :ratio="cur.photoCount ? cur.gpsCount / cur.photoCount : 0"
                        :replay-key="selKey" />
                      <span class="lib-stat-label">带 GPS</span>
                      <span class="lib-stat-num">{{ isPendingLib(cur) ? '—' : `${gpsPercent(cur)}%` }}</span>
                    </div>
                    <div class="lib-stat">
                      <WaterStat tone="amber" :ratio="cur.photoCount ? cur.editedCount / cur.photoCount : 0"
                        :replay-key="selKey" />
                      <span class="lib-stat-label">成片</span>
                      <span class="lib-stat-num">{{ isPendingLib(cur) ? '—' : cur.editedCount }}</span>
                    </div>
                  </div>

                  <!-- 空间与维护：按视图切换 A+B 列表视图 / C 派生关系图 -->
                  <LibraryGraphView v-if="maintView === 'graph'"
                    mode="single"
                    :libs="libs"
                    :single-lib="cur"
                    :rows-by-key="maintRowsByKey"
                    :summaries="maintSummaries"
                    :storage-by-key="storageByKey"
                    :active-tasks="activeTasks"
                    :cache-ready="curCacheReady"
                    :wait-text="waitText"
                    :open-disabled="openDisabled(cur)"
                    :open-tip="openTitle(cur)"
                    :batch-busy="batchBusy"
                    :reset-key="selKey"
                    @open-folder="openFolder"
                    @disconnect-feature="askGraphDisconnect"
                    @reconnect-feature="askGraphReconnect"
                    @set-preview-mode="onGraphSetPreviewMode"
                    @limit-saved="onPreviewLimitSaved" />
                  <LibraryMaintPanel v-else
                    :library="cur"
                    :cache-ready="curCacheReady"
                    :total-cache-bytes="curCacheTotalBytes"
                    :wait-text="waitText"
                    :groups="maintGroups"
                    :reset-key="selKey"
                    :selecting="selecting">
                    <template #scan-extra="{ row }">
                      <div v-if="!row.task" ref="rescanWrapRef" class="lib-rescan" :class="{ open: rescanOpen }" :inert="!rescanOpen">
                        <div class="lib-rescan-clip">
                          <div class="lib-rescan-in">
                            <ScanThreadSlider
                              v-model="rescanThreads"
                              :physical-cores="physicalCores"
                              :logical-cores="logicalCores"
                              :default-threads="defaultThreads"
                              :max-threads="maxThreads"
                              :disabled="rescanStarting"
                              :error-text="rescanError"
                            />
                            <div class="lib-rescan-btns">
                              <button type="button" class="act-btn quiet" :disabled="rescanStarting" @click="closeRescan">取消</button>
                              <button type="button" class="act-btn primary" :disabled="rescanStarting" @click="startInlineRescan(cur)">
                                {{ rescanStarting ? '启动中…' : '开始扫描' }}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </template>
                  </LibraryMaintPanel>

                  <div class="lib-group lib-group-last">
                    <div class="lib-row">
                      <div class="lib-row-text">
                        <span class="lib-row-title">移除图库</span>
                        <span class="lib-row-desc">只删除照片记录、缩略图和预览图，不会动原图文件。</span>
                      </div>
                      <div class="lib-row-btns">
                        <span class="tip-host" v-tooltip="removeTitle">
                          <button type="button" class="act-btn danger" :disabled="removeDisabled"
                            @click="askRemove">移除</button>
                        </span>
                      </div>
                    </div>
                  </div>
                </template>
              </div>
            </section>
          </div>

          <!-- 地名查询确认 -->
          <LibraryConfirm :show="confirmKind === 'geocode'" :title="geoTitle" confirm-text="开始查询"
            @confirm="startGeocode" @cancel="confirmKind = null">
            <template v-if="estimate">
              <div class="lc-main">
                <p class="lc-big"><span class="lc-num">{{ estimate.targetGroups }}</span> 个地点</p>
                <p class="lc-desc">{{ geoBody }}</p>
              </div>
              <div v-if="estimate.calls.length" class="lc-usage">
                <p class="lc-usage-title">预计用量</p>
                <div v-for="c in estimate.calls" :key="c.provider + c.sku" class="lc-usage-row">
                  <span>{{ providerName(c.provider) }} · {{ skuName(c.sku) }}</span>
                  <span class="lc-r">{{ c.calls.toLocaleString() }} 次</span>
                  <span v-if="c.calls > c.remaining" class="lc-r lc-warn">额度不足</span>
                  <span v-else class="lc-r lc-muted">剩余 {{ c.remaining.toLocaleString() }}</span>
                </div>
                <p v-if="estimate.calls.some((c) => c.calls > c.remaining)" class="lc-warn-note">额度不足的服务用完后会中途停止，已查询的结果会保留。</p>
              </div>
              <ul class="lc-notes">
                <li>手动填写的地名不受影响</li>
                <li v-if="estimate.sharedGroups > 0">其中 {{ estimate.sharedGroups }} 个地点与其他图库共用，会一起更新</li>
              </ul>
            </template>
          </LibraryConfirm>

          <!-- 单项缓存清理确认 -->
          <LibraryConfirm :show="confirmKind === 'delete-cache'" :title="delCacheCtx?.title ?? '清理缓存'"
            confirm-text="清理缓存" danger :busy="delCacheBusy" :error="delCacheError"
            @confirm="doDeleteCache" @cancel="confirmKind = null">
            <template v-if="delCacheCtx">
              <p>{{ delCacheCtx.body }}</p>
              <p v-if="delCacheCtx.note" class="lc-sub">{{ delCacheCtx.note }}</p>
            </template>
          </LibraryConfirm>

          <!-- 单项重新生成确认 -->
          <LibraryConfirm :show="confirmKind === 'rebuild-cache'" :title="rebuildCtx?.title ?? '重新生成'"
            confirm-text="开始重新生成" @confirm="doRebuildCache" @cancel="confirmKind = null">
            <template v-if="rebuildCtx">
              <p>{{ rebuildCtx.body }}</p>
              <p v-if="rebuildCtx.note" class="lc-sub">{{ rebuildCtx.note }}</p>
            </template>
          </LibraryConfirm>

          <!-- 批量重新生成确认（补齐是不覆盖已有文件的，直接执行不再确认） -->
          <LibraryConfirm :show="confirmKind === 'batch-op'"
            :title="`重新生成 ${batchOpLibs.length} 个图库的缓存`"
            confirm-text="开始重新生成"
            :busy="batchBusy" :error="batchOpError"
            @confirm="doBatchOp" @cancel="confirmKind = null">
            <p>将覆盖这些缓存的已有文件并重新生成，依次加入后台队列：</p>
            <div class="lc-checks">
              <div v-for="k in batchOpKindRows" :key="k.key" class="lc-check lc-row-static">
                <span>{{ k.label }}</span>
                <span class="lc-muted">{{ k.count.toLocaleString() }} 张</span>
              </div>
            </div>
            <p v-for="k in batchOpKindRows" :key="`n-${k.key}`" class="lc-sub">{{ k.label }}：{{ k.note }}</p>
            <p v-for="n in batchOpNotes" :key="n" class="lc-sub">{{ n }}。</p>
            <p class="lc-sub">不含地名查询，避免批量误耗 API 额度。</p>
          </LibraryConfirm>

          <!-- 批量清理高像素预览缓存确认 -->
          <LibraryConfirm :show="confirmKind === 'batch-del-preview'"
            :title="`清理 ${batchOpLibs.length} 个图库的高像素预览`"
            confirm-text="清理缓存" danger :busy="batchBusy" :error="batchOpError"
            @confirm="doBatchDeletePreviews" @cancel="confirmKind = null">
            <p>将清理所选图库已存的 {{ batchDelPreviewCount.toLocaleString() }} 张高像素预览，预计腾出 {{ formatBytes(batchDelPreviewBytes) }}。</p>
            <p class="lc-sub">原图文件不受影响；设为「按需」的图库打开照片时会重新生成（可在设置中调整「缓存上限」）。</p>
          </LibraryConfirm>

          <!-- 关系图：关闭项确认 -->
          <LibraryConfirm :show="confirmKind === 'graph-disconnect'"
            :title="graphDiscCtx?.title ?? '关闭这一项'"
            confirm-text="关闭" danger :busy="graphOpBusy" :error="graphOpError"
            @confirm="doGraphDisconnect" @cancel="confirmKind = null">
            <template v-if="graphDiscCtx">
              <p>{{ graphDiscCtx.body }}</p>
              <p v-if="graphDiscCtx.warn" class="lc-sub lc-warn">{{ graphDiscCtx.warn }}</p>
              <label class="lc-check lc-check-top">
                <input v-model="graphDiscAlsoDelete" type="checkbox" />
                <span>{{ graphDiscCtx.deleteLabel }}</span>
              </label>
              <p v-if="graphDiscCtx.note" class="lc-sub">{{ graphDiscCtx.note }}</p>
            </template>
          </LibraryConfirm>

          <!-- 关系图：重新开启后询问是否马上补齐 -->
          <LibraryConfirm :show="confirmKind === 'graph-reconnect'"
            :title="graphRecCtx?.title ?? '已重新开启'"
            :confirm-text="graphRecCtx?.confirmText ?? '马上补齐'"
            :busy="graphOpBusy" :error="graphOpError"
            @confirm="doGraphReconnectFill" @cancel="confirmKind = null">
            <template v-if="graphRecCtx">
              <p>{{ graphRecCtx.body }}</p>
              <p v-if="graphRecCtx.note" class="lc-sub">{{ graphRecCtx.note }}</p>
            </template>
          </LibraryConfirm>

          <!-- 残留缓存清理确认 -->
          <LibraryConfirm :show="confirmKind === 'clean-other-cache'"
            title="清理残留缓存？" confirm-text="清理" danger
            :busy="cleanOtherBusy" :error="cleanOtherError"
            @confirm="doCleanOtherCache" @cancel="confirmKind = null">
            <p>删除 {{ otherCacheFiles.toLocaleString() }} 个已经没有对应照片的缓存文件，腾出 {{ formatBytes(otherCacheBytes) }}。不会动任何照片和图库。</p>
          </LibraryConfirm>

          <!-- 移除图库确认（单个） -->
          <LibraryConfirm :show="confirmKind === 'remove'" title="移除图库" confirm-text="移除" danger :busy="removing"
            :error="removeError" @confirm="doRemove" @cancel="confirmKind = null">
            <template v-if="removeTarget">
              <p>将移除「{{ nameOf(removeTarget) }}」的 {{ removeTarget.photoCount }} 张照片记录，以及它们的缩略图和预览图。</p>
              <p class="lc-sub">原图文件不会被删除。之后重新添加这个文件夹可以恢复照片，但手动填写的地名和成片标记需要重做。</p>
            </template>
          </LibraryConfirm>

          <!-- 批量移除图库确认 -->
          <LibraryConfirm :show="confirmKind === 'batch-remove'"
            :title="`移除所选 ${batchRemoveLibs.length} 个图库`" confirm-text="确认移除" danger
            :busy="removing" :error="removeError" @confirm="doBatchRemove" @cancel="confirmKind = null">
            <p>将移除以下图库的照片记录与缓存，<strong>原图不会动</strong>：</p>
            <div class="lc-rm-list">
              <div v-for="l in batchRemoveLibs" :key="keyOf(l)" class="lc-rm-row">
                <span class="lc-rm-name">{{ nameOf(l) }}</span>
                <span class="lc-rm-meta">{{ l.photoCount.toLocaleString() }} 张</span>
                <span class="lc-rm-size">{{ allCacheReady ? formatBytes(cacheBytesByKey[keyOf(l)] ?? 0) : '统计中…' }}</span>
              </div>
            </div>
            <p class="lc-sub">之后重新添加这些文件夹可以恢复照片，但手动填写的地名和成片标记需要重做。</p>
          </LibraryConfirm>

          <!-- 全局关系图：单类批量补齐确认 -->
          <LibraryConfirm :show="confirmKind === 'batch-kind-fill'"
            :title="batchKindFillCtx?.title ?? '补齐缓存'" confirm-text="开始补齐"
            :busy="batchBusy" :error="batchOpError" @confirm="doBatchKindFill" @cancel="confirmKind = null">
            <template v-if="batchKindFillCtx">
              <p>{{ batchKindFillCtx.body }}</p>
              <p v-for="n in batchKindFillCtx.notes" :key="n" class="lc-sub">{{ n }}。</p>
            </template>
          </LibraryConfirm>

          <!-- 全局关系图：单类批量清理缓存确认 -->
          <LibraryConfirm :show="confirmKind === 'batch-kind-delete'"
            :title="batchKindDelCtx?.title ?? '清理缓存'" confirm-text="清理缓存" danger
            :busy="batchBusy" :error="batchOpError" @confirm="doBatchKindDelete" @cancel="confirmKind = null">
            <template v-if="batchKindDelCtx">
              <p>{{ batchKindDelCtx.body }}</p>
              <p class="lc-sub">{{ batchKindDelCtx.note }}</p>
            </template>
          </LibraryConfirm>

          <!-- 全局关系图：单类批量重新生成确认 -->
          <LibraryConfirm :show="confirmKind === 'batch-kind-rebuild'"
            :title="batchKindRebuildCtx?.title ?? '全部重新生成'" confirm-text="开始重新生成"
            :busy="batchBusy" :error="batchOpError" @confirm="doBatchKindRebuild" @cancel="confirmKind = null">
            <template v-if="batchKindRebuildCtx">
              <p>{{ batchKindRebuildCtx.body }}</p>
              <p v-if="batchKindRebuildCtx.note" class="lc-sub">{{ batchKindRebuildCtx.note }}</p>
              <p v-for="n in batchKindRebuildCtx.notes" :key="n" class="lc-sub">{{ n }}。</p>
            </template>
          </LibraryConfirm>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import LibraryAddView, { type AddStep } from './LibraryAddView.vue'
import LibraryRelocateView, { type RelocateCheck } from './LibraryRelocateView.vue'
import ScanThreadSlider from './ScanThreadSlider.vue'
import LibraryConfirm from './LibraryConfirm.vue'
import HelpTip from '../settings/HelpTip.vue'
import WaterStat from './WaterStat.vue'
import LibraryMaintPanel, { type MaintGroupSpec, type MaintRowSpec } from './LibraryMaintPanel.vue'
import LibraryBatchTable from './LibraryBatchTable.vue'
import LibraryGraphView from './LibraryGraphView.vue'
import type { RowMenuItem } from './RowMenu.vue'
import { useLibraryMaintView } from '../../composables/libraryMaintView'
import { authJson, useCacheMaint, type MaintMode } from '../../composables/cacheMaint'
import { useLibraryStorage, emptyParts, type StorageParts } from '../../composables/libraryStorage'
import { useScanThreads } from '../../composables/scanThreads'
import { adoptTask, onTaskFinished, setTaskResultHandler, useTasks, type TaskInfo } from '../../composables/tasks'
import { createTaskResultStore, type LibraryViewState, type TaskResultEntry } from './taskResultState'
import { lockPageScroll } from '../settings/useScrollLock'
import { smoothScrollTo } from './graphLayout'
import { libraryName } from '../../utils/libraryName'
import {
  formatBytes,
  formatLastScan,
  formatSize,
  keyOf,
  nameOf,
  type FeatureKey,
  type LibraryInfo,
  type LibraryMaintSummary,
  type PreviewMode,
  type SpaceKey,
} from './types'
import '../settings/settings.css'
import './library-buttons.css'
import { batchPlan, generatedCount, kindPlanOf, PREVIEW_MODE_COPY, skipNotes, skipReasonOf, type CacheKind } from './libraryCachePlan'

type ThumbStatus = { total: number; done: number; pending: number; missingSource: number; bytes: number }
type MiniThumbStatus = { total: number; done: number; pending: number; missing: number; bytes: number }
type ThumbhashStatus = { total: number; done: number; pending: number; missing: number; bytes: number }
type HeicStatus = { eligible: number; done: number; pending: number; missingSource: number; bytes: number }
type PreviewStatus = { eligible: number; done: number; pending: number; bytes: number }

type GeocodeMode = 'fill' | 'refresh'
type Estimate = {
  totalGroups: number
  pendingGroups: number
  targetGroups: number
  sharedGroups: number
  calls: { provider: string; sku: string; calls: number; remaining: number; limit: number }[]
}

const props = defineProps<{ show: boolean; initialRoot?: string }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

const libs = ref<LibraryInfo[]>([])
const maintSummaries = ref<Record<string, LibraryMaintSummary>>({})
const loading = ref(false)
const error = ref('')
const selKey = ref<string | null>(null)
const batchOpen = ref(false)

const adding = ref(false)
const addStep = ref<AddStep>('pick')
const addFolder = ref('')
const prevSelKey = ref<string | null>(null)
const addViewRef = ref<InstanceType<typeof LibraryAddView>>()

// 重新指定位置：内嵌两步页（打开期间侧栏仍选着这个图库）
const relocating = ref(false)
const relocateLib = ref<LibraryInfo | null>(null)
const relocateViewRef = ref<InstanceType<typeof LibraryRelocateView>>()

// 扫描线程设置（与设置页、添加图库确认页、关系图视图共用同一份）
const {
  threadCount,
  defaultThreads,
  physicalCores,
  logicalCores,
  maxThreads,
  loadScanThreads,
  saveScanThreads,
} = useScanThreads()

// 已有图库「重新扫描」内联面板
const detailScrollRef = ref<HTMLElement>()
const rescanWrapRef = ref<HTMLElement>()
const rescanOpen = ref(false)
const rescanThreads = ref(threadCount.value)
const rescanStarting = ref(false)
const rescanError = ref('')

// 路径比对（Windows 盘符与大小写差异不产生重复占位项）
function normRoot(r: string | null): string {
  const s = (r ?? '').replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[a-zA-Z]:(\/|$)/.test(s) ? s.toLowerCase() : s
}
const sameRoot = (a: string | null, b: string | null) => normRoot(a) === normRoot(b)

// 图库窗口内的后台任务结果（单图库原文、全部图库带图库名、未看过的在侧栏亮圆点）
const taskResultItems = ref<TaskResultEntry[]>([])
const taskResults = createTaskResultStore({
  normRoot,
  onChange: (items) => {
    taskResultItems.value = items
  },
})
const currentViewState = (): LibraryViewState => ({
  open: props.show,
  batchOpen: batchOpen.value && libs.value.length > 0,
  adding: adding.value,
  relocating: relocating.value,
  selKey: selKey.value,
})
function targetDisplayName(target: string): string {
  const hit = libs.value.find((l) => l.root !== null && sameRoot(l.root, target))
  return hit ? nameOf(hit) : libraryName(target)
}
const curTaskBanner = computed(() => {
  const l = cur.value
  if (!l || l.root === null) return null
  const k = normRoot(l.root)
  return taskResultItems.value.find((it) => it.key === k) ?? null
})
const batchBanners = computed(() =>
  [...taskResultItems.value]
    .sort((a, b) => b.id - a.id)
    .map((it) => ({
      ...it,
      displayText: `${targetDisplayName(it.target)} ${it.text}`,
    })),
)
function hasUnreadResult(l: LibraryInfo): boolean {
  if (l.root === null) return false
  const k = normRoot(l.root)
  return taskResultItems.value.some((it) => it.key === k && it.unread)
}
function dismissTaskResult(key: string) {
  taskResults.dismissByKey(key)
}

const addSubText = computed(() => {
  if (addStep.value === 'confirm' && addFolder.value) {
    return libraryName(addFolder.value.replace(/\\/g, '/'))
  }
  return '选择文件夹'
})

// 视图切换（list / graph，记住选择）
const { maintView, setView } = useLibraryMaintView()

function onPickView(v: 'list' | 'graph') {
  if (maintView.value === v) return
  setView(v)
  if (v === 'graph') void loadMaintSummary()
}

// 分段滑块的键盘操作：← → 切换并把焦点带到新选中的一侧
function onSegKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return
  e.preventDefault()
  const seg = e.currentTarget as HTMLElement | null
  const v = e.key === 'ArrowLeft' || e.key === 'Home' ? 'list' : 'graph'
  onPickView(v)
  void nextTick(() => seg?.querySelector<HTMLElement>('.lib-seg-btn.on')?.focus())
}

// 批量扫描的勾选模式（侧栏）
const selecting = ref(false)
const picked = ref<Set<string>>(new Set())

// 批量移除的编辑模式（侧栏）
const editingLibs = ref(false)
const removePicked = ref<Set<string>>(new Set())
const batchRemoveLibs = computed(() => libs.value.filter((l) => removePicked.value.has(keyOf(l))))
const allRemovePicked = computed(() => libs.value.length > 0 && removePicked.value.size === libs.value.length)
const someRemovePicked = computed(() => removePicked.value.size > 0 && !allRemovePicked.value)

// 打开文件夹
const openError = ref('')
let openErrTimer: ReturnType<typeof setTimeout> | null = null

// 后台任务
const { activeTasks } = useTasks()
const taskOf = (kind: TaskInfo['kind'], l: LibraryInfo) =>
  activeTasks.value.find((t) => t.kind === kind && (l.root === null ? t.target === null : sameRoot(t.target, l.root))) ?? null
const scanTaskOf = (l: LibraryInfo) => taskOf('scan', l)
const geoTaskOf = (l: LibraryInfo) => taskOf('geocode', l)
const blockingTask = computed(() => activeTasks.value.some((t) => t.kind === 'scan' || t.kind === 'geocode'))
const hasAnyActiveTask = computed(() => activeTasks.value.length > 0)

// 5 类缓存维护 hook
const curRoot = computed<string | null | undefined>(() => (props.show && cur.value ? cur.value.root : undefined))
const thumbMaint = useCacheMaint<ThumbStatus>(curRoot, {
  kind: 'thumb',
  baseUrl: '/api/thumbs',
  canDelete: false,
})
const miniMaint = useCacheMaint<MiniThumbStatus>(curRoot, {
  kind: 'mini-thumb',
  baseUrl: '/api/mini-thumbs',
  canDelete: true,
  refreshOn: ['mini-thumb', 'thumb', 'scan'],
})
const hashMaint = useCacheMaint<ThumbhashStatus>(curRoot, {
  kind: 'thumbhash',
  baseUrl: '/api/thumbhash',
  canDelete: true,
  refreshOn: ['thumbhash', 'thumb', 'scan'],
})
const heicMaint = useCacheMaint<HeicStatus>(curRoot, {
  kind: 'heic',
  baseUrl: '/api/heic',
  canDelete: true,
  refreshOn: ['heic', 'thumb', 'scan'],
})
const pvMaint = useCacheMaint<PreviewStatus>(curRoot, {
  kind: 'preview',
  baseUrl: '/api/previews',
  canDelete: true,
})

// 地名任务
const estimating = ref<GeocodeMode | null>(null)
const estimate = ref<Estimate | null>(null)
const geoMode = ref<GeocodeMode>('fill')
const geoError = ref('')
const geoDone = ref<TaskInfo | null>(null)
const geoKey = ref<string | null>(null)

// 确认框状态
type ConfirmKind =
  | 'geocode'
  | 'delete-cache'
  | 'rebuild-cache'
  | 'batch-op'
  | 'batch-del-preview'
  | 'batch-kind-fill'
  | 'batch-kind-delete'
  | 'batch-kind-rebuild'
  | 'clean-other-cache'
  | 'graph-disconnect'
  | 'graph-reconnect'
  | 'remove'
  | 'batch-remove'
  | null
const confirmKind = ref<ConfirmKind>(null)

// 全局关系图单类批量补齐 / 清理 / 重新生成上下文
const batchKindFillCtx = ref<{ kind: CacheKind; targets: LibraryInfo[]; title: string; body: string; notes: string[] } | null>(null)
const batchKindDelCtx = ref<{ kind: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'; targets: LibraryInfo[]; title: string; body: string; note: string } | null>(null)
const batchKindRebuildCtx = ref<{ kind: CacheKind; targets: LibraryInfo[]; title: string; body: string; note?: string; notes: string[] } | null>(null)

// 关系图断开 / 重连确认上下文
type GraphDiscCtx = {
  kind: FeatureKey | 'preview'
  targets: LibraryInfo[]
  title: string
  body: string
  warn?: string
  deleteLabel: string
  note?: string
}
type GraphRecCtx = {
  kind: FeatureKey | 'preview'
  targets: LibraryInfo[]
  title: string
  body: string
  note?: string
  confirmText: string
}
const graphDiscCtx = ref<GraphDiscCtx | null>(null)
const graphDiscAlsoDelete = ref(false)
const graphRecCtx = ref<GraphRecCtx | null>(null)
const graphOpBusy = ref(false)
const graphOpError = ref('')
const removeTargetLib = ref<LibraryInfo | null>(null)
const removeTarget = computed(() => removeTargetLib.value ?? cur.value)

// 单项删除确认
type DelCacheCtx = { key: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'; title: string; body: string; note?: string; root: string | null }
const delCacheCtx = ref<DelCacheCtx | null>(null)
const delCacheBusy = ref(false)
const delCacheError = ref('')

// 单项重新生成确认
type RebuildCtx = { key: 'thumb' | 'mini-thumb' | 'thumbhash' | 'heic' | 'preview'; title: string; body: string; note?: string; root: string | null }
const rebuildCtx = ref<RebuildCtx | null>(null)

// 批量操作
type CacheChoiceKey = CacheKind
const CACHE_CHOICES: { key: CacheChoiceKey; label: string; note: string; url: string }[] = [
  { key: 'thumb', label: '缩略图', note: '需要图库在线', url: '/api/thumbs/backfill' },
  { key: 'mini-thumb', label: '迷你缩略图', note: '从已有缩略图生成', url: '/api/mini-thumbs/backfill' },
  { key: 'thumbhash', label: '占位图', note: '从已有缩略图计算', url: '/api/thumbhash/backfill' },
  { key: 'heic', label: 'HEIC 转换', note: '需要图库在线', url: '/api/heic/backfill' },
  { key: 'preview', label: '高像素预览', note: '需要图库在线', url: '/api/previews/backfill' },
]
const batchBusy = ref(false)
const batchOpMode = ref<MaintMode>('fill')
const batchOpLibs = ref<LibraryInfo[]>([])
const batchOpKinds = ref<CacheChoiceKey[]>([])
const batchOpError = ref('')

// 残留缓存清理状态
const cleanOtherBusy = ref(false)
const cleanOtherError = ref('')

// 移除图库
const removing = ref(false)
const removeError = ref('')
const removedMsg = ref('')
const dirty = ref(false)

// 缓存占用统计（来自后台扫描目录快照 + thumbhash DB 字节数）
const storage = useLibraryStorage(computed(() => props.show))
const sumDiskBytes = (p: StorageParts) => p.thumbs.bytes + p.miniThumbs.bytes + p.previews.bytes + p.screenPreviews.bytes
const sumDiskFiles = (p: StorageParts) => p.thumbs.files + p.miniThumbs.files + p.previews.files + p.screenPreviews.files
const waitText = computed(() => (storage.failed.value ? '缓存读取失败' : '统计缓存中…'))

// 刚启动扫描但数据库尚无照片的新图库：临时显示在侧栏并保持选中（#92），有照片入库后无缝衔接为真实图库
const pendingScanLibs = computed<LibraryInfo[]>(() => {
  const out: LibraryInfo[] = []
  for (const t of activeTasks.value) {
    if (t.kind !== 'scan' || !t.target) continue
    if (libs.value.some((l) => sameRoot(l.root, t.target))) continue
    out.push({
      root: t.target,
      name: libraryName(t.target),
      online: true,
      photoCount: 0,
      totalSize: 0,
      dateFrom: null,
      dateTo: null,
      gpsCount: 0,
      namedCount: 0,
      editedCount: 0,
      placeGroups: 0,
      pendingGroups: 0,
      namedGroups: 0,
      previewMode: 'eager',
      disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: false, geocode: false },
      lastScanAt: null,
      covers: [],
    })
  }
  return out
})

const displayLibs = computed<LibraryInfo[]>(() => [...libs.value, ...pendingScanLibs.value])
const isPendingLib = (l: LibraryInfo) => pendingScanLibs.value.some((p) => sameRoot(p.root, l.root))
const cur = computed(() => displayLibs.value.find((l) => sameRoot(l.root, selKey.value)) ?? null)

const curParts = computed<StorageParts>(() => {
  const snap = storage.snapshot.value
  const l = cur.value
  if (!snap || !l) return emptyParts()
  return snap.libraries.find((x) => x.root === l.root) ?? emptyParts()
})

const curThumbhashBytes = computed(() => {
  const l = cur.value
  if (!l) return 0
  return hashMaint.status.value?.bytes ?? maintSummaries.value[keyOf(l)]?.thumbhashBytes ?? 0
})

const curCacheReady = computed(() => !!storage.snapshot.value && !!cur.value)
const curCacheTotalBytes = computed(() => sumDiskBytes(curParts.value) + curThumbhashBytes.value)

const allPhotos = computed(() => libs.value.reduce((n, x) => n + x.photoCount, 0))
const allOriginals = computed(() => libs.value.reduce((n, x) => n + x.totalSize, 0))
const allCacheReady = computed(() => !!storage.snapshot.value)
const totalThumbhashBytes = computed(() =>
  Object.values(maintSummaries.value).reduce((n, s) => n + (s.thumbhashBytes ?? 0), 0),
)
const otherCacheBytes = computed(() => (storage.snapshot.value ? sumDiskBytes(storage.snapshot.value.other) : 0))
const otherCacheFiles = computed(() => (storage.snapshot.value ? sumDiskFiles(storage.snapshot.value.other) : 0))
const allCacheBytes = computed(() =>
  storage.snapshot.value ? sumDiskBytes(storage.snapshot.value.total) + totalThumbhashBytes.value : 0,
)

const storageByKey = computed<Record<string, StorageParts>>(() => {
  const out: Record<string, StorageParts> = {}
  const snap = storage.snapshot.value
  for (const l of libs.value) {
    out[keyOf(l)] = snap?.libraries.find((x) => x.root === l.root) ?? emptyParts()
  }
  return out
})

const cacheBytesByKey = computed<Record<string, number>>(() => {
  const out: Record<string, number> = {}
  const snap = storage.snapshot.value
  for (const l of libs.value) {
    const k = keyOf(l)
    const p = snap?.libraries.find((x) => x.root === l.root)
    const disk = p ? sumDiskBytes(p) : 0
    const th = maintSummaries.value[k]?.thumbhashBytes ?? 0
    out[k] = disk + th
  }
  return out
})

const sideLabel = computed(() => {
  const head = `${libs.value.length} 个图库，${allPhotos.value} 张，原图 ${formatSize(allOriginals.value)}`
  return allCacheReady.value
    ? `${head}，缓存 ${formatBytes(allCacheBytes.value)}，打开全部图库批量管理`
    : `${head}，${waitText.value}`
})

const batchDelPreviewCount = computed(() => {
  let total = 0
  for (const l of batchOpLibs.value) total += maintSummaries.value[keyOf(l)]?.previewDone ?? 0
  return total
})

const batchDelPreviewBytes = computed(() => {
  const snap = storage.snapshot.value
  let total = 0
  for (const l of batchOpLibs.value) {
    const p = snap?.libraries.find((x) => x.root === l.root)
    total += p?.screenPreviews.bytes ?? maintSummaries.value[keyOf(l)]?.previewBytes ?? 0
  }
  return total
})

// 构建 A 方案分组维护行数据
const maintGroups = computed<MaintGroupSpec[]>(() => {
  const l = cur.value
  if (!l) return []
  const offline = l.root !== null && !l.online
  const p = curParts.value

  // 1. 缩略图（不提供删除）
  const ts = thumbMaint.status.value
  const tTask = thumbMaint.task.value
  const tErr = thumbMaint.error.value || (thumbMaint.failed.value ? `上次失败：${thumbMaint.failed.value.error ?? '未知错误'}` : '')
  const tBytes = p.thumbs.bytes || ts?.bytes || 0
  const thumbMenu: RowMenuItem[] = [
    {
      label: '全部重新生成',
      disabled: offline || thumbMaint.busy.value || !!tTask || l.photoCount === 0,
      disabledTip: offline ? '文件夹当前无法访问' : '',
      action: () => openRebuild('thumb', l),
    },
    { hint: '会一并刷新占位图和迷你缩略图' },
  ]
  const thumbRow = {
    key: 'thumb' as SpaceKey,
    label: '缩略图',
    tone: 'sc-thumb',
    state: (ts && ts.pending === 0 && ts.missingSource === 0 ? 'ok' : ts && ts.pending > 0 ? 'warn' : 'idle') as 'ok' | 'warn' | 'idle',
    isError: !!tErr,
    desc: tErr
      ? tErr
      : tTask
        ? tTask.status === 'queued' ? '排队等待处理' : tTask.total > 0 ? `正在处理 ${tTask.processed} / ${tTask.total}` : '正在统计待处理照片'
        : !ts
          ? '读取状态中…'
          : ts.total === 0
            ? '没有照片'
            : ts.pending === 0 && ts.missingSource === 0
              ? `已完成（${ts.done.toLocaleString()} 张）`
              : ts.pending === 0
                ? `已有 ${ts.done.toLocaleString()} 张，${ts.missingSource} 张缺少原图`
                : `已有 ${ts.done.toLocaleString()} / ${ts.total.toLocaleString()} 张，还差 ${ts.pending.toLocaleString()} 张${ts.missingSource ? `（${ts.missingSource} 张缺原图）` : ''}`,
    sizeText: tBytes > 0 ? formatBytes(tBytes) : '—',
    bytes: tBytes,
    task: tTask,
    primary: !tTask && ts && ts.pending > 0
      ? {
          label: '补齐',
          disabled: offline || thumbMaint.busy.value || selecting.value,
          tip: offline ? '文件夹当前无法访问' : '',
          action: () => void thumbMaint.start(l.root, 'fill'),
        }
      : null,
    menu: thumbMenu,
  }

  // 2. 迷你缩略图
  const ms = miniMaint.status.value
  const mTask = miniMaint.task.value
  const mErr = miniMaint.error.value || (miniMaint.failed.value ? `上次失败：${miniMaint.failed.value.error ?? '未知错误'}` : '')
  const mBytes = p.miniThumbs.bytes || ms?.bytes || 0
  const miniOff = skipReasonOf('mini-thumb', l) === 'disabled'
  const miniMenu: RowMenuItem[] = [
    ...(!miniOff
      ? [
          {
            label: '全部重新生成',
            disabled: miniMaint.busy.value || !!mTask || !ms || ms.done + ms.pending === 0,
            action: () => openRebuild('mini-thumb', l),
          },
          { divider: true },
        ]
      : []),
    {
      label: '清理缓存',
      danger: true,
      disabled: miniMaint.busy.value || !!mTask || (!ms || (ms.done === 0 && mBytes === 0)),
      action: () => openDeleteCache('mini-thumb', l, mBytes, ms?.done ?? 0),
    },
  ]
  const miniRow = {
    key: 'mini-thumb' as SpaceKey,
    label: '迷你缩略图',
    tone: 'sc-mini',
    state: (miniOff ? 'idle' : ms && ms.pending === 0 && ms.missing === 0 ? 'ok' : ms && ms.pending > 0 ? 'warn' : 'idle') as 'ok' | 'warn' | 'idle',
    isError: !!mErr,
    desc: mErr
      ? mErr
      : miniOff
        ? `已关闭${ms ? `（已存 ${ms.done.toLocaleString()} 张）` : ''}`
      : mTask
        ? mTask.status === 'queued' ? '排队等待生成' : mTask.total > 0 ? `正在处理 ${mTask.processed} / ${mTask.total}` : '正在统计待生成照片'
        : !ms
          ? '读取状态中…'
          : ms.total === 0
            ? '没有照片'
            : ms.pending === 0 && ms.missing === 0
              ? `已完成（${ms.done.toLocaleString()} 张）`
              : ms.pending === 0
                ? `已有 ${ms.done.toLocaleString()} 张，${ms.missing} 张缺少缩略图`
                : `已有 ${ms.done.toLocaleString()} / ${ms.total.toLocaleString()} 张，还差 ${ms.pending.toLocaleString()} 张`,
    sizeText: mBytes > 0 ? formatBytes(mBytes) : '—',
    bytes: mBytes,
    task: mTask,
    primary: !mTask && !miniOff && ms && ms.pending > 0
      ? {
          label: '补齐',
          disabled: miniMaint.busy.value || selecting.value,
          action: () => void miniMaint.start(l.root, 'fill'),
        }
      : null,
    menu: miniMenu,
  }

  // 3. 占位图（thumbhash）
  const hs = hashMaint.status.value
  const hTask = hashMaint.task.value
  const hErr = hashMaint.error.value || (hashMaint.failed.value ? `上次失败：${hashMaint.failed.value.error ?? '未知错误'}` : '')
  const hBytes = curThumbhashBytes.value
  const hashOff = skipReasonOf('thumbhash', l) === 'disabled'
  const hashMenu: RowMenuItem[] = [
    ...(!hashOff
      ? [
          {
            label: '全部重新生成',
            disabled: hashMaint.busy.value || !!hTask || !hs || hs.done + hs.pending === 0,
            action: () => openRebuild('thumbhash', l),
          },
          { divider: true },
        ]
      : []),
    {
      label: '清理缓存',
      danger: true,
      disabled: hashMaint.busy.value || !!hTask || !hs || hs.done === 0,
      action: () => openDeleteCache('thumbhash', l, hBytes, hs?.done ?? 0),
    },
  ]
  const hashRow = {
    key: 'thumbhash' as SpaceKey,
    label: '占位图',
    tone: 'sc-hash',
    help: ['从已有缩略图计算的极小模糊占位编码（thumbhash），存在数据库里', '用于相册内页加载过渡和查看器背景，不读原图'],
    state: (hashOff ? 'idle' : hs && hs.pending === 0 && hs.missing === 0 ? 'ok' : hs && hs.pending > 0 ? 'warn' : 'idle') as 'ok' | 'warn' | 'idle',
    isError: !!hErr,
    desc: hErr
      ? hErr
      : hashOff
        ? `已关闭${hs ? `（已存 ${hs.done.toLocaleString()} 张）` : ''}`
      : hTask
        ? hTask.status === 'queued' ? '排队等待补算' : hTask.total > 0 ? `正在处理 ${hTask.processed} / ${hTask.total}` : '正在统计待补算照片'
        : !hs
          ? '读取状态中…'
          : hs.total === 0
            ? '没有照片'
            : hs.pending === 0 && hs.missing === 0
              ? `已完成（${hs.done.toLocaleString()} 张）`
              : hs.pending === 0
                ? `已有 ${hs.done.toLocaleString()} 张，${hs.missing} 张缺少缩略图`
                : `已有 ${hs.done.toLocaleString()} / ${hs.total.toLocaleString()} 张，还差 ${hs.pending.toLocaleString()} 张`,
    sizeText: hBytes > 0 ? formatBytes(hBytes) : '—',
    bytes: hBytes,
    task: hTask,
    primary: !hTask && !hashOff && hs && hs.pending > 0
      ? {
          label: '补齐',
          disabled: hashMaint.busy.value || selecting.value,
          action: () => void hashMaint.start(l.root, 'fill'),
        }
      : null,
    menu: hashMenu,
  }

  // 4. HEIC 转换
  const es = heicMaint.status.value
  const eTask = heicMaint.task.value
  const eErr = heicMaint.error.value || (heicMaint.failed.value ? `上次失败：${heicMaint.failed.value.error ?? '未知错误'}` : '')
  const eBytes = p.previews.bytes || es?.bytes || 0
  const heicOff = skipReasonOf('heic', l) === 'disabled'
  const heicMenu: RowMenuItem[] = [
    ...(!heicOff
      ? [
          {
            label: '全部重新生成',
            disabled: offline || heicMaint.busy.value || !!eTask || !es || es.eligible === 0,
            disabledTip: offline ? '文件夹当前无法访问' : '',
            action: () => openRebuild('heic', l),
          },
          { divider: true },
        ]
      : []),
    {
      label: '清理缓存',
      danger: true,
      disabled: heicMaint.busy.value || !!eTask || (!es || (es.done === 0 && eBytes === 0)),
      action: () => openDeleteCache('heic', l, eBytes, es?.done ?? 0),
    },
  ]
  const heicRow = {
    key: 'heic' as SpaceKey,
    label: 'HEIC 转换',
    tone: 'sc-heic',
    state: (heicOff ? 'idle' : es && es.eligible > 0 && es.pending === 0 && es.missingSource === 0 ? 'ok' : es && es.pending > 0 ? 'warn' : 'idle') as 'ok' | 'warn' | 'idle',
    isError: !!eErr,
    desc: eErr
      ? eErr
      : heicOff
        ? `已关闭${es ? `（已存 ${es.done.toLocaleString()} 张）` : ''}`
      : eTask
        ? eTask.status === 'queued' ? '排队等待转换' : eTask.total > 0 ? `正在转换 ${eTask.processed} / ${eTask.total}` : '正在统计 HEIC 照片'
        : !es
          ? '读取状态中…'
          : es.eligible === 0
            ? '没有 HEIC 照片'
            : es.pending === 0 && es.missingSource === 0
              ? `已完成（${es.done.toLocaleString()} 张）`
              : es.pending === 0
                ? `已有 ${es.done.toLocaleString()} 张，${es.missingSource} 张缺少原图`
                : `已有 ${es.done.toLocaleString()} / ${es.eligible.toLocaleString()} 张，还差 ${es.pending.toLocaleString()} 张`,
    sizeText: eBytes > 0 ? formatBytes(eBytes) : '—',
    bytes: eBytes,
    task: eTask,
    primary: !eTask && !heicOff && es && es.pending > 0
      ? {
          label: '补齐',
          disabled: offline || heicMaint.busy.value || selecting.value,
          tip: offline ? '文件夹当前无法访问' : '',
          action: () => void heicMaint.start(l.root, 'fill'),
        }
      : null,
    menu: heicMenu,
  }

  // 5. 高像素预览
  const ps = pvMaint.status.value
  const pTask = pvMaint.task.value
  const pErr = pvMaint.error.value || (pvMaint.failed.value ? `上次失败：${pvMaint.failed.value.error ?? '未知错误'}` : '')
  const pBytes = p.screenPreviews.bytes || ps?.bytes || 0
  const modeLabel = PREVIEW_MODE_COPY[l.previewMode].label
  // 「按需」/「已关闭」的图库：补齐和重新生成都不处理（后端同样会跳过），所以不给补齐和重新生成按钮
  const pvSkip = skipReasonOf('preview', l)
  const onDemand = pvSkip !== null
  const pvMenu: RowMenuItem[] = [
    {
      label: `预览方式：${PREVIEW_MODE_COPY.eager.label}`,
      checked: l.previewMode === 'eager',
      disabled: batchBusy.value,
      action: () => void setPreviewModes([l.root], 'eager'),
    },
    {
      label: `预览方式：${PREVIEW_MODE_COPY['on-demand'].label}`,
      checked: l.previewMode === 'on-demand',
      disabled: batchBusy.value,
      action: () => void setPreviewModes([l.root], 'on-demand'),
    },
    {
      label: `预览方式：${PREVIEW_MODE_COPY.off.option}`,
      checked: l.previewMode === 'off',
      disabled: batchBusy.value,
      action: () => void setPreviewModes([l.root], 'off'),
    },
    ...(!onDemand && ps && ps.eligible > 0
      ? [
          { divider: true },
          {
            label: '全部重新生成',
            disabled: offline || pvMaint.busy.value || !!pTask,
            disabledTip: offline ? '文件夹当前无法访问' : '',
            action: () => openRebuild('preview', l),
          },
        ]
      : []),
    ...(ps && (ps.done > 0 || pBytes > 0)
      ? [
          ...(onDemand || !ps.eligible ? [{ divider: true }] : []),
          {
            label: '清理缓存',
            danger: true,
            disabled: pvMaint.busy.value || !!pTask,
            action: () => openDeleteCache('preview', l, pBytes, ps.done),
          },
        ]
      : []),
  ]
  const previewRow = {
    key: 'preview' as SpaceKey,
    label: '高像素预览',
    tone: 'sc-preview',
    tag: modeLabel,
    tagTip: PREVIEW_MODE_COPY[l.previewMode].tip,
    help: [
      '给约 1250 万像素以上的照片另存一份屏幕大小的预览，打开查看器时先显示它',
      `常驻：${PREVIEW_MODE_COPY.eager.tip}`,
      `按需：${PREVIEW_MODE_COPY['on-demand'].tip}`,
    ],
    state: (onDemand ? 'idle' : ps && ps.eligible > 0 && ps.pending === 0 ? 'ok' : ps && ps.pending > 0 ? 'warn' : 'idle') as 'ok' | 'warn' | 'idle',
    isError: !!pErr,
    desc: pErr
      ? pErr
      : pTask
        ? pTask.status === 'queued' ? '排队等待处理' : pTask.total > 0 ? `正在处理 ${pTask.processed} / ${pTask.total}` : '正在统计高像素照片'
        : !ps
          ? '读取状态中…'
          : ps.eligible === 0
            ? '没有高像素照片'
            : pvSkip === 'off'
              ? `已关闭${ps.done > 0 ? `（已存 ${ps.done.toLocaleString()} 张）` : ''}`
              : pvSkip === 'on-demand'
                ? `已存 ${ps.done.toLocaleString()} / ${ps.eligible.toLocaleString()} 张`
              : ps.pending === 0
                ? `已完成（${ps.done.toLocaleString()} / ${ps.eligible.toLocaleString()} 张）`
                : `已有 ${ps.done.toLocaleString()} / ${ps.eligible.toLocaleString()} 张，还差 ${ps.pending.toLocaleString()} 张`,
    sizeText: pBytes > 0 ? formatBytes(pBytes) : '—',
    bytes: pBytes,
    task: pTask,
    primary: !pTask && !onDemand && ps && ps.pending > 0
      ? {
          label: '补齐',
          disabled: offline || pvMaint.busy.value || selecting.value,
          tip: offline ? '文件夹当前无法访问' : '',
          action: () => void pvMaint.start(l.root, 'fill'),
        }
      : null,
    menu: pvMenu,
  }

  // 6. 扫描
  const sTask = scanTaskOf(l)
  const scanRow = {
    key: 'scan' as SpaceKey,
    label: '扫描',
    tone: 'sc-info',
    isDot: true,
    state: (l.lastScanAt ? 'ok' : 'idle') as 'ok' | 'idle',
    desc: sTask
      ? sTask.status === 'queued' ? '排队等待扫描' : sTask.total > 0 ? `正在扫描 ${sTask.processed} / ${sTask.total}` : '正在统计文件'
      : formatLastScan(l.lastScanAt),
    sizeText: '—',
    task: sTask,
    primary: !sTask
      ? {
          label: '重新扫描',
          disabled: updateDisabled(l) || rescanOpen.value,
          tip: updateTitle(l),
          action: () => openRescan(),
        }
      : null,
  }

  // 7. 地名（覆盖情况：已有 X / Y 个地点）
  const gTask = geoTaskOf(l)
  const geoMenu: RowMenuItem[] = [
    {
      label: estimating.value === 'refresh' ? '估算中…' : '全部重新查询…',
      disabled: refreshDisabled(l),
      disabledTip: refreshTitle(l),
      action: () => void askGeocode('refresh'),
    },
    { hint: '会消耗地图服务 API 额度，手动改过的地名保留' },
  ]
  const geoBanner = !gTask && geoShown(l)
    ? { text: geoBar.value.text, isError: !!geoError.value || geoDone.value?.status === 'failed', dismiss: dismissGeo }
    : null
  const geoRow = {
    key: 'geocode' as SpaceKey,
    label: '地名',
    tone: 'sc-info',
    isDot: true,
    help: [
      '按照片的 GPS 坐标向地图服务查询地名',
      '补全缺失：只查询还没有地名的地点',
      '全部重新查询：重新查询所有地点，手动填写的地名保留',
    ],
    state: (l.gpsCount === 0 ? 'idle' : l.pendingGroups === 0 ? 'ok' : 'warn') as 'ok' | 'warn' | 'idle',
    desc: l.gpsCount === 0
      ? '没有带 GPS 的照片'
      : gTask
        ? gTask.status === 'queued' ? '排队等待查询' : gTask.total > 0 ? `正在查询 ${gTask.processed} / ${gTask.total}` : '正在统计需要查询的地点'
        : `已有 ${l.namedGroups.toLocaleString()} / ${l.placeGroups.toLocaleString()} 个地点`,
    sizeText: '—',
    task: gTask,
    banner: geoBanner,
    primary: !gTask && l.gpsCount > 0 && l.pendingGroups > 0
      ? {
          label: estimating.value === 'fill' ? '估算中…' : '查询地名',
          disabled: fillDisabled(l),
          tip: fillTitle(l),
          action: () => void askGeocode('fill'),
        }
      : null,
    menu: geoMenu,
  }

  return [
    { title: '相册墙', rows: [thumbRow, miniRow, hashRow] },
    { title: '查看器', rows: [heicRow, previewRow] },
    { title: '照片信息', rows: [scanRow, geoRow] },
  ]
})

const maintRowsByKey = computed<Partial<Record<string, MaintRowSpec>>>(() => {
  const out: Partial<Record<string, MaintRowSpec>> = {}
  for (const g of maintGroups.value) {
    for (const r of g.rows) out[r.key] = r
  }
  return out
})

// 工具函数
const removeDisabled = computed(() => blockingTask.value || removing.value || selecting.value || editingLibs.value)
// 有任何后台任务（扫描、地名、缩略图、预览等）排队或运行时不能重新指定位置：任务正在按旧路径读写
const relocateDisabled = computed(() => activeTasks.value.length > 0 || selecting.value || editingLibs.value)
const relocateTitle = computed(() => (activeTasks.value.length > 0 ? '有扫描等任务在进行，结束后才能重新指定位置' : ''))
const removeTitle = computed(() => (blockingTask.value ? '有扫描或地名任务在进行，结束后才能移除' : ''))
const geoTitle = computed(() => (geoMode.value === 'fill' ? '补全缺失的地名' : '全部重新查询地名'))
const geoBody = computed(() =>
  geoMode.value === 'fill'
    ? '还没有地名，将逐个向地图服务查询。'
    : '将全部重新查询，已有的自动地名会被新结果替换。',
)
const PROVIDERS: Record<string, string> = { amap: '高德', mapbox: 'Mapbox', google: 'Google' }
const SKUS: Record<string, string> = { regeo: '逆地理', geocode: '地理编码', nearby_pro: '周边地点' }
const providerName = (p: string) => PROVIDERS[p] ?? p
const skuName = (s: string) => SKUS[s] ?? s

async function errOf(res: Response): Promise<string> {
  try {
    const d = await res.json()
    if (d?.error) return String(d.error)
  } catch { /* 无 JSON */ }
  return `请求失败（${res.status}）`
}

async function postJson(url: string, body: unknown, method = 'POST') {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(await errOf(res))
  return res.json()
}

const updatable = (l: LibraryInfo) => l.root !== null && l.online && !scanTaskOf(l)
const canUpdateAll = computed(() => libs.value.some(updatable))
const updatableKeys = computed(() => libs.value.filter(updatable).map(keyOf))
const allPicked = computed(() => updatableKeys.value.length > 0 && picked.value.size === updatableKeys.value.length)
const somePicked = computed(() => picked.value.size > 0 && !allPicked.value)

function enterSelect() {
  cancelRelocate()
  exitEditLibs()
  picked.value = new Set(updatableKeys.value)
  selecting.value = true
}

function exitSelect() {
  selecting.value = false
  picked.value = new Set()
}

function toggleAll() {
  picked.value = allPicked.value ? new Set() : new Set(updatableKeys.value)
}

function enterEditLibs() {
  cancelRelocate()
  exitSelect()
  removePicked.value = new Set()
  editingLibs.value = true
}

function exitEditLibs() {
  editingLibs.value = false
  removePicked.value = new Set()
}

function toggleAllRemove() {
  removePicked.value = allRemovePicked.value ? new Set() : new Set(libs.value.map(keyOf))
}

function onItemClick(l: LibraryInfo) {
  if (editingLibs.value) {
    const next = new Set(removePicked.value)
    const k = keyOf(l)
    if (next.has(k)) next.delete(k)
    else next.add(k)
    removePicked.value = next
    return
  }
  if (!selecting.value) {
    adding.value = false
    cancelRelocate()
    batchOpen.value = false
    rescanOpen.value = false
    selKey.value = keyOf(l)
    return
  }
  if (!updatable(l)) return
  const next = new Set(picked.value)
  const k = keyOf(l)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  picked.value = next
}

function toggleBatchView() {
  adding.value = false
  cancelRelocate()
  rescanOpen.value = false
  batchOpen.value = !batchOpen.value
  if (batchOpen.value) void loadMaintSummary()
}

function onBatchSelect(l: LibraryInfo) {
  batchOpen.value = false
  selKey.value = keyOf(l)
}

async function loadMaintSummary() {
  try {
    const res = await fetch('/api/libraries/maint-summary')
    if (!res.ok) return
    const data = (await res.json()) as { items: LibraryMaintSummary[] }
    const map: Record<string, LibraryMaintSummary> = {}
    for (const it of data.items ?? []) map[keyOf(it)] = it
    maintSummaries.value = map
  } catch { /* 保持旧数据 */ }
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await fetch('/api/libraries')
    if (!res.ok) throw new Error(`请求失败（${res.status}）`)
    const data = (await res.json()) as { libraries: LibraryInfo[] }
    libs.value = data.libraries ?? []
    if (selKey.value !== null && !displayLibs.value.some((l) => sameRoot(l.root, selKey.value))) {
      const want = props.initialRoot
      const hit = want !== undefined ? displayLibs.value.find((l) => sameRoot(l.root, want)) : undefined
      selKey.value = hit ? keyOf(hit) : displayLibs.value[0] ? keyOf(displayLibs.value[0]) : null
    } else if (selKey.value === null) {
      const want = props.initialRoot
      const hit = want !== undefined ? displayLibs.value.find((l) => sameRoot(l.root, want)) : undefined
      selKey.value = hit ? keyOf(hit) : displayLibs.value[0] ? keyOf(displayLibs.value[0]) : null
    }
    void loadMaintSummary()
  } catch (e: any) {
    error.value = e?.message || '加载图库失败'
  } finally {
    loading.value = false
  }
}

async function reloadList() {
  try {
    const res = await fetch('/api/libraries')
    if (res.ok) libs.value = ((await res.json()) as { libraries: LibraryInfo[] }).libraries ?? []
    void loadMaintSummary()
  } catch { /* 保持旧数据 */ }
}

const ym = (iso: string) => iso.slice(0, 7)
function spanText(l: LibraryInfo) {
  if (!l.dateFrom && !l.dateTo) return '无拍摄时间'
  const a = ym((l.dateFrom || l.dateTo)!)
  const b = ym((l.dateTo || l.dateFrom)!)
  return a === b ? a : `${a} 至 ${b}`
}

function gpsPercent(l: LibraryInfo) {
  if (!l.photoCount || !l.gpsCount) return '0'
  const v = Math.floor((l.gpsCount * 1000) / l.photoCount) / 10
  return v === 0 ? '<0.1' : String(v)
}

function updateDisabled(l: LibraryInfo) {
  return selecting.value || !updatable(l)
}
function updateTitle(l: LibraryInfo) {
  if (l.root === null) return '未归属的照片没有可扫描的文件夹'
  if (!l.online) return '文件夹当前无法访问'
  if (scanTaskOf(l)) return '正在扫描'
  return ''
}
function openDisabled(l: LibraryInfo) {
  return l.root === null || !l.online
}
function openTitle(l: LibraryInfo) {
  if (l.root === null) return '未归属的照片没有对应的文件夹'
  if (!l.online) return '文件夹当前无法访问'
  return ''
}

async function openFolder(l: LibraryInfo) {
  if (l.root === null) return
  if (openErrTimer) clearTimeout(openErrTimer)
  openError.value = ''
  try {
    await postJson('/api/libraries/open', { root: l.root })
  } catch (e: any) {
    openError.value = e?.message || '打开文件夹失败'
    openErrTimer = setTimeout(() => (openError.value = ''), 5000)
  }
}

// 地理编码
function geoBase(l: LibraryInfo) {
  return !!geoTaskOf(l) || estimating.value !== null || (l.root !== null && !l.online) || l.gpsCount === 0
}
function geoBaseTitle(l: LibraryInfo) {
  if (l.root !== null && !l.online) return '文件夹当前无法访问'
  if (l.gpsCount === 0) return '这个图库没有带 GPS 的照片'
  return ''
}
const fillDisabled = (l: LibraryInfo) => geoBase(l) || l.pendingGroups === 0
const fillTitle = (l: LibraryInfo) => geoBaseTitle(l) || (l.pendingGroups === 0 ? '没有缺失的地名' : '')
const refreshDisabled = (l: LibraryInfo) => geoBase(l) || l.placeGroups === 0
const refreshTitle = (l: LibraryInfo) => geoBaseTitle(l) || (l.placeGroups === 0 ? '这个图库没有地点' : '')

function geoShown(l: LibraryInfo) {
  return !!(geoError.value || geoDone.value) && keyOf(l) === geoKey.value
}
const geoBar = computed(() => {
  if (geoError.value) return { text: geoError.value }
  const d = geoDone.value
  if (!d) return { text: '' }
  if (d.status === 'failed') return { text: `查询出错：${d.error ?? '未知错误'}` }
  const r = d.result ?? {}
  const done = Number(r.done ?? 0)
  const failed = Number(r.failed ?? 0)
  if (d.status === 'cancelled') return { text: `已停止，已查询 ${done} 个地点` }
  let t = `已查询 ${done} 个地点`
  if (failed > 0) t += `，${failed} 个失败`
  if (r.quotaExceeded) t += '。额度用完，剩余的地点没有查询'
  return { text: t }
})
function dismissGeo() {
  geoError.value = ''
  geoDone.value = null
}

async function askGeocode(mode: GeocodeMode) {
  const l = cur.value
  if (!l) return
  geoKey.value = keyOf(l)
  geoError.value = ''
  geoDone.value = null
  geoMode.value = mode
  estimating.value = mode
  try {
    const est = (await postJson('/api/libraries/geocode/estimate', { root: l.root, mode })) as Estimate
    if (est.targetGroups === 0) {
      await reloadList()
      return
    }
    estimate.value = est
    confirmKind.value = 'geocode'
  } catch (e: any) {
    geoError.value = e?.message || '估算失败'
  } finally {
    estimating.value = null
  }
}

async function startGeocode() {
  const l = cur.value
  confirmKind.value = null
  if (!l) return
  const mode = geoMode.value
  geoKey.value = keyOf(l)
  geoError.value = ''
  geoDone.value = null
  try {
    const d = (await postJson('/api/libraries/geocode', { root: l.root, mode })) as { started: boolean; total: number; task?: TaskInfo }
    if (!d.started) {
      await reloadList()
      return
    }
    if (d.task) adoptTask(d.task)
  } catch (e: any) {
    geoError.value = e?.message || '启动失败'
  }
}

// 单项清理缓存
function openDeleteCache(key: DelCacheCtx['key'], l: LibraryInfo, bytes: number, count: number) {
  delCacheError.value = ''
  const sizeDesc = bytes > 0 ? `，可腾出约 ${formatBytes(bytes)}` : ''
  const map: Record<DelCacheCtx['key'], Omit<DelCacheCtx, 'key' | 'root'>> = {
    'mini-thumb': {
      title: '清理迷你缩略图缓存',
      body: `将清理「${nameOf(l)}」已存的 ${count.toLocaleString()} 张迷你缩略图${sizeDesc}。`,
      note: '相册内页全貌视图会回退到常规缩略图，可随时补齐。',
    },
    thumbhash: {
      title: '清理占位图缓存',
      body: `将清理「${nameOf(l)}」已存的 ${count.toLocaleString()} 条占位图数据${sizeDesc}。`,
      note: '相册内页和查看器背景会回退到平均色，可随时补齐。',
    },
    heic: {
      title: '清理 HEIC 转换缓存',
      body: `将清理「${nameOf(l)}」已存的 ${count.toLocaleString()} 个 HEIC 转换文件${sizeDesc}。`,
      note: '原图不受影响，但查看器在重新转换或扫描前无法显示这些 HEIC 照片。',
    },
    preview: {
      title: '清理高像素预览缓存',
      body: `将清理「${nameOf(l)}」已存的 ${count.toLocaleString()} 张高像素预览${sizeDesc}。`,
      note: '原图不受影响；打开照片时会重新生成。',
    },
  }
  delCacheCtx.value = { key, root: l.root, ...map[key] }
  confirmKind.value = 'delete-cache'
}

async function doDeleteCache() {
  const ctx = delCacheCtx.value
  if (!ctx) return
  delCacheBusy.value = true
  delCacheError.value = ''
  try {
    const hook =
      ctx.key === 'mini-thumb' ? miniMaint
      : ctx.key === 'thumbhash' ? hashMaint
      : ctx.key === 'heic' ? heicMaint
      : pvMaint
    await hook.remove(ctx.root)
    confirmKind.value = null
    void storage.load()
    void loadMaintSummary()
  } catch (e: any) {
    delCacheError.value = e?.message || '删除失败'
  } finally {
    delCacheBusy.value = false
  }
}

// 单项重新生成
function openRebuild(key: RebuildCtx['key'], l: LibraryInfo) {
  const s = maintSummaries.value[keyOf(l)]
  const totalThumb = thumbMaint.status.value?.total ?? s?.photoCount ?? l.photoCount
  const totalMini = miniMaint.status.value ? miniMaint.status.value.done + miniMaint.status.value.pending : s?.photoCount ?? l.photoCount
  const totalHash = hashMaint.status.value ? hashMaint.status.value.done + hashMaint.status.value.pending : s?.photoCount ?? l.photoCount
  const totalHeic = heicMaint.status.value?.eligible ?? s?.heicEligible ?? 0
  const totalPv = pvMaint.status.value?.eligible ?? s?.previewEligible ?? 0
  const map: Record<RebuildCtx['key'], Omit<RebuildCtx, 'key' | 'root'>> = {
    thumb: {
      title: '全部重新生成缩略图',
      body: `将读取「${nameOf(l)}」的 ${totalThumb.toLocaleString()} 张原图，重新生成缩略图。`,
      note: '本次会一并刷新占位图和迷你缩略图。',
    },
    'mini-thumb': {
      title: '全部重新生成迷你缩略图',
      body: `将从「${nameOf(l)}」现有的缩略图重新生成 ${totalMini.toLocaleString()} 张迷你缩略图。`,
    },
    thumbhash: {
      title: '全部重新生成占位图',
      body: `将从「${nameOf(l)}」现有的缩略图重新计算 ${totalHash.toLocaleString()} 张占位图。`,
    },
    heic: {
      title: '全部重新生成 HEIC 转换',
      body: `将读取「${nameOf(l)}」的 ${totalHeic.toLocaleString()} 张 HEIC 原图并重新转换。`,
    },
    preview: {
      title: '全部重新生成高像素预览',
      body: `将读取「${nameOf(l)}」的 ${totalPv.toLocaleString()} 张高像素原图并重新生成预览。`,
    },
  }
  rebuildCtx.value = { key, root: l.root, ...map[key] }
  confirmKind.value = 'rebuild-cache'
}

async function doRebuildCache() {
  const ctx = rebuildCtx.value
  confirmKind.value = null
  if (!ctx) return
  const hook =
    ctx.key === 'thumb' ? thumbMaint
    : ctx.key === 'mini-thumb' ? miniMaint
    : ctx.key === 'thumbhash' ? hashMaint
    : ctx.key === 'heic' ? heicMaint
    : pvMaint
  await hook.start(ctx.root, 'rebuild')
}

// 调整按需缓存上限后（可能自动清理了一批旧预览），刷新统计摘要与当前图库状态
function onPreviewLimitSaved() {
  void storage.load()
  void loadMaintSummary()
  if (cur.value) void pvMaint.load(cur.value.root)
}

// 切换预览生成方式（单个或批量）
async function setPreviewModes(roots: (string | null)[], mode: PreviewMode) {
  if (!roots.length) return
  batchBusy.value = true
  try {
    await authJson('/api/libraries/preview-mode', 'PUT', { roots, mode })
    const targets = new Set(roots.map((r) => r ?? ''))
    libs.value = libs.value.map((l) => (targets.has(keyOf(l)) ? { ...l, previewMode: mode } : l))
    void storage.load()
    void loadMaintSummary()
  } catch (e: any) {
    showRemoved(`设置失败：${e?.message || e}`)
  } finally {
    batchBusy.value = false
  }
}

// 批量补齐 / 批量重新生成：张数与要处理的图库都按统一规则算（见 libraryCachePlan.ts），后端同样会把关
const batchOpPlan = computed(() => batchPlan(batchOpLibs.value, maintSummaries.value))
const batchOpKindRows = computed(() =>
  batchOpPlan.value.kinds
    .filter((k) => batchOpKinds.value.includes(k.key))
    .map((k) => ({ key: k.key, label: k.label, note: k.rebuildNote, count: batchOpMode.value === 'fill' ? k.fill : k.rebuild })),
)
const batchOpNotes = computed(() => skipNotes(batchOpPlan.value.kinds.filter((k) => batchOpKinds.value.includes(k.key))))

/** 补齐：不覆盖已有文件，点菜单里的项就直接加入后台队列 */
async function onBatchFill(payload: { libs: LibraryInfo[]; kinds: CacheKind[] }) {
  batchOpMode.value = 'fill'
  batchOpLibs.value = payload.libs
  batchOpKinds.value = payload.kinds
  await runBatchOp()
}

/** 重新生成：会覆盖已有文件，先确认 */
function askBatchRebuild(payload: { libs: LibraryInfo[]; kinds: CacheKind[] }) {
  batchOpMode.value = 'rebuild'
  batchOpLibs.value = payload.libs
  batchOpKinds.value = payload.kinds
  batchOpError.value = ''
  confirmKind.value = 'batch-op'
}

async function doBatchOp() {
  await runBatchOp()
}

async function runBatchOp() {
  if (!batchOpKinds.value.length) return
  batchBusy.value = true
  batchOpError.value = ''
  try {
    const mode = batchOpMode.value
    let queued = 0
    for (const k of batchOpPlan.value.kinds) {
      if (!batchOpKinds.value.includes(k.key)) continue
      const meta = CACHE_CHOICES.find((c) => c.key === k.key)
      if (!meta) continue
      // 只处理真正会生成的图库（被规则跳过的不发请求）
      for (const l of mode === 'fill' ? k.fillLibs : k.rebuildLibs) {
        try {
          const data = await authJson(meta.url, 'POST', { root: l.root, mode })
          if (data?.task) {
            adoptTask(data.task as TaskInfo)
            queued++
          }
        } catch (e: any) {
          if (e?.data?.task) adoptTask(e.data.task as TaskInfo)
        }
      }
    }
    confirmKind.value = null
    showRemoved(queued > 0 ? `已将 ${queued} 项${mode === 'fill' ? '补齐' : '重新生成'}任务加入队列` : '没有需要处理的内容')
  } finally {
    batchBusy.value = false
  }
}

// 残留缓存清理
function askCleanOtherCache() {
  if (hasAnyActiveTask.value || otherCacheFiles.value <= 0) return
  cleanOtherError.value = ''
  confirmKind.value = 'clean-other-cache'
}

async function doCleanOtherCache() {
  cleanOtherBusy.value = true
  cleanOtherError.value = ''
  try {
    await authJson('/api/libraries/orphan-cache', 'DELETE')
    confirmKind.value = null
    void storage.load()
  } catch (e: any) {
    cleanOtherError.value = `清理失败：${e?.message || e}`
  } finally {
    cleanOtherBusy.value = false
  }
}

function askBatchDeletePreviews(targets: LibraryInfo[]) {
  batchOpLibs.value = targets
  batchOpError.value = ''
  confirmKind.value = 'batch-del-preview'
}

async function doBatchDeletePreviews() {
  batchBusy.value = true
  batchOpError.value = ''
  let freed = 0
  let files = 0
  try {
    for (const l of batchOpLibs.value) {
      const d = await authJson('/api/previews', 'DELETE', { root: l.root })
      freed += Number(d?.freedBytes ?? 0)
      files += Number(d?.deletedFiles ?? 0)
    }
    confirmKind.value = null
    void storage.load()
    void loadMaintSummary()
    if (cur.value) void pvMaint.load(cur.value.root)
    showRemoved(`已清理 ${files} 张预览缓存，腾出 ${formatBytes(freed)}`)
  } catch (e: any) {
    batchOpError.value = e?.message || '删除失败'
  } finally {
    batchBusy.value = false
  }
}

// 移除图库
function askRemove() {
  removeTargetLib.value = cur.value
  removeError.value = ''
  confirmKind.value = 'remove'
}

function askBatchRemove() {
  if (!batchRemoveLibs.value.length) return
  removeError.value = ''
  confirmKind.value = 'batch-remove'
}

// ===== 关系图操作（全局树单类批量操作） =====
const KIND_META: Record<CacheKind, { label: string; url: string; delUrl?: string; note: string }> = {
  thumb: { label: '缩略图', url: '/api/thumbs/backfill', note: '会一并刷新占位图和迷你缩略图。' },
  'mini-thumb': { label: '迷你缩略图', url: '/api/mini-thumbs/backfill', delUrl: '/api/mini-thumbs', note: '相册内页全貌视图会回退到常规缩略图。' },
  thumbhash: { label: '占位图', url: '/api/thumbhash/backfill', delUrl: '/api/thumbhash', note: '相册内页和查看器背景会回退到平均色。' },
  heic: { label: 'HEIC 转换', url: '/api/heic/backfill', delUrl: '/api/heic', note: '查看器在重新转换前无法显示这些 HEIC 照片。' },
  preview: { label: '高像素预览', url: '/api/previews/backfill', delUrl: '/api/previews', note: '原图不受影响；打开照片时会重新生成。' },
}

function askBatchKindFill(kind: CacheKind, allTargets: LibraryInfo[]) {
  const plan = kindPlanOf(kind, allTargets, maintSummaries.value)
  const targets = plan.fillLibs
  if (!targets.length || plan.fill === 0) return
  const meta = KIND_META[kind]
  batchOpError.value = ''
  batchKindFillCtx.value = {
    kind,
    targets,
    title: `补齐 ${targets.length} 个图库的${meta.label}`,
    body: `将为所选 ${targets.length} 个图库补齐 ${plan.fill.toLocaleString()} 张${meta.label}，依次加入后台队列。`,
    notes: skipNotes([plan]),
  }
  confirmKind.value = 'batch-kind-fill'
}

async function doBatchKindFill() {
  const ctx = batchKindFillCtx.value
  if (!ctx) return
  batchBusy.value = true
  batchOpError.value = ''
  try {
    const meta = KIND_META[ctx.kind]
    for (const l of ctx.targets) {
      try {
        const d = await authJson(meta.url, 'POST', { root: l.root, mode: 'fill' })
        if (d?.task) adoptTask(d.task as TaskInfo)
      } catch (e: any) {
        if (e?.data?.task) adoptTask(e.data.task as TaskInfo)
      }
    }
    confirmKind.value = null
    showRemoved(`已将 ${ctx.targets.length} 个图库的「${meta.label}」补齐任务加入队列`)
  } finally {
    batchBusy.value = false
  }
}

function askBatchKindRebuild(kind: CacheKind, allTargets: LibraryInfo[]) {
  const plan = kindPlanOf(kind, allTargets, maintSummaries.value)
  const targets = plan.rebuildLibs
  if (!targets.length || plan.rebuild === 0) return
  const meta = KIND_META[kind]
  batchOpError.value = ''
  batchKindRebuildCtx.value = {
    kind,
    targets,
    title: `全部重新生成 ${targets.length} 个图库的${meta.label}`,
    body: `将为所选 ${targets.length} 个图库重新生成 ${plan.rebuild.toLocaleString()} 张${meta.label}，覆盖已有文件并依次加入后台队列。`,
    note: meta.note,
    notes: skipNotes([plan]),
  }
  confirmKind.value = 'batch-kind-rebuild'
}

async function doBatchKindRebuild() {
  const ctx = batchKindRebuildCtx.value
  if (!ctx) return
  batchBusy.value = true
  batchOpError.value = ''
  try {
    const meta = KIND_META[ctx.kind]
    for (const l of ctx.targets) {
      try {
        const d = await authJson(meta.url, 'POST', { root: l.root, mode: 'rebuild' })
        if (d?.task) adoptTask(d.task as TaskInfo)
      } catch (e: any) {
        if (e?.data?.task) adoptTask(e.data.task as TaskInfo)
      }
    }
    confirmKind.value = null
    showRemoved(`已将 ${ctx.targets.length} 个图库的「${meta.label}」重新生成任务加入队列`)
  } finally {
    batchBusy.value = false
  }
}

function askBatchKindDelete(kind: 'mini-thumb' | 'thumbhash' | 'heic' | 'preview', targets: LibraryInfo[]) {
  if (!targets.length) return
  const meta = KIND_META[kind]
  const count = generatedCount(kind, targets, maintSummaries.value)
  const bytes = bytesOfKindForTargets(kind, targets)
  const sizeText = bytes > 0 ? `，预计腾出 ${formatBytes(bytes)}` : ''
  batchOpError.value = ''
  batchKindDelCtx.value = {
    kind,
    targets,
    title: `清理 ${targets.length} 个图库的${meta.label}缓存`,
    body: `将清理所选 ${targets.length} 个图库已存的 ${count.toLocaleString()} 张${meta.label}${sizeText}。`,
    note: `${meta.note} 原图文件不受影响。`,
  }
  confirmKind.value = 'batch-kind-delete'
}

async function doBatchKindDelete() {
  const ctx = batchKindDelCtx.value
  if (!ctx) return
  const delUrl = KIND_META[ctx.kind].delUrl
  if (!delUrl) return
  batchBusy.value = true
  batchOpError.value = ''
  let freed = 0
  try {
    for (const l of ctx.targets) {
      const d = await authJson(delUrl, 'DELETE', { root: l.root })
      freed += Number(d?.freedBytes ?? 0)
    }
    confirmKind.value = null
    void storage.load()
    void loadMaintSummary()
    if (cur.value) {
      void miniMaint.load(cur.value.root)
      void hashMaint.load(cur.value.root)
      void heicMaint.load(cur.value.root)
      void pvMaint.load(cur.value.root)
    }
    showRemoved(`已清理所选图库的${KIND_META[ctx.kind].label}缓存，腾出 ${formatBytes(freed)}`)
  } catch (e: any) {
    batchOpError.value = e?.message || '清理失败'
  } finally {
    batchBusy.value = false
  }
}

function bytesOfKindForTargets(kind: FeatureKey | 'preview', targets: LibraryInfo[]): number {
  let total = 0
  for (const l of targets) {
    const k = keyOf(l)
    const st = storageByKey.value[k]
    const s = maintSummaries.value[k]
    if (kind === 'mini-thumb') total += st?.miniThumbs.bytes ?? 0
    else if (kind === 'thumbhash') total += s?.thumbhashBytes ?? 0
    else if (kind === 'heic') total += st?.previews.bytes ?? 0
    else if (kind === 'preview') total += st?.screenPreviews.bytes || s?.previewBytes || 0
  }
  return total
}

function scopeLabel(targets: LibraryInfo[]) {
  return targets.length === 1 ? `「${nameOf(targets[0])}」` : `所选 ${targets.length} 个图库`
}

function askGraphDisconnect(feature: FeatureKey, targets: LibraryInfo[]) {
  graphOpError.value = ''
  graphDiscAlsoDelete.value = false
  const label = scopeLabel(targets)
  if (feature === 'geocode') {
    graphDiscCtx.value = {
      kind: 'geocode',
      targets,
      title: '关闭自动查地名',
      body: `关闭后，${label}在扫描结束后不再自动向地图服务查询地名。`,
      deleteLabel: '同时清掉自动查到的地名（保留手动改过的地名）',
      note: '与其他图库共用的地点组不会清空；之后重新开启可恢复自动查询。',
    }
  } else {
    const bytes = bytesOfKindForTargets(feature, targets)
    const sizeText = bytes > 0 ? `，约可腾出 ${formatBytes(bytes)}` : ''
    const names: Record<Exclude<FeatureKey, 'geocode'>, string> = {
      'mini-thumb': '迷你缩略图',
      thumbhash: '占位图',
      heic: 'HEIC 转换',
    }
    const notes: Record<Exclude<FeatureKey, 'geocode'>, string> = {
      'mini-thumb': '相册内页全貌视图会回退到常规缩略图。',
      thumbhash: '相册内页和查看器背景会回退到平均色。',
      heic: '若清理缓存，查看器在重新转换前无法显示 HEIC 照片。',
    }
    graphDiscCtx.value = {
      kind: feature,
      targets,
      title: `关闭${names[feature]}`,
      body: `关闭后，${label}在扫描时不再准备${names[feature]}。`,
      deleteLabel: `同时清理已存的${names[feature]}缓存${sizeText}`,
      note: notes[feature],
    }
  }
  confirmKind.value = 'graph-disconnect'
}

function onGraphSetPreviewMode(mode: PreviewMode, targets: LibraryInfo[]) {
  if (!targets.length) return
  if (mode === 'off') {
    graphOpError.value = ''
    graphDiscAlsoDelete.value = false
    const bytes = bytesOfKindForTargets('preview', targets)
    const sizeText = bytes > 0 ? `，约可腾出 ${formatBytes(bytes)}` : ''
    graphDiscCtx.value = {
      kind: 'preview',
      targets,
      title: '关闭高像素预览',
      body: `关闭后，${scopeLabel(targets)}不再准备高像素预览。`,
      warn: '查看器会直接加载原图，放大瓦片也随之失效。',
      deleteLabel: `同时清理已存的高像素预览缓存${sizeText}`,
      note: '原图文件不受影响；重新开启后可切回「常驻」或「按需」。',
    }
    confirmKind.value = 'graph-disconnect'
    return
  }

  const wasAllOff = targets.every((l) => l.previewMode === 'off')
  void (async () => {
    await setPreviewModes(targets.map((l) => l.root), mode)
    if (wasAllOff && mode === 'eager') {
      graphOpError.value = ''
      graphRecCtx.value = {
        kind: 'preview',
        targets,
        title: `已切回「${PREVIEW_MODE_COPY.eager.label}」`,
        body: `已为${scopeLabel(targets)}重新开启高像素预览，是否马上补齐缺少的预览？`,
        note: '将在后台读取原图处理，可随时取消。',
        confirmText: '马上补齐',
      }
      confirmKind.value = 'graph-reconnect'
    }
  })()
}

async function doGraphDisconnect() {
  const ctx = graphDiscCtx.value
  if (!ctx) return
  graphOpBusy.value = true
  graphOpError.value = ''
  try {
    const roots = ctx.targets.map((l) => l.root)
    const keySet = new Set(roots.map((r) => r ?? ''))
    if (ctx.kind === 'preview') {
      await authJson('/api/libraries/preview-mode', 'PUT', { roots, mode: 'off' })
      libs.value = libs.value.map((l) => (keySet.has(keyOf(l)) ? { ...l, previewMode: 'off' } : l))
      if (graphDiscAlsoDelete.value) {
        let freed = 0
        let files = 0
        for (const r of roots) {
          const d = await authJson('/api/previews', 'DELETE', { root: r })
          freed += Number(d?.freedBytes ?? 0)
          files += Number(d?.deletedFiles ?? 0)
        }
        showRemoved(`已关闭高像素预览，并清理 ${files} 张缓存（腾出 ${formatBytes(freed)}）`)
      } else {
        showRemoved(`已关闭${scopeLabel(ctx.targets)}的高像素预览`)
      }
    } else if (ctx.kind === 'geocode') {
      await authJson('/api/libraries/feature-state', 'PUT', { roots, feature: 'geocode', disabled: true })
      libs.value = libs.value.map((l) =>
        keySet.has(keyOf(l)) ? { ...l, disabledFeatures: { ...l.disabledFeatures, geocode: true } } : l,
      )
      if (graphDiscAlsoDelete.value) {
        const d = await authJson('/api/libraries/geocode/clear-auto', 'POST', { roots })
        const cleared = Number(d?.clearedGroups ?? 0)
        const kept = Number(d?.keptSharedGroups ?? 0)
        showRemoved(
          kept > 0
            ? `已关闭自动查地名，并清掉 ${cleared} 个独有地点的自动地名（${kept} 个共用地点保留）`
            : `已关闭自动查地名，并清掉 ${cleared} 个地点的自动地名（手动地名保留）`,
        )
      } else {
        showRemoved(`已关闭${scopeLabel(ctx.targets)}的自动查地名`)
      }
    } else {
      await authJson('/api/libraries/feature-state', 'PUT', { roots, feature: ctx.kind, disabled: true })
      libs.value = libs.value.map((l) =>
        keySet.has(keyOf(l)) ? { ...l, disabledFeatures: { ...l.disabledFeatures, [ctx.kind]: true } } : l,
      )
      if (graphDiscAlsoDelete.value) {
        const delUrl =
          ctx.kind === 'mini-thumb' ? '/api/mini-thumbs'
          : ctx.kind === 'thumbhash' ? '/api/thumbhash'
          : '/api/heic'
        let freed = 0
        for (const r of roots) {
          const d = await authJson(delUrl, 'DELETE', { root: r })
          freed += Number(d?.freedBytes ?? 0)
        }
        showRemoved(`已关闭，并清理缓存腾出 ${formatBytes(freed)}`)
      } else {
        showRemoved(`已关闭${scopeLabel(ctx.targets)}的该项`)
      }
    }
    confirmKind.value = null
    void storage.load()
    void reloadList()
    if (cur.value) {
      void miniMaint.load(cur.value.root)
      void hashMaint.load(cur.value.root)
      void heicMaint.load(cur.value.root)
      void pvMaint.load(cur.value.root)
    }
  } catch (e: any) {
    graphOpError.value = e?.message || '操作失败'
  } finally {
    graphOpBusy.value = false
  }
}

async function askGraphReconnect(feature: FeatureKey, targets: LibraryInfo[]) {
  graphOpBusy.value = true
  graphOpError.value = ''
  try {
    const roots = targets.map((l) => l.root)
    const keySet = new Set(roots.map((r) => r ?? ''))
    await authJson('/api/libraries/feature-state', 'PUT', { roots, feature, disabled: false })
    libs.value = libs.value.map((l) =>
      keySet.has(keyOf(l)) ? { ...l, disabledFeatures: { ...l.disabledFeatures, [feature]: false } } : l,
    )
    const names: Record<FeatureKey, string> = {
      'mini-thumb': '迷你缩略图',
      thumbhash: '占位图',
      heic: 'HEIC 转换',
      geocode: '自动查地名',
    }
    graphRecCtx.value = {
      kind: feature,
      targets,
      title: `已重新开启「${names[feature]}」`,
      body: feature === 'geocode'
        ? `已恢复${scopeLabel(targets)}扫描后自动查地名，是否马上补全当前缺失的地名？`
        : `已重新开启${scopeLabel(targets)}的${names[feature]}，是否马上补齐缺的？`,
      note: feature === 'geocode' ? '将先估算地图服务 API 用量并请你确认。' : '将在后台排队运行，可随时取消；点「取消」仅保持开启。',
      confirmText: '马上补齐',
    }
    confirmKind.value = 'graph-reconnect'
  } catch (e: any) {
    showRemoved(`重新开启失败：${e?.message || e}`)
  } finally {
    graphOpBusy.value = false
  }
}

async function doGraphReconnectFill() {
  const ctx = graphRecCtx.value
  if (!ctx) return
  if (ctx.kind === 'geocode') {
    confirmKind.value = null
    if (ctx.targets.length === 1) {
      selKey.value = keyOf(ctx.targets[0])
      await askGeocode('fill')
    } else {
      // 批量模式：登记每个有缺失地点的图库
      for (const l of ctx.targets) {
        if (l.pendingGroups <= 0) continue
        try {
          const d = (await postJson('/api/libraries/geocode', { root: l.root, mode: 'fill' })) as { task?: TaskInfo }
          if (d.task) adoptTask(d.task)
        } catch { /* 单个跳过 */ }
      }
      showRemoved(`已将 ${ctx.targets.length} 个图库的补全地名任务加入队列`)
    }
    return
  }

  graphOpBusy.value = true
  graphOpError.value = ''
  try {
    const url =
      ctx.kind === 'preview' ? '/api/previews/backfill'
      : ctx.kind === 'mini-thumb' ? '/api/mini-thumbs/backfill'
      : ctx.kind === 'thumbhash' ? '/api/thumbhash/backfill'
      : '/api/heic/backfill'
    for (const l of ctx.targets) {
      try {
        const d = await authJson(url, 'POST', { root: l.root, mode: 'fill' })
        if (d?.task) adoptTask(d.task as TaskInfo)
      } catch (e: any) {
        if (e?.data?.task) adoptTask(e.data.task as TaskInfo)
      }
    }
    confirmKind.value = null
    showRemoved(`已将${scopeLabel(ctx.targets)}的补齐任务加入队列`)
  } catch (e: any) {
    graphOpError.value = e?.message || '启动补齐失败'
  } finally {
    graphOpBusy.value = false
  }
}
let removedTimer: ReturnType<typeof setTimeout> | null = null
function showRemoved(msg: string) {
  if (removedTimer) clearTimeout(removedTimer)
  removedMsg.value = msg
  removedTimer = setTimeout(dismissRemoved, 6000)
}
function dismissRemoved() {
  if (removedTimer) clearTimeout(removedTimer)
  removedTimer = null
  removedMsg.value = ''
}

async function doRemove() {
  const l = removeTarget.value
  if (!l) return
  removing.value = true
  removeError.value = ''
  try {
    const d = (await postJson('/api/libraries', { root: l.root }, 'DELETE')) as { removedPhotos: number }
    confirmKind.value = null
    removeTargetLib.value = null
    dirty.value = true
    geoDone.value = null
    geoError.value = ''
    selKey.value = null
    await load()
    showRemoved(`已移除 ${d.removedPhotos} 张照片记录`)
  } catch (e: any) {
    removeError.value = e?.message || '移除失败'
  } finally {
    removing.value = false
  }
}

async function doBatchRemove() {
  const targets = [...batchRemoveLibs.value]
  if (!targets.length) return
  removing.value = true
  removeError.value = ''
  let okCount = 0
  let totalPhotos = 0
  const failed: string[] = []
  try {
    for (const l of targets) {
      try {
        const d = (await postJson('/api/libraries', { root: l.root }, 'DELETE')) as { removedPhotos: number }
        okCount++
        totalPhotos += Number(d?.removedPhotos ?? 0)
      } catch (e: any) {
        failed.push(`${nameOf(l)}（${e?.message || '失败'}）`)
      }
    }
    if (okCount > 0) {
      dirty.value = true
      geoDone.value = null
      geoError.value = ''
      selKey.value = null
    }
    confirmKind.value = null
    exitEditLibs()
    await load()
    void storage.load()
    if (failed.length) {
      showRemoved(`已移除 ${okCount} 个图库（${totalPhotos} 张），失败：${failed.join('、')}`)
    } else {
      showRemoved(`已移除 ${okCount} 个图库（共 ${totalPhotos} 张照片记录，原图未动）`)
    }
  } catch (e: any) {
    removeError.value = e?.message || '移除失败'
  } finally {
    removing.value = false
  }
}

// 侧栏第二行状态文案
function itemStatus(l: LibraryInfo) {
  const t =
    scanTaskOf(l) ??
    taskOf('thumb', l) ??
    taskOf('heic', l) ??
    taskOf('preview', l) ??
    taskOf('mini-thumb', l) ??
    taskOf('thumbhash', l) ??
    geoTaskOf(l)
  if (!t) return ''
  const name =
    t.kind === 'scan' ? '扫描'
    : t.kind === 'thumb' ? '缩略图'
    : t.kind === 'heic' ? 'HEIC'
    : t.kind === 'preview' ? '预览'
    : t.kind === 'mini-thumb' ? '迷你缩略图'
    : t.kind === 'thumbhash' ? '占位图'
    : '查询地名'
  if (t.status === 'queued') return `${name}排队中`
  if (t.cancelling) return '正在停止…'
  if (t.kind === 'scan') {
    return t.total > 0 ? `正在扫描 · ${Math.floor((Math.min(t.processed, t.total) / t.total) * 100)}%` : '正在扫描'
  }
  return t.total > 0 ? `${name}中 ${Math.floor((Math.min(t.processed, t.total) / t.total) * 100)}%` : `${name}中…`
}

function openAdd() {
  cancelRelocate()
  exitSelect()
  exitEditLibs()
  rescanOpen.value = false
  batchOpen.value = false
  if (!adding.value) prevSelKey.value = selKey.value
  addStep.value = 'pick'
  addFolder.value = ''
  adding.value = true
}

function cancelAdd() {
  adding.value = false
  const back = prevSelKey.value
  if (back !== null && displayLibs.value.some((l) => sameRoot(l.root, back))) {
    selKey.value = back
  } else if (!selKey.value || !displayLibs.value.some((l) => sameRoot(l.root, selKey.value))) {
    selKey.value = displayLibs.value[0] ? keyOf(displayLibs.value[0]) : null
  }
}

function openRelocate(l: LibraryInfo) {
  if (l.root === null || relocateDisabled.value) return
  exitSelect()
  exitEditLibs()
  rescanOpen.value = false
  batchOpen.value = false
  adding.value = false
  relocateLib.value = l
  relocating.value = true
}

function cancelRelocate() {
  relocating.value = false
  relocateLib.value = null
}

async function onRelocated(r: RelocateCheck) {
  relocating.value = false
  relocateLib.value = null
  // 路径变了，页面里其他地方缓存的照片地址也要刷新：关闭图库窗口时整页重新加载
  dirty.value = true
  geoDone.value = null
  geoError.value = ''
  selKey.value = r.newRoot
  await load()
  void storage.load()
  void loadMaintSummary()
  showRemoved('已改到新位置，相册、封面都保留了')
}

function onAddScanStarted(t: TaskInfo, _folderPath: string) {
  adding.value = false
  batchOpen.value = false
  rescanOpen.value = false
  if (t.target !== null) {
    const existing = libs.value.find((l) => sameRoot(l.root, t.target))
    selKey.value = existing ? keyOf(existing) : t.target
  }
  scheduleReload(1000)
}

function openRescan() {
  rescanError.value = ''
  rescanThreads.value = threadCount.value
  rescanOpen.value = true
  void loadScanThreads().then(() => {
    if (rescanOpen.value) rescanThreads.value = threadCount.value
  })
  // 展开动画启动后平滑滚动外层详情容器，确保「扫描」行和展开内容同屏可见（UI.md §9.2）
  void nextTick(() => {
    const sc = detailScrollRef.value
    const wrap = rescanWrapRef.value
    if (!sc || !wrap) return
    const inner = wrap.querySelector<HTMLElement>('.lib-rescan-in')
    const estH = inner ? inner.offsetHeight + 16 : 140
    const scRect = sc.getBoundingClientRect()
    const wRect = wrap.getBoundingClientRect()
    const bottomNeed = (wRect.top - scRect.top) + estH + 24 - sc.clientHeight
    if (bottomNeed > 0) {
      smoothScrollTo(sc, sc.scrollTop + bottomNeed, 260)
    }
  })
}

function closeRescan() {
  rescanOpen.value = false
  rescanError.value = ''
}

async function startInlineRescan(l: LibraryInfo) {
  if (!l.root || rescanStarting.value) return
  rescanStarting.value = true
  rescanError.value = ''
  try {
    await saveScanThreads(rescanThreads.value).catch(() => { /* 保存失败不阻断扫描 */ })
    const res = await fetch('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderPath: l.root, threadCount: rescanThreads.value }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      if (res.status === 409 && data?.task) {
        adoptTask(data.task as TaskInfo)
        closeRescan()
        return
      }
      rescanError.value = String(data?.message || data?.error || '扫描失败')
      return
    }
    if (data?.task) adoptTask(data.task as TaskInfo)
    closeRescan()
    scheduleReload(1500)
  } catch (e: any) {
    rescanError.value = `扫描失败：${e?.message || '无法连接到服务器'}`
  } finally {
    rescanStarting.value = false
  }
}

async function startBatchScan() {
  const chosen = picked.value
  const targets = libs.value.filter((l) => updatable(l) && chosen.has(keyOf(l)))
  if (!targets.length) return
  exitSelect()

  await loadScanThreads()
  const threads = threadCount.value

  for (const l of targets) {
    try {
      const d = (await postJson('/api/scan', { folderPath: l.root, threadCount: threads })) as { task?: TaskInfo }
      if (d.task) adoptTask(d.task)
    } catch { /* 单个失败不影响其余 */ }
  }
}

function close() {
  adding.value = false
  cancelRelocate()
  rescanOpen.value = false
  exitSelect()
  exitEditLibs()
  if (dirty.value) {
    window.location.reload()
    return
  }
  emit('update:show', false)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !props.show || confirmKind.value) return
  if (adding.value) {
    if (addViewRef.value?.handleEscape()) return
    cancelAdd()
  } else if (relocating.value) {
    if (relocateViewRef.value?.handleEscape()) return
    cancelRelocate()
  } else if (rescanOpen.value) closeRescan()
  else if (editingLibs.value) exitEditLibs()
  else if (selecting.value) exitSelect()
  else if (batchOpen.value) batchOpen.value = false
  else close()
}

// 打开期间锁定背景页面滚动（与 #91 一致，同 SettingsDialog）
const containerRef = ref<HTMLElement>()
let unlockScroll: (() => void) | null = null
let lastFocus: HTMLElement | null = null
const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'])

function guardScrollKeys(e: KeyboardEvent) {
  if (!SCROLL_KEYS.has(e.key) || e.defaultPrevented) return
  const t = e.target
  if (t instanceof HTMLElement) {
    if (containerRef.value?.contains(t) || t.closest('[role="dialog"]')) return
    if (t.isContentEditable || t.closest('input, textarea, select, button, a[href]')) return
  }
  e.preventDefault()
}

function lockScroll() {
  if (unlockScroll) return
  unlockScroll = lockPageScroll()
  document.addEventListener('keydown', guardScrollKeys, true)
  lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  nextTick(() => containerRef.value?.focus({ preventScroll: true }))
}

function unlockScrollNow() {
  if (!unlockScroll) return
  unlockScroll()
  unlockScroll = null
  document.removeEventListener('keydown', guardScrollKeys, true)
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true })
  lastFocus = null
}

let reloadTimer: ReturnType<typeof setTimeout> | null = null
function scheduleReload(ms: number) {
  if (reloadTimer) return
  reloadTimer = setTimeout(async () => {
    reloadTimer = null
    if (!props.show) return
    await reloadList()
    if (activeTasks.value.some((t) => t.kind === 'scan' && t.status === 'running')) scheduleReload(4000)
  }, ms)
}
watch(
  () => activeTasks.value.some((t) => t.kind === 'scan' && t.status === 'running'),
  (on) => {
    if (on && props.show) scheduleReload(1500)
  },
)

const offFinished = onTaskFinished(async (t) => {
  if (!props.show) return
  if (t.kind === 'geocode') {
    geoKey.value = t.target ?? ''
    geoDone.value = t
    geoError.value = ''
  }
  await reloadList()
  if (t.kind === 'scan' && t.target && sameRoot(selKey.value, t.target) && !displayLibs.value.some((l) => sameRoot(l.root, t.target))) {
    selKey.value = displayLibs.value[0] ? keyOf(displayLibs.value[0]) : null
  }
})

watch(selKey, () => {
  closeRescan()
})

// 窗口内的视图变化：可见的未读结果消点，正常结果开始 6 秒倒计时
watch(
  [() => props.show, selKey, batchOpen, adding, relocating, () => libs.value.length],
  () => {
    if (!props.show) {
      taskResults.clearAll()
      return
    }
    taskResults.markVisibleSeen(currentViewState())
  },
)

// 某个图库开始了新任务（新出现的 task id）：清掉该图库留着的提示（含常驻警告）
const seenActiveIds = new Set<string>(activeTasks.value.map((t) => t.id))
watch(activeTasks, (list) => {
  for (const t of list) {
    if (seenActiveIds.has(t.id)) continue
    seenActiveIds.add(t.id)
    if (props.show && t.target) taskResults.clearForTarget(t.target)
  }
})

watch(
  () => props.show,
  (v) => {
    if (!v) {
      storage.stop()
      unlockScrollNow()
      adding.value = false
      cancelRelocate()
      rescanOpen.value = false
      return
    }
    lockScroll()
    storage.start()
    adding.value = false
    cancelRelocate()
    rescanOpen.value = false
    batchOpen.value = false
    exitSelect()
    exitEditLibs()
    selKey.value = null
    dirty.value = false
    confirmKind.value = null
    dismissRemoved()
    geoDone.value = null
    geoError.value = ''
    openError.value = ''
    void loadScanThreads()
    load().then(() => {
      if (activeTasks.value.some((t) => t.kind === 'scan' && t.status === 'running')) scheduleReload(4000)
    })
  },
  { immediate: true },
)

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  setTaskResultHandler((t, ft) => {
    if (!t.target) return false
    return taskResults.record({ taskId: t.id, target: t.target, text: ft.text, warn: ft.warn }, currentViewState())
  })
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  setTaskResultHandler(null)
  taskResults.clearAll()
  unlockScrollNow()
  offFinished()
  if (reloadTimer) clearTimeout(reloadTimer)
  if (openErrTimer) clearTimeout(openErrTimer)
  if (removedTimer) clearTimeout(removedTimer)
})
</script>

<style scoped>
.lib-overlay {
  position: fixed;
  inset: 0;
  z-index: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
  overscroll-behavior: contain;
}

.lib-container:focus {
  outline: none;
}

.lib-container {
  position: relative;
  --sd-base: #f1eee6;
  --sd-chrome-tint: transparent;
  --sd-chrome-line: #e2ddd1;
  --sd-chrome-text: var(--ui-text-muted);
  --sd-chrome-strong: var(--ui-text-highlighted);
  --sd-chrome-hover: #e4dfd3;
  --sd-chrome-field: #faf8f3;
  --sd-content: #faf8f3;

  display: flex;
  flex-direction: column;
  width: min(1140px, 94vw);
  height: min(820px, 92vh);
  overflow: hidden;
  border-radius: 16px;
  border: 1px solid #d6d0c3;
  background: var(--sd-base);
  color: var(--ui-text);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
}

:global(html.dark .lib-container) {
  --sd-base: #18181a;
  --sd-chrome-tint: transparent;
  --sd-chrome-line: rgba(255, 255, 255, 0.08);
  --sd-chrome-text: #a1a1a8;
  --sd-chrome-strong: #f4f4f5;
  --sd-chrome-hover: rgba(255, 255, 255, 0.1);
  --sd-chrome-field: rgba(255, 255, 255, 0.07);
  --sd-content: #1f1f22;
  border-color: var(--sd-chrome-line);
}

.lib-main {
  --ui-bg: #faf8f3;
  --ui-bg-accented: #ebe7dd;
  --ui-border: #e6e1d6;
  --ui-border-accented: #d6d0c3;
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--sd-content);
}

:global(html.dark .lib-main) {
  --ui-bg: #1f1f22;
  --ui-bg-accented: #2c2c30;
  --ui-border: #333337;
  --ui-border-accented: #3d3d42;
}

.lib-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  padding: 12px 14px 12px 24px;
  border-bottom: 1px solid var(--sd-chrome-line);
  background: var(--sd-chrome-tint);
}

.lib-top-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  font-weight: 400;
  color: var(--sd-chrome-strong);
}

.lib-top-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 视图切换分段滑块：两侧图标，选中侧由滑块托住（日间 / 夜间都跟顶栏同一套 chrome 配色） */
.lib-seg {
  position: relative;
  display: grid;
  grid-template-columns: 1fr 1fr;
  align-items: center;
  width: 72px;
  height: 30px;
  padding: 2px;
  box-sizing: border-box;
  border: 1px solid var(--sd-chrome-line);
  border-radius: 999px;
  background: transparent;
}

.lib-seg-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: calc(50% - 2px);
  height: calc(100% - 4px);
  border-radius: 999px;
  background: var(--sd-chrome-hover);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--sd-chrome-text) 40%, transparent);
  transition: transform 0.2s cubic-bezier(0.3, 0.7, 0.2, 1);
}

.lib-seg.graph .lib-seg-thumb {
  transform: translateX(100%);
}

.lib-seg-btn {
  position: relative;
  z-index: 1;
  display: grid;
  place-items: center;
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--sd-chrome-text);
  cursor: pointer;
  transition: color 0.2s ease;
}

.lib-seg-btn:hover,
.lib-seg-btn.on {
  color: var(--sd-chrome-strong);
}

.lib-seg-btn:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

html[data-motion='low'] .lib-link,
html[data-motion='low'] .lib-seg-thumb,
html[data-motion='low'] .lib-seg-btn {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .lib-seg-thumb,
  .lib-seg-btn {
    transition: none;
  }
}

.lib-close {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.lib-close:hover:not(:disabled) {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.lib-close:focus-visible,
.lib-item:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

.lib-layout {
  display: flex;
  flex: 1;
  min-height: 0;
}

.lib-side {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 272px;
  flex-shrink: 0;
  padding: 12px;
  border-right: 1px solid var(--sd-chrome-line);
  box-sizing: border-box;
}

.lib-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-shrink: 0;
}

.lib-side-head.selecting {
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 4px;
}

.lib-check-all,
.lib-batch-btns .act-btn {
  white-space: nowrap;
}

.lib-batch-btns {
  display: flex;
  gap: 2px;
  margin-left: auto;
}

.lib-batch-btns .act-btn {
  padding: 0 10px;
}

.lib-check-all {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: var(--sd-ctl-h);
  padding: 0 6px;
  border: 0;
  border-radius: var(--sd-r-ctl);
  background: transparent;
  color: var(--sd-chrome-text);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  cursor: pointer;
}

.lib-check-all:hover {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.lib-check-all:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

.lib-box {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border: 1.5px solid var(--sd-chrome-text);
  border-radius: 4px;
  color: var(--sd-base);
}

.lib-box.on {
  border-color: var(--sd-chrome-strong);
  background: var(--sd-chrome-strong);
}

.lib-side .act-btn:disabled,
.lib-main .act-btn:disabled {
  opacity: 0.45;
  cursor: default;
  pointer-events: none;
}

.lib-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
}

.lib-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  text-align: left;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;
}

.lib-item:hover {
  color: var(--sd-chrome-strong);
}

.lib-item.active {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.lib-item.is-off {
  opacity: 0.45;
  cursor: default;
}

.lib-item.is-picked {
  background: color-mix(in srgb, #dc3b42 10%, transparent);
  color: var(--sd-chrome-strong);
}

.lib-side-remove-btn {
  width: 100%;
  justify-content: center;
  height: 36px;
  font-size: var(--sd-fs-body);
}

.lib-thumb {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 8px;
  background: var(--sd-chrome-hover);
}

.lib-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.lib-thumb-ph {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border: 1.5px dashed color-mix(in srgb, var(--sd-chrome-text) 55%, transparent);
  background: transparent;
  color: var(--sd-chrome-text);
}

/* 已有图库「重新扫描」内联展开区 */
.lib-rescan {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.24s ease;
}

.lib-rescan.open {
  grid-template-rows: 1fr;
}

.lib-rescan-clip {
  overflow: hidden;
  min-height: 0;
}

.lib-rescan-in {
  margin: 8px 4px 4px 18px;
  padding: 12px 14px 10px;
  border: 1px solid var(--ui-border);
  border-radius: var(--sd-r-card);
  background: var(--sd-base);
}

.lib-rescan-btns {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 10px;
}

.lib-item-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.lib-item-name {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
}

.lib-item-name-text {
  overflow: hidden;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lib-item-dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--sd-warn);
}

.lib-item-sub {
  overflow: hidden;
  font-size: var(--sd-fs-cap);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lib-warn {
  color: var(--sd-warn);
}

.lib-add {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  height: 52px;
  margin-top: 4px;
  padding: 0;
  border: 1px dashed color-mix(in srgb, var(--sd-chrome-text) 50%, transparent);
  border-radius: 8px;
  background: transparent;
  color: var(--sd-chrome-text);
  cursor: pointer;
}

.lib-add:hover:not(:disabled) {
  border-color: var(--sd-chrome-strong);
  color: var(--sd-chrome-strong);
}

.lib-add:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

/* 左下角全部图库汇总 */
.lib-side-foot {
  display: flex;
  flex-shrink: 0;
  flex-direction: column;
  padding: 6px 0 0;
}

.lib-side-sum {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font: inherit;
  text-align: left;
  color: var(--sd-chrome-text);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.lib-side-sum:hover:not(:disabled),
.lib-side-sum.active {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.lib-side-sum:disabled {
  opacity: 0.5;
  cursor: default;
}

.lib-side-sum:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

.lib-side-line {
  font-size: var(--sd-fs-cap);
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
}

.lib-side-line2 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.lib-side-go {
  flex-shrink: 0;
  opacity: 0.7;
}

.lib-scroll {
  height: 100%;
  overflow-y: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  padding: 22px 36px 32px;
  box-sizing: border-box;
}

.lib-hint {
  margin: 0;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-muted);
}

.lib-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding-top: 80px;
}

.lib-state-title {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-section);
  color: var(--ui-text-highlighted);
}

.lib-head {
  display: flex;
  gap: 20px;
  align-items: flex-start;
}

.lib-collage {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 1fr 1fr;
  gap: 3px;
  width: 132px;
  height: 132px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 8px;
}

.lib-cell {
  overflow: hidden;
  background: var(--ui-bg-accented);
}

.lib-cell img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.lib-info {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
}

.lib-name {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-title);
  font-weight: 400;
  color: var(--ui-text-highlighted);
}

.lib-path {
  margin: 0;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
  word-break: break-all;
}

.lib-span {
  margin: 0;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-muted);
}

.lib-update {
  margin-top: 4px;
}

/* 离线提示：路径下面一块，说明原因并给出「重新指定位置」 */
.lib-offline {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin: 8px 0 2px;
  padding: 10px 12px;
  border-radius: var(--sd-r-ctl);
  background: var(--ui-bg-accented);
}

.lib-offline-text {
  margin: 0;
  font-size: var(--sd-fs-body);
  line-height: 1.5;
  color: var(--ui-text-muted);
}

/* 「更改位置…」：不显眼的链接样式，只在悬停和键盘聚焦时才强调 */
.lib-relocate-host {
  align-self: center;
  margin-left: 4px;
}

.lib-link {
  padding: 4px 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  font-family: var(--sd-font);
  font-size: var(--sd-fs-cap);
  cursor: pointer;
  transition: color 0.15s ease;
}

.lib-link:hover:not(:disabled) {
  color: var(--ui-text-highlighted);
  text-decoration: underline;
}

.lib-link:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lib-link:disabled {
  opacity: 0.5;
  cursor: default;
}

.lib-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  margin-top: 22px;
}

.lib-stat {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: var(--sd-r-card);
  background: var(--ui-bg-accented);
}

.lib-stat-label {
  position: relative;
  z-index: 1;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-stat-num {
  position: relative;
  z-index: 1;
  font-size: var(--sd-fs-section);
  color: var(--ui-text-highlighted);
}

.lib-stat-sub {
  position: relative;
  z-index: 1;
  min-height: 1.5em;
  font-size: var(--sd-fs-cap);
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.lib-group {
  margin-top: 36px;
}

.lib-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.lib-row-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lib-row-title {
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  color: var(--ui-text-highlighted);
}

.lib-row-desc {
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-btns,
.lib-row-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.lib-err {
  margin: 0;
  font-size: var(--sd-fs-cap);
  color: var(--sd-warn);
}

.lib-batch-wrap {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.lib-batch-banners {
  flex-shrink: 0;
  padding: 16px 28px 0;
}

.lib-batch-banners.is-graph {
  padding: 16px 36px 0;
}

.lib-batch-banners .lib-banner:last-child {
  margin-bottom: 0;
}

.lib-batch-wrap > .lib-batch-body {
  flex: 1;
  min-height: 0;
  height: auto;
}

.lib-banner {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 14px;
  padding: 8px 12px;
  border-radius: var(--sd-r-ctl);
  background: var(--ui-bg-accented);
  font-size: var(--sd-fs-body);
  line-height: 1.5;
  color: var(--ui-text-highlighted);
}

.lib-banner.warn {
  background: color-mix(in srgb, var(--sd-warn) 18%, var(--ui-bg));
  color: #5a3b16;
}

html.dark .lib-banner.warn {
  background: color-mix(in srgb, var(--sd-warn) 18%, var(--ui-bg));
  color: #f5d89e;
}

.lib-banner-x {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.lib-banner-x:hover {
  background: rgba(127, 127, 127, 0.18);
  color: var(--ui-text-highlighted);
}

.lib-banner-x:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lib-banner.warn .lib-banner-x {
  color: currentColor;
  opacity: 0.72;
}

.lib-banner.warn .lib-banner-x:hover {
  background: rgba(127, 127, 127, 0.16);
  color: currentColor;
  opacity: 1;
}

.lib-banner-fade-enter-active,
.lib-banner-fade-leave-active {
  transition: opacity 0.25s ease;
}

.lib-banner-fade-enter-from,
.lib-banner-fade-leave-to {
  opacity: 0;
}

html[data-motion='low'] .lib-banner-fade-enter-active,
html[data-motion='low'] .lib-banner-fade-leave-active {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .lib-banner-fade-enter-active,
  .lib-banner-fade-leave-active {
    transition: none;
  }
}

/* 确认框内容 */
.lib-container :deep(.lc-main) {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.lib-container :deep(.lc-big) {
  display: flex;
  align-items: baseline;
  gap: 6px;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-highlighted);
}

.lib-container :deep(.lc-num) {
  font-size: 28px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
}

.lib-container :deep(.lc-usage-title) {
  margin-bottom: 4px;
  font-size: var(--sd-fs-cap);
  color: var(--ui-text-muted);
}

.lib-container :deep(.lc-usage-row) {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: 16px;
  padding: 7px 0;
  border-top: 1px solid var(--ui-border);
  font-size: var(--sd-fs-body);
  color: var(--ui-text);
}

.lib-container :deep(.lc-usage-row:last-of-type) {
  border-bottom: 1px solid var(--ui-border);
}

.lib-container :deep(.lc-r) {
  min-width: 72px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.lib-container :deep(.lc-muted) {
  color: var(--ui-text-muted);
}

.lib-container :deep(.lc-warn),
.lib-container :deep(.lc-warn-note) {
  color: var(--sd-warn);
}

.lib-container :deep(.lc-warn-note) {
  margin-top: 6px;
  font-size: var(--sd-fs-cap);
}

.lib-container :deep(.lc-notes) {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: var(--sd-fs-cap);
  line-height: 1.7;
  color: var(--ui-text-muted);
}

.lib-container :deep(.lc-notes li) {
  position: relative;
  padding-left: 12px;
}

.lib-container :deep(.lc-notes li)::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0.8em;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}

.lib-container :deep(.lc-sub) {
  font-size: var(--sd-fs-cap);
}

.lib-container :deep(.lc-checks) {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 4px 0;
}

.lib-container :deep(.lc-check) {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--sd-fs-body);
  color: var(--ui-text-highlighted);
  cursor: pointer;
}

.lib-container :deep(.lc-check-top) {
  margin-top: 6px;
}

.lib-container :deep(.lc-row-static) {
  cursor: default;
}

.lib-container :deep(.lc-check .lc-muted) {
  margin-left: auto;
  font-size: var(--sd-fs-cap);
}

.lib-container :deep(.lc-rm-list) {
  display: flex;
  flex-direction: column;
  max-height: 200px;
  overflow-y: auto;
  scrollbar-gutter: stable;
  margin: 4px 0;
  border-top: 1px solid var(--ui-border);
  border-bottom: 1px solid var(--ui-border);
}

.lib-container :deep(.lc-rm-row) {
  display: grid;
  grid-template-columns: 1fr auto auto;
  align-items: center;
  gap: 12px;
  padding: 7px 2px;
  border-bottom: 1px solid var(--ui-border);
  font-size: var(--sd-fs-body);
}

.lib-container :deep(.lc-rm-row:last-child) {
  border-bottom: 0;
}

.lib-container :deep(.lc-rm-name) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ui-text-highlighted);
}

.lib-container :deep(.lc-rm-meta),
.lib-container :deep(.lc-rm-size) {
  font-size: var(--sd-fs-cap);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
  white-space: nowrap;
}

.lib-fade-enter-active,
.lib-fade-leave-active {
  transition: opacity 0.2s ease;
}

.lib-fade-enter-active .lib-container,
.lib-fade-leave-active .lib-container {
  transition: transform 0.2s ease;
}

.lib-fade-enter-from,
.lib-fade-leave-to {
  opacity: 0;
}

.lib-fade-enter-from .lib-container,
.lib-fade-leave-to .lib-container {
  transform: scale(0.96) translateY(8px);
}

@media (max-width: 640px) {
  .lib-top {
    padding: 8px 10px 8px 16px;
  }

  .lib-layout {
    flex-direction: column;
  }

  .lib-side {
    width: auto;
    max-height: 40%;
    border-right: 0;
    border-bottom: 1px solid var(--sd-chrome-line);
  }

  .lib-scroll {
    padding: 16px 16px 20px;
  }

  .lib-head {
    flex-direction: column;
  }

  .lib-stats {
    grid-template-columns: 1fr 1fr;
  }

  .lib-row {
    flex-wrap: wrap;
  }
}

:global(html[data-motion='low'] .lib-fade-enter-active),
:global(html[data-motion='low'] .lib-fade-leave-active),
:global(html[data-motion='low'] .lib-fade-enter-active .lib-container),
:global(html[data-motion='low'] .lib-fade-leave-active .lib-container),
:global(html[data-motion='low'] .lib-item),
:global(html[data-motion='low'] .lib-close),
:global(html[data-motion='low'] .lib-side-sum),
:global(html[data-motion='low'] .lib-rescan) {
  transition: none;
}
</style>

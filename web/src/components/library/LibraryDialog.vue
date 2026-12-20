<template>
  <Teleport to="body">
    <Transition name="lib-fade">
      <div v-if="show" class="settings-dialog lib-overlay" @click.self="close">
        <div class="lib-container" role="dialog" aria-modal="true" aria-label="图库">
          <header class="lib-top">
            <h2 class="lib-top-title">图库</h2>
            <button type="button" class="lib-close" aria-label="关闭图库" @click="close">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                stroke-linecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </header>

          <div class="lib-layout">
            <aside class="lib-side">
              <div class="lib-side-head" :class="{ selecting }">
                <template v-if="selecting">
                  <!-- 全选：全部勾选 / 部分勾选（横线）/ 未勾选 -->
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
                      @click="startBatch">扫描 {{ picked.size }} 个</button>
                  </div>
                </template>
                <button v-else type="button" class="act-btn quiet" :disabled="!canUpdateAll"
                  @click="enterSelect">批量重新扫描</button>
              </div>

              <nav class="lib-list" aria-label="图库列表">
                <button v-for="l in libs" :key="keyOf(l)" type="button" class="lib-item"
                  :class="{ active: keyOf(l) === selKey, 'is-off': selecting && !updatable(l) }"
                  :aria-current="!selecting && keyOf(l) === selKey ? 'true' : undefined"
                  :role="selecting ? 'checkbox' : undefined"
                  :aria-checked="selecting ? (picked.has(keyOf(l)) ? 'true' : 'false') : undefined"
                  :aria-disabled="selecting && !updatable(l) ? 'true' : undefined"
                  v-tooltip="selecting ? updateTitle(l) : ''" @click="onItemClick(l)">
                  <span v-if="selecting" class="lib-box" :class="{ on: picked.has(keyOf(l)) }" aria-hidden="true">
                    <svg v-if="picked.has(keyOf(l))" viewBox="0 0 16 16" width="12" height="12" fill="none"
                      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path
                        d="M3.5 8.5l3 3 6-6.5" /></svg>
                  </span>
                  <span class="lib-thumb">
                    <img v-if="l.covers[0]" :src="l.covers[0].thumbnailUrl" alt="" loading="lazy" />
                  </span>
                  <span class="lib-item-text">
                    <span class="lib-item-name">{{ nameOf(l) }}</span>
                    <span class="lib-item-sub">
                      <template v-if="itemStatus(l)">{{ itemStatus(l) }}</template>
                      <template v-else>
                        {{ l.photoCount }} 张 · {{ formatSize(l.totalSize) }}
                        <span v-if="l.root !== null && !l.online" class="lib-warn"> 离线</span>
                      </template>
                    </span>
                  </span>
                </button>
                <button v-if="libs.length && !selecting" type="button" class="lib-add"
                  aria-label="添加图库" @click="openScan('')">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"
                    stroke-linecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
              </nav>

              <!-- 全部图库的汇总：固定在侧栏底部，不随列表滚动；勾选模式下照常显示。
                   点汇总往上展开缓存分项：展开的内容占列表下方的空白，列表自己滚动 -->
              <div v-if="libs.length" class="lib-side-foot">
                <div id="lib-side-detail" class="lib-side-detail" :class="{ open: sideOpen }" :aria-hidden="!sideOpen">
                  <div class="lib-side-detail-in">
                    <template v-if="allCache.state === 'ready'">
                      <div v-for="r in allCache.rows" :key="r.name" class="lib-side-row">
                        <span>{{ r.name }}</span>
                        <span>{{ r.text }}</span>
                      </div>
                    </template>
                  </div>
                </div>
                <button type="button" class="lib-side-sum" :disabled="allCache.state !== 'ready'"
                  :aria-expanded="allCache.state === 'ready' ? sideOpen : undefined" aria-controls="lib-side-detail"
                  :aria-label="sideLabel" @click="sideOpen = !sideOpen">
                  <span class="lib-side-line">{{ libs.length }} 个图库 · {{ allPhotos }} 张</span>
                  <span class="lib-side-line">{{ formatSize(allOriginals) }} ·
                    <template v-if="allCache.state === 'ready'">缓存 {{ formatBytes(allCache.bytes) }}</template>
                    <template v-else>{{ allCache.text }}</template>
                    <svg v-if="allCache.state === 'ready'" class="lib-chev lib-side-chev" :class="{ open: sideOpen }"
                      viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4"
                      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
                  </span>
                </button>
              </div>
            </aside>

            <section class="lib-main">
              <div class="lib-scroll">
                <p v-if="loading" class="lib-hint">加载中…</p>
                <div v-else-if="error" class="lib-state">
                  <p class="lib-hint">{{ error }}</p>
                  <button type="button" class="act-btn" @click="load">重试</button>
                </div>
                <div v-else-if="!libs.length" class="lib-state">
                  <p v-if="removedMsg" class="lib-banner" role="status"><span>{{ removedMsg }}</span>
                    <button type="button" class="lib-banner-x" aria-label="关闭提示" @click="dismissRemoved">
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                        stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button></p>
                  <p class="lib-state-title">还没有图库</p>
                  <button type="button" class="act-btn" @click="openScan('')">添加图库</button>
                </div>

                <template v-else-if="cur">
                  <p v-if="removedMsg" class="lib-banner" role="status"><span>{{ removedMsg }}</span>
                    <button type="button" class="lib-banner-x" aria-label="关闭提示" @click="dismissRemoved">
                      <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"
                        stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button></p>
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
                      <div class="lib-btns">
                        <!-- 不能点的按钮收不到悬停事件，原因提示挂在外面一层 span 上 -->
                        <span class="tip-host" v-tooltip="openTitle(cur)">
                          <button type="button" class="act-btn lib-update" :disabled="openDisabled(cur)"
                            @click="openFolder(cur)">打开文件夹</button>
                        </span>
                      </div>
                      <p v-if="openError" class="lib-err">{{ openError }}</p>
                    </div>
                  </div>

                  <div class="lib-stats">
                    <div class="lib-stat">
                      <span class="lib-stat-label">照片</span>
                      <span class="lib-stat-num">{{ cur.photoCount }}</span>
                    </div>
                    <!-- 「空间」卡片：有缓存数据时整张可点，翻到背面看缓存分项；两面叠在同一格里，高度取较高的一面，翻转不会改变卡片高度 -->
                    <button type="button" class="lib-stat lib-flip" :class="{ flipped: cardFlipped }"
                      :disabled="curCache.state !== 'ready'"
                      :aria-expanded="curCache.state === 'ready' ? cardFlipped : undefined" :aria-label="cardLabel"
                      @click="cardFlipped = !cardFlipped">
                      <span class="lib-flip-inner">
                        <span class="lib-flip-face lib-flip-front" :aria-hidden="cardFlipped">
                          <span class="lib-stat-label">空间</span>
                          <span class="lib-stat-num">{{ formatSize(cur.totalSize) }}</span>
                          <span class="lib-stat-sub">
                            <template v-if="curCache.state === 'ready'">另有缓存 {{ formatBytes(curCache.bytes) }}
                              <svg class="lib-chev" viewBox="0 0 24 24" width="11" height="11" fill="none"
                                stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"
                                aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                            </template>
                            <template v-else>{{ curCache.text }}</template>
                          </span>
                        </span>
                        <span class="lib-flip-face lib-flip-back" :aria-hidden="!cardFlipped">
                          <span class="lib-stat-label lib-flip-title">
                            <svg class="lib-chev" viewBox="0 0 24 24" width="11" height="11" fill="none"
                              stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"
                              aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
                            缓存明细
                          </span>
                          <template v-if="curCache.state === 'ready'">
                            <span v-for="r in curCache.rows" :key="r.name" class="lib-flip-row">
                              <span>{{ r.name }}</span>
                              <span>{{ r.text }}</span>
                            </span>
                          </template>
                        </span>
                      </span>
                    </button>
                    <div class="lib-stat">
                      <WaterStat tone="water" :ratio="cur.photoCount ? cur.gpsCount / cur.photoCount : 0"
                        :replay-key="selKey" />
                      <span class="lib-stat-label">带 GPS</span>
                      <span class="lib-stat-num">{{ gpsPercent(cur) }}%</span>
                    </div>
                    <div class="lib-stat">
                      <WaterStat tone="amber" :ratio="cur.photoCount ? cur.editedCount / cur.photoCount : 0"
                        :replay-key="selKey" />
                      <span class="lib-stat-label">成片</span>
                      <span class="lib-stat-num">{{ cur.editedCount }}</span>
                    </div>
                  </div>

                  <div class="lib-group">
                    <h4 class="lib-group-title">维护</h4>
                    <div class="lib-op">
                      <div class="lib-row">
                        <div class="lib-row-text">
                          <span class="lib-row-title">扫描</span>
                          <span class="lib-row-desc">重新读取文件夹：新照片会加入，已删除的会清理掉</span>
                        </div>
                        <div class="lib-row-btns">
                          <span class="tip-host" v-tooltip="updateTitle(cur)">
                            <button type="button" class="act-btn" :disabled="updateDisabled(cur)"
                              @click="openScan(cur.root ?? '')">重新扫描</button>
                          </span>
                        </div>
                      </div>
                      <LibraryTaskBar v-if="scanTaskOf(cur)" :task="scanTaskOf(cur)!" />
                    </div>
                    <div class="lib-op">
                    <div class="lib-row">
                      <div class="lib-row-text">
                        <span class="lib-row-title">地理编码<HelpTip
                            :text="['按照片的 GPS 坐标向地图服务查询地名', '补全缺失：只查询还没有地名的地点', '全部重新请求：重新查询所有地点，手动填写的地名不受影响']" /></span>
                        <span v-if="cur.gpsCount === 0" class="lib-row-desc">没有带 GPS 的照片</span>
                        <!-- 查询进行中：不显示“都已有地名”这类旧统计，进度见下面的进度条，做完后再刷新统计 -->
                        <span v-else-if="geoTaskOf(cur)" class="lib-row-desc">{{ geoRunningDesc(geoTaskOf(cur)!) }}</span>
                        <span v-else-if="cur.pendingGroups === 0" class="lib-row-desc lib-state-line">
                          <svg class="lib-ico ok" viewBox="0 0 24 24" width="14" height="14" fill="none"
                            stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
                            aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                          {{ cur.placeGroups }} 个地点都已有地名
                        </span>
                        <span v-else class="lib-row-desc lib-state-line">
                          <span class="lib-dot" aria-hidden="true"></span>
                          {{ cur.placeGroups }} 个地点，{{ cur.pendingGroups }} 个还没有地名
                        </span>
                      </div>
                      <div class="lib-row-btns">
                        <span class="tip-host" v-tooltip="fillTitle(cur)">
                          <button type="button" class="act-btn" :disabled="fillDisabled(cur)"
                            @click="askGeocode('fill')">{{ estimating === 'fill' ? '估算中…' : '补全缺失' }}</button>
                        </span>
                        <span class="tip-host" v-tooltip="refreshTitle(cur)">
                          <button type="button" class="act-btn" :disabled="refreshDisabled(cur)"
                            @click="askGeocode('refresh')">{{ estimating === 'refresh' ? '估算中…' : '全部重新请求' }}</button>
                        </span>
                      </div>
                    </div>
                    <!-- 地名任务（原来的「正在查询地名」状态栏）并入统一的任务进度条 -->
                    <LibraryTaskBar v-if="geoTaskOf(cur)" :task="geoTaskOf(cur)!" />
                    <div v-else-if="geoShown(cur)" class="lib-geo" :class="{ 'is-error': !!geoError }">
                      <div class="lib-geo-main">
                        <svg v-if="geoBar.icon === 'ok'" class="lib-ico ok" viewBox="0 0 24 24" width="16"
                          height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"
                          stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                        <svg v-else-if="geoBar.icon === 'warn'" class="lib-ico warn" viewBox="0 0 24 24" width="16"
                          height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"
                          stroke-linejoin="round" aria-hidden="true"><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17v.5" /></svg>
                        <svg v-else class="lib-ico" viewBox="0 0 24 24" width="16" height="16" fill="none"
                          stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                          <circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8v.5" /></svg>
                        <span class="lib-geo-text">{{ geoBar.text }}</span>
                        <button type="button" class="lib-geo-x" aria-label="关闭提示" @click="dismissGeo">
                          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor"
                            stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                        </button>
                      </div>
                    </div>
                    </div>
                    <div class="lib-op">
                      <div class="lib-row">
                        <div class="lib-row-text">
                          <span class="lib-row-title">高像素图片预览<HelpTip
                              :text="['给高像素图片（约 1250 万像素以上）另存一份屏幕大小的预览，打开查看器时先显示它，放大时再加载原图。', '新扫描的照片扫描时就会生成；这里给这个图库已有的照片补生成，会读取原图，要花一阵，随时可以停止，下次接着做']" /></span>
                          <span v-if="pvError" class="lib-row-desc lib-err-text">{{ pvError }}</span>
                          <span v-else-if="pv.task.value" class="lib-row-desc">{{ previewDesc }}</span>
                          <span v-else-if="!pv.status.value" class="lib-row-desc">&nbsp;</span>
                          <span v-else-if="pv.status.value.eligible === 0" class="lib-row-desc">没有高像素图片</span>
                          <span v-else-if="pv.status.value.pending === 0" class="lib-row-desc lib-state-line">
                            <svg class="lib-ico ok" viewBox="0 0 24 24" width="14" height="14" fill="none"
                              stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
                              aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                            {{ pv.status.value.eligible }} 张高像素图片都有预览，占用 {{ formatSize(pv.status.value.bytes) }}
                          </span>
                          <span v-else class="lib-row-desc lib-state-line">
                            <span class="lib-dot" aria-hidden="true"></span>
                            {{ previewDesc }}
                          </span>
                        </div>
                        <div v-if="!pv.task.value && pv.status.value && pv.status.value.pending > 0" class="lib-row-btns">
                          <span class="tip-host" v-tooltip="pvTitle(cur)">
                            <button type="button" class="act-btn" :disabled="pvDisabled(cur)"
                              @click="pv.start()">{{ pv.status.value.done > 0 ? '继续生成' : '生成预览' }}</button>
                          </span>
                        </div>
                      </div>
                      <LibraryTaskBar v-if="pv.task.value" :task="pv.task.value" />
                    </div>
                    <div class="lib-op">
                      <div class="lib-row">
                        <div class="lib-row-text">
                          <span class="lib-row-title">缩略图占位图<HelpTip
                              :text="['从已有的缩略图生成极小的模糊占位图（thumbhash），用于相册内页加载过渡和查看器背景。', '新扫描的照片会自动生成；旧照片补算不读取原图，随时可以停止，下次接着做']" /></span>
                          <span v-if="thError" class="lib-row-desc lib-err-text">{{ thError }}</span>
                          <span v-else-if="th.task.value" class="lib-row-desc">{{ thumbhashDesc }}</span>
                          <span v-else-if="!th.status.value" class="lib-row-desc">&nbsp;</span>
                          <span v-else-if="th.status.value.total === 0" class="lib-row-desc">没有照片</span>
                          <span v-else-if="th.status.value.pending === 0 && th.status.value.missing === 0" class="lib-row-desc lib-state-line">
                            <svg class="lib-ico ok" viewBox="0 0 24 24" width="14" height="14" fill="none"
                              stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
                              aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                            {{ th.status.value.done }} 张照片都已有占位图
                          </span>
                          <span v-else-if="th.status.value.pending === 0" class="lib-row-desc">
                            已有 {{ th.status.value.done }} 张，{{ th.status.value.missing }} 张缺少缩略图文件
                          </span>
                          <span v-else class="lib-row-desc lib-state-line">
                            <span class="lib-dot" aria-hidden="true"></span>
                            {{ thumbhashDesc }}
                          </span>
                        </div>
                        <div v-if="!th.task.value && th.status.value && th.status.value.pending > 0" class="lib-row-btns">
                          <button type="button" class="act-btn" :disabled="thDisabled"
                            @click="th.start()">{{ th.status.value.done > 0 ? '继续补算' : '补算占位图' }}</button>
                        </div>
                      </div>
                      <LibraryTaskBar v-if="th.task.value" :task="th.task.value" />
                    </div>
                    <div class="lib-op">
                      <div class="lib-row">
                        <div class="lib-row-text">
                          <span class="lib-row-title">迷你缩略图<HelpTip
                              :text="['从已有的缩略图生成长边 160px 的迷你缩略图，供相册内页全貌视图快速加载，放大后自动切换回高清缩略图。', '新扫描的照片会自动生成；旧照片补生成不读取原图，随时可以停止，下次接着做']" /></span>
                          <span v-if="mtError" class="lib-row-desc lib-err-text">{{ mtError }}</span>
                          <span v-else-if="mt.task.value" class="lib-row-desc">{{ miniThumbDesc }}</span>
                          <span v-else-if="!mt.status.value" class="lib-row-desc">&nbsp;</span>
                          <span v-else-if="mt.status.value.total === 0" class="lib-row-desc">没有照片</span>
                          <span v-else-if="mt.status.value.pending === 0 && mt.status.value.missing === 0" class="lib-row-desc lib-state-line">
                            <svg class="lib-ico ok" viewBox="0 0 24 24" width="14" height="14" fill="none"
                              stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"
                              aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                            {{ mt.status.value.done }} 张照片都有迷你缩略图，占用 {{ formatBytes(mt.status.value.bytes) }}
                          </span>
                          <span v-else-if="mt.status.value.pending === 0" class="lib-row-desc">
                            已有 {{ mt.status.value.done }} 张，{{ mt.status.value.missing }} 张缺少缩略图文件
                          </span>
                          <span v-else class="lib-row-desc lib-state-line">
                            <span class="lib-dot" aria-hidden="true"></span>
                            {{ miniThumbDesc }}
                          </span>
                        </div>
                        <div v-if="!mt.task.value && mt.status.value && mt.status.value.pending > 0" class="lib-row-btns">
                          <button type="button" class="act-btn" :disabled="mtDisabled"
                            @click="mt.start()">{{ mt.status.value.done > 0 ? '继续生成' : '生成迷你缩略图' }}</button>
                        </div>
                      </div>
                      <LibraryTaskBar v-if="mt.task.value" :task="mt.task.value" />
                    </div>
                  </div>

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

          <LibraryConfirm :show="confirmKind === 'remove'" title="移除图库" confirm-text="移除" danger :busy="removing"
            :error="removeError" @confirm="doRemove" @cancel="confirmKind = null">
            <template v-if="cur">
              <p>将移除「{{ nameOf(cur) }}」的 {{ cur.photoCount }} 张照片记录，以及它们的缩略图和预览图。</p>
              <p class="lc-sub">原图文件不会被删除。之后重新添加这个文件夹可以恢复照片，但手动填写的地名和成片标记需要重做。</p>
            </template>
          </LibraryConfirm>
        </div>
      </div>
    </Transition>
  </Teleport>

  <ScanModal v-model:show="scanOpen" :initial-path="scanPath" @started="onScanStarted" />
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ScanModal from '../ScanModal.vue'
import LibraryConfirm from './LibraryConfirm.vue'
import HelpTip from '../settings/HelpTip.vue'
import WaterStat from './WaterStat.vue'
import LibraryTaskBar from './LibraryTaskBar.vue'
import { usePreviewBackfill } from '../../composables/previews'
import { useThumbhashBackfill } from '../../composables/thumbhash'
import { useMiniThumbBackfill } from '../../composables/miniThumbs'
import { useLibraryStorage, emptyParts, type StorageBucket, type StorageParts } from '../../composables/libraryStorage'
import { adoptTask, isActive, onTaskFinished, useTasks, type TaskInfo } from '../../composables/tasks'
import '../settings/settings.css'

type LibraryInfo = {
  root: string | null
  name: string | null
  online: boolean
  photoCount: number
  totalSize: number
  dateFrom: string | null
  dateTo: string | null
  gpsCount: number
  namedCount: number
  editedCount: number
  placeGroups: number
  pendingGroups: number
  covers: { id: string; thumbnailUrl: string }[]
}

const props = defineProps<{ show: boolean; initialRoot?: string }>()
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

const libs = ref<LibraryInfo[]>([])
const loading = ref(false)
const error = ref('')
// null = 还没选；'' 是「未归属」的键
const selKey = ref<string | null>(null)

const scanOpen = ref(false)
const scanPath = ref('')

// 批量扫描的勾选模式：列表项显示复选框，picked 为已勾选图库的键
const selecting = ref(false)
const picked = ref<Set<string>>(new Set())

type GeocodeMode = 'fill' | 'refresh'
type Estimate = {
  totalGroups: number
  pendingGroups: number
  targetGroups: number
  sharedGroups: number
  calls: { provider: string; sku: string; calls: number; remaining: number; limit: number }[]
}
// 打开文件夹
const openError = ref('')
let openErrTimer: ReturnType<typeof setTimeout> | null = null

// 后台任务（扫描、查询地名、预览补生成）的状态来自全局任务列表，这里只按图库挑出各自的任务
const { tasks, activeTasks, etaSec } = useTasks()
const scanTaskOf = (l: LibraryInfo) =>
  activeTasks.value.find((t) => t.kind === 'scan' && t.target === l.root) ?? null
const pvTaskOf = (l: LibraryInfo) =>
  activeTasks.value.find((t) => t.kind === 'preview' && t.target === l.root) ?? null
const geoTaskOf = (l: LibraryInfo) =>
  activeTasks.value.find((t) => t.kind === 'geocode' && t.target === l.root) ?? null
// 有排队或运行中的扫描 / 地名任务时，移除图库会被服务器拒绝
const blockingTask = computed(() => activeTasks.value.some((t) => t.kind === 'scan' || t.kind === 'geocode'))

// 地名任务
const estimating = ref<GeocodeMode | null>(null)
const estimate = ref<Estimate | null>(null)
const geoMode = ref<GeocodeMode>('fill')
const geoError = ref('')
// 地名任务结束后的结果（供提示条显示）
const geoDone = ref<TaskInfo | null>(null)
// 当前地名提示属于哪个图库（'' 为未归属）
const geoKey = ref<string | null>(null)

// 确认框与移除
const confirmKind = ref<'geocode' | 'remove' | null>(null)
const removing = ref(false)
const removeError = ref('')
const removedMsg = ref('')

// 高像素图片预览补生成：按当前选中的图库读取状态和开始；进度条是统一的任务进度条
const pvRoot = computed<string | null | undefined>(() => (props.show && cur.value ? cur.value.root : undefined))
const pv = usePreviewBackfill(pvRoot)
const th = useThumbhashBackfill(pvRoot)
const mt = useMiniThumbBackfill(pvRoot)
const mtError = computed(() => mt.error.value || (mt.failed.value ? `上次生成失败：${mt.failed.value.error ?? '未知错误'}` : ''))
const mtDisabled = computed(() => mt.busy.value || selecting.value)
const miniThumbDesc = computed(() => {
  const t = mt.task.value
  if (t) return t.status === 'queued' ? '排队等待生成' : t.total > 0 ? `本次生成 ${t.total} 张` : '正在统计待生成照片'
  const s = mt.status.value
  if (!s) return ''
  const extra = s.missing > 0 ? `（另有 ${s.missing} 张缺少缩略图文件）` : ''
  return `${s.pending} 张照片还没有迷你缩略图${extra}`
})
const thError = computed(() => th.error.value || (th.failed.value ? `上次补算失败：${th.failed.value.error ?? '未知错误'}` : ''))
const thDisabled = computed(() => th.busy.value || selecting.value)
const thumbhashDesc = computed(() => {
  const t = th.task.value
  if (t) return t.status === 'queued' ? '排队等待补算' : t.total > 0 ? `本次补算 ${t.total} 张` : '正在统计待补算照片'
  const s = th.status.value
  if (!s) return ''
  const extra = s.missing > 0 ? `（另有 ${s.missing} 张缺少缩略图文件）` : ''
  return `${s.pending} 张照片还没有占位图${extra}`
})
const pvError = computed(() => pv.error.value || (pv.failed.value ? `上次生成失败：${pv.failed.value.error ?? '未知错误'}` : ''))
const pvDisabled = (l: LibraryInfo) => pv.busy.value || selecting.value || (l.root !== null && !l.online)
const pvTitle = (l: LibraryInfo) => (l.root !== null && !l.online ? '文件夹当前无法访问' : '')
const previewDesc = computed(() => {
  // 运行中不显示开始前的旧统计，只说本次要做多少；做完后任务结束时会刷新统计
  const t = pv.task.value
  if (t) return t.status === 'queued' ? '排队等待生成' : t.total > 0 ? `本次生成 ${t.total} 张` : '正在统计需要生成的高像素图片'
  const s = pv.status.value
  if (!s) return ''
  const have = s.done > 0 ? `已有 ${s.done} 张，占用 ${formatSize(s.bytes)}` : ''
  return `${s.pending} 张高像素图片还没有预览${have ? `（${have}）` : ''}`
})

// 地名任务进行中的说明（同上：不显示开始前的旧统计）
const geoRunningDesc = (t: TaskInfo) => (t.status === 'queued' ? '排队等待查询' : t.total > 0 ? `本次查询 ${t.total} 个地点` : '正在统计需要查询的地点')

// 缓存（缩略图 + HEIC 转换 + 高像素图片预览）：由服务器后台统计、缓存，统计前显示「统计缓存中…」，更新后自动刷新
const storage = useLibraryStorage(computed(() => props.show))
type CacheRow = { name: string; text: string }
type CacheView =
  | { state: 'wait'; text: string }
  | { state: 'ready'; bytes: number; rows: CacheRow[] }
const sumBytes = (p: StorageParts) => p.thumbs.bytes + p.miniThumbs.bytes + p.previews.bytes + p.screenPreviews.bytes
// 分项：没有的项写「—」，不写 0 B
function cacheRows(p: StorageParts): CacheRow[] {
  const f = (name: string, b: StorageBucket): CacheRow => ({ name, text: b.bytes > 0 ? formatBytes(b.bytes) : '—' })
  return [f('缩略图', p.thumbs), f('迷你缩略图', p.miniThumbs), f('HEIC 转换', p.previews), f('高像素图片预览', p.screenPreviews)]
}
const waitText = computed(() => (storage.failed.value ? '缓存读取失败' : '统计缓存中…'))
// 当前图库
const curCache = computed<CacheView>(() => {
  const snap = storage.snapshot.value
  const l = cur.value
  if (!snap || !l) return { state: 'wait', text: waitText.value }
  const p = snap.libraries.find((x) => x.root === l.root) ?? emptyParts()
  const bytes = sumBytes(p)
  if (bytes === 0) return { state: 'wait', text: '无缓存' }
  return { state: 'ready', bytes, rows: cacheRows(p) }
})
// 全部图库：各图库加不属于任何图库的残留文件，等于三个缓存目录在硬盘上的实际大小
const allPhotos = computed(() => libs.value.reduce((n, x) => n + x.photoCount, 0))
const allOriginals = computed(() => libs.value.reduce((n, x) => n + x.totalSize, 0))
const allCache = computed<CacheView>(() => {
  const snap = storage.snapshot.value
  if (!snap) return { state: 'wait', text: waitText.value }
  const bytes = sumBytes(snap.total)
  if (bytes === 0) return { state: 'wait', text: '无缓存' }
  // 没有对应照片的残留文件已计入上面的缓存总数，和其他分项一样占一行（有这种文件时才出现）
  const rows = cacheRows(snap.total)
  const o = snap.other
  if (o.thumbs.files + o.miniThumbs.files + o.previews.files + o.screenPreviews.files > 0) rows.push({ name: '无对应照片', text: formatBytes(sumBytes(o)) })
  return { state: 'ready', bytes, rows }
})

// 移除成功后置位，关闭对话框时刷新页面
const dirty = ref(false)

const removeDisabled = computed(() => blockingTask.value || removing.value || selecting.value)
const removeTitle = computed(() => (blockingTask.value ? '有扫描或地名任务在进行，结束后才能移除' : ''))
const geoTitle = computed(() => (geoMode.value === 'fill' ? '补全缺失的地名' : '全部重新请求地名'))
const geoBody = computed(() =>
  geoMode.value === 'fill'
    ? '还没有地名，将逐个向地图服务查询。'
    : '将全部重新查询，已有的自动地名会被新结果替换。',
)
const PROVIDERS: Record<string, string> = { amap: '高德', mapbox: 'Mapbox', google: 'Google' }
const SKUS: Record<string, string> = { regeo: '逆地理', geocode: '地理编码', nearby_pro: '周边地点' }
const providerName = (p: string) => PROVIDERS[p] ?? p
const skuName = (s: string) => SKUS[s] ?? s

// 错误信息优先取响应 JSON 里的 error 字段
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

const keyOf = (l: LibraryInfo) => l.root ?? ''
const nameOf = (l: LibraryInfo) => (l.root === null ? '未归属' : l.name || l.root)
const cur = computed(() => libs.value.find((l) => keyOf(l) === selKey.value) ?? null)

// 「空间」卡片翻面、侧栏汇总展开：切换图库或缓存数据没了就收回
const cardFlipped = ref(false)
const sideOpen = ref(false)
watch(selKey, () => (cardFlipped.value = false))
watch(curCache, (c) => { if (c.state !== 'ready') cardFlipped.value = false })
watch(allCache, (c) => { if (c.state !== 'ready') sideOpen.value = false })
const cardLabel = computed(() => {
  const c = curCache.value
  const sp = cur.value ? formatSize(cur.value.totalSize) : ''
  if (c.state !== 'ready') return `空间 ${sp}，${c.text}`
  return cardFlipped.value
    ? `缓存明细：${c.rows.map((r) => `${r.name} ${r.text}`).join('，')}。点击返回`
    : `空间 ${sp}，另有缓存 ${formatBytes(c.bytes)}，查看缓存明细`
})
const sideLabel = computed(() => {
  const c = allCache.value
  const head = `${libs.value.length} 个图库，${allPhotos.value} 张，原图 ${formatSize(allOriginals.value)}`
  return c.state === 'ready' ? `${head}，缓存 ${formatBytes(c.bytes)}，${sideOpen.value ? '收起' : '查看'}缓存明细` : `${head}，${c.text}`
})
const updatable = (l: LibraryInfo) => l.root !== null && l.online && !scanTaskOf(l)
const canUpdateAll = computed(() => libs.value.some(updatable))
const updatableKeys = computed(() => libs.value.filter(updatable).map(keyOf))
const allPicked = computed(() => updatableKeys.value.length > 0 && picked.value.size === updatableKeys.value.length)
const somePicked = computed(() => picked.value.size > 0 && !allPicked.value)

function enterSelect() {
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

// 勾选模式下点击列表项是切换勾选（不可扫描的忽略），否则是切换详情
function onItemClick(l: LibraryInfo) {
  if (!selecting.value) {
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

async function load() {
  loading.value = true
  error.value = ''
  try {
    const res = await fetch('/api/libraries')
    if (!res.ok) throw new Error(`请求失败（${res.status}）`)
    const data = (await res.json()) as { libraries: LibraryInfo[] }
    libs.value = data.libraries ?? []
    if (!libs.value.some((l) => keyOf(l) === selKey.value)) {
      const want = props.initialRoot
      const hit = want !== undefined ? libs.value.find((l) => keyOf(l) === want) : undefined
      selKey.value = hit ? keyOf(hit) : libs.value[0] ? keyOf(libs.value[0]) : null
    }
  } catch (e: any) {
    error.value = e?.message || '加载图库失败'
  } finally {
    loading.value = false
  }
}

function formatSize(bytes: number) {
  const mb = bytes / 1024 / 1024
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(1)} MB`
}

// 比 formatSize 多一档 KB / B，统计小目录（几个文件）时不显示成 0.0 MB
function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return formatSize(bytes)
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${bytes} B`
}

const ym = (iso: string) => iso.slice(0, 7)

function spanText(l: LibraryInfo) {
  if (!l.dateFrom && !l.dateTo) return '无拍摄时间'
  const a = ym((l.dateFrom || l.dateTo)!)
  const b = ym((l.dateTo || l.dateFrom)!)
  return a === b ? a : `${a} 至 ${b}`
}

// 保留一位小数并向下取：只有全部带 GPS 才显示 100%，有但不足 0.1% 时显示 <0.1；末尾的 .0 去掉
function gpsPercent(l: LibraryInfo) {
  if (!l.photoCount || !l.gpsCount) return '0'
  // 先乘后除，避免 0.29 * 1000 = 289.99… 这类浮点误差被向下取成少 0.1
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

// 地理编码按钮：离线或没有 GPS 照片时禁用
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

// 「地理编码」行下方是否有反馈条（任务运行中由任务进度条显示，这里只显示结果和错误）
function geoShown(l: LibraryInfo) {
  return !!(geoError.value || geoDone.value) && keyOf(l) === geoKey.value
}

// 反馈条内容
const geoBar = computed(() => {
  if (geoError.value) return { icon: 'warn', text: geoError.value }
  const d = geoDone.value
  if (!d) return { icon: 'info', text: '' }
  if (d.status === 'failed') return { icon: 'warn', text: `查询出错：${d.error ?? '未知错误'}` }
  const r = d.result ?? {}
  const done = Number(r.done ?? 0)
  const failed = Number(r.failed ?? 0)
  if (d.status === 'cancelled') return { icon: 'info', text: `已停止，已查询 ${done} 个地点` }
  let t = `已查询 ${done} 个地点`
  if (failed > 0) t += `，${failed} 个失败`
  if (r.quotaExceeded) t += '。额度用完，剩余的地点没有查询'
  return { icon: failed > 0 ? 'warn' : 'ok', text: t }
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
      // 兜底：列表数据过期，重新加载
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

// 只刷新列表数据，保持选中项
async function reloadList() {
  try {
    const res = await fetch('/api/libraries')
    if (res.ok) libs.value = ((await res.json()) as { libraries: LibraryInfo[] }).libraries ?? []
  } catch { /* 保持旧数据 */ }
}

function askRemove() {
  removeError.value = ''
  confirmKind.value = 'remove'
}

// 移除结果的提示条：几秒后自动消失，也可以点叉号关掉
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
  const l = cur.value
  if (!l) return
  removing.value = true
  removeError.value = ''
  try {
    const d = (await postJson('/api/libraries', { root: l.root }, 'DELETE')) as { removedPhotos: number }
    confirmKind.value = null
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

// 列表项第二行：这个图库有任务时显示任务状态，否则显示照片数和大小
function itemStatus(l: LibraryInfo) {
  const t = scanTaskOf(l) ?? pvTaskOf(l) ?? geoTaskOf(l)
  if (!t) return ''
  const name = t.kind === 'scan' ? '扫描' : t.kind === 'preview' ? '生成预览' : '查询地名'
  if (t.status === 'queued') return `${name}排队中`
  if (t.cancelling) return '正在停止…'
  return t.total > 0 ? `${name}中 ${Math.floor((Math.min(t.processed, t.total) / t.total) * 100)}%` : `${name}中…`
}

function openScan(path: string) {
  scanPath.value = path
  scanOpen.value = true
}

// 扫描任务已登记，扫描框已关闭；稍后列表里会出现这个图库（第一批照片写入后）
function onScanStarted(t: TaskInfo) {
  scheduleReload(1500)
  if (t.target !== null) selKey.value = libs.value.some((l) => l.root === t.target) ? t.target : selKey.value
}

// 勾选的图库全部登记成扫描任务，服务器按顺序逐个跑；各行显示各自的进度
async function startBatch() {
  const chosen = picked.value
  const targets = libs.value.filter((l) => updatable(l) && chosen.has(keyOf(l)))
  if (!targets.length) return
  exitSelect()

  let threads = 4
  try {
    const r = await fetch('/api/scan/cpu-info')
    if (r.ok) threads = (await r.json()).physicalCores || 4
  } catch { /* 取不到用默认值 */ }

  for (const l of targets) {
    try {
      const d = (await postJson('/api/scan', { folderPath: l.root, threadCount: threads })) as { task?: TaskInfo }
      if (d.task) adoptTask(d.task)
    } catch {
      /* 这一个登记失败（比如路径已不存在）不影响其余的 */
    }
  }
}

function close() {
  exitSelect()
  if (dirty.value) {
    // 移除过图库：刷新页面，让地图和相册拿到最新数据
    window.location.reload()
    return
  }
  emit('update:show', false)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !props.show || scanOpen.value || confirmKind.value) return
  // 勾选模式下 Esc 只退出勾选，不关闭对话框
  if (selecting.value) exitSelect()
  else close()
}

// 有扫描在跑时，每隔几秒刷新一次列表（新图库出现、照片数和封面跟着变）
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

// 任务结束（含取消和失败）：刷新列表统计；地名任务把结果留在提示条里
const offFinished = onTaskFinished((t) => {
  if (!props.show) return
  if (t.kind === 'geocode') {
    geoKey.value = t.target ?? ''
    geoDone.value = t
    geoError.value = ''
  }
  void reloadList()
})

watch(
  () => props.show,
  (v) => {
    if (!v) {
      storage.stop()
      return
    }
    storage.start()
    cardFlipped.value = false
    sideOpen.value = false
    exitSelect()
    selKey.value = null
    dirty.value = false
    confirmKind.value = null
    dismissRemoved()
    geoDone.value = null
    geoError.value = ''
    openError.value = ''
    load().then(() => {
      if (activeTasks.value.some((t) => t.kind === 'scan' && t.status === 'running')) scheduleReload(4000)
    })
  },
  { immediate: true },
)

onMounted(() => document.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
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
  /* 高于设置按钮（500），低于扫描模态框（1000） */
  z-index: 900;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
}

/* 配色与设置对话框一致 */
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
  width: min(1120px, 94vw);
  height: min(800px, 92vh);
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

.lib-close {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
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

.lib-close:disabled {
  opacity: 0.4;
  cursor: default;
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
  justify-content: flex-end;
  flex-shrink: 0;
}

/* 勾选模式：同一行，左「全选」右按钮；窄屏放不下时按钮折到下一行并靠右 */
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

/* 实心主按钮（与确认框一致） */
.lib-side .act-btn.primary {
  border: 0;
  background: var(--sd-chrome-strong);
  color: var(--sd-base);
}

.lib-side .act-btn.primary:hover:not(:disabled) {
  background: var(--sd-chrome-strong);
  color: var(--sd-base);
  opacity: 0.88;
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
  transition: background-color 0.2s ease, color 0.2s ease;
}

.lib-check-all:hover {
  background: var(--sd-chrome-hover);
  color: var(--sd-chrome-strong);
}

.lib-check-all:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

/* 复选框：未选为描边方框，选中填色并画对勾 / 横线 */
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
  transition: background-color 0.2s ease, border-color 0.2s ease;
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

/* 勾选模式下不可勾选的图库（未归属 / 离线） */
.lib-item.is-off {
  opacity: 0.45;
  cursor: default;
}

.lib-item.is-off:hover {
  color: var(--sd-chrome-text);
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

.lib-item-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.lib-item-name {
  overflow: hidden;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-name);
  text-overflow: ellipsis;
  white-space: nowrap;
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

/* 列表末尾的虚线「添加图库」格 */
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
  transition: border-color 0.2s ease, color 0.2s ease;
}

.lib-add:hover:not(:disabled) {
  border-color: var(--sd-chrome-strong);
  color: var(--sd-chrome-strong);
}

.lib-add:disabled {
  opacity: 0.45;
  cursor: default;
}

.lib-add:focus-visible {
  outline: 2px solid var(--sd-chrome-text);
  outline-offset: 1px;
}

.lib-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  background: var(--sd-content);
}

.lib-scroll {
  height: 100%;
  overflow-y: auto;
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

/* 文字压在水位底纹之上 */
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

/* 分组：靠留白和小号次要色标题分开，行与行之间的细线只在组内，每组最后一行不画线 */
.lib-group {
  margin-top: 36px;
}

.lib-group-title {
  margin: 0 0 8px;
  font-family: var(--sd-font);
  font-size: var(--sd-fs-body);
  font-weight: 600;
  letter-spacing: 0.07em;
  color: var(--ui-text-muted);
}

/* 卡片里的缓存小字：始终占一行，统计前后高度不变 */
.lib-stat-sub {
  position: relative;
  z-index: 1;
  min-height: 1.5em;
  font-size: var(--sd-fs-cap);
  line-height: 1.5;
  color: var(--ui-text-muted);
}

/* 小箭头：和文字同色，悬停时跟着变亮 */
.lib-chev {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: -1px;
  margin-left: 2px;
}

/* 「空间」卡片：整张可点，翻到背面看缓存分项。正反面叠在同一格，卡片高度恒为较高的一面 */
.lib-flip {
  display: block;
  width: 100%;
  border: 0;
  font: inherit;
  text-align: left;
  color: inherit;
  perspective: 700px;
  cursor: pointer;
  transition: background-color 0.2s ease;
}

.lib-flip:disabled {
  cursor: default;
}

.lib-flip:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-bg-accented) 55%, var(--ui-bg));
}

html.dark .lib-flip:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ui-bg-accented) 88%, #fff);
}

.lib-flip:hover:not(:disabled) .lib-chev {
  color: var(--ui-text-highlighted);
}

.lib-flip:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 2px;
}

.lib-flip-inner {
  display: grid;
  transform-style: preserve-3d;
  transition: transform 0.4s ease;
}

.lib-flip.flipped .lib-flip-inner {
  transform: rotateY(180deg);
}

.lib-flip-face {
  display: flex;
  flex-direction: column;
  gap: 4px;
  grid-area: 1 / 1;
  backface-visibility: hidden;
}

.lib-flip-back {
  gap: 0;
  transform: rotateY(180deg);
}

.lib-flip-title {
  margin-bottom: 3px;
}

.lib-flip-row {
  position: relative;
  z-index: 1;
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: var(--sd-fs-cap);
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-highlighted);
}

.lib-flip-row > :first-child {
  color: var(--ui-text-muted);
}

/* 低动效：不做 3D 翻转，正反面淡入淡出 */
html[data-motion='low'] .lib-flip-inner,
html[data-motion='low'] .lib-flip.flipped .lib-flip-inner {
  transform: none;
  transition: none;
}

html[data-motion='low'] .lib-flip-face {
  backface-visibility: visible;
  transition: opacity 0.2s ease;
}

html[data-motion='low'] .lib-flip-back {
  transform: none;
  opacity: 0;
}

html[data-motion='low'] .lib-flip.flipped .lib-flip-back {
  opacity: 1;
}

html[data-motion='low'] .lib-flip.flipped .lib-flip-front {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .lib-flip-inner,
  .lib-flip.flipped .lib-flip-inner {
    transform: none;
    transition: none;
  }

  .lib-flip-face {
    backface-visibility: visible;
    transition: opacity 0.2s ease;
  }

  .lib-flip-back {
    transform: none;
    opacity: 0;
  }

  .lib-flip.flipped .lib-flip-back {
    opacity: 1;
  }

  .lib-flip.flipped .lib-flip-front {
    opacity: 0;
  }
}

/* 侧栏底部的全部图库汇总：和列表之间靠留白，不画线 */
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
  padding: 4px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font: inherit;
  text-align: left;
  color: var(--sd-chrome-text);
  cursor: pointer;
}

.lib-side-sum:disabled {
  cursor: default;
}

.lib-side-sum:hover:not(:disabled) {
  color: var(--sd-chrome-strong);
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

.lib-side-chev {
  transition: transform 0.25s ease;
}

.lib-side-chev.open {
  transform: rotate(180deg);
}

/* 展开的分项：高度 0 → 内容高度，向上顶开列表（列表自己缩短、滚动） */
.lib-side-detail {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 0.25s ease;
}

.lib-side-detail.open {
  grid-template-rows: 1fr;
}

.lib-side-detail-in {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  padding: 0 8px;
  overflow: hidden;
  font-size: var(--sd-fs-cap);
  line-height: 1.5;
  font-variant-numeric: tabular-nums;
  color: var(--sd-chrome-text);
}

.lib-side-detail.open .lib-side-detail-in {
  padding-bottom: 6px;
}

.lib-side-row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.lib-side-row > :last-child {
  color: var(--sd-chrome-strong);
}

html[data-motion='low'] .lib-side-detail,
html[data-motion='low'] .lib-side-chev,
html[data-motion='low'] .lib-flip {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .lib-side-detail,
  .lib-side-chev,
  .lib-flip {
    transition: none;
  }
}

/* 维护操作：每项一行，进度条跟在自己这一行下面，互不挤占；行与行之间只靠留白分开，不画线 */
.lib-op + .lib-op {
  margin-top: 24px;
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

.lib-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0 0 14px;
  padding: 8px 12px;
  border-radius: var(--sd-r-ctl);
  background: var(--ui-bg-accented);
  font-size: var(--sd-fs-body);
  color: var(--ui-text-highlighted);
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
  background: var(--ui-bg-elevated, rgba(127, 127, 127, 0.18));
  color: var(--ui-text-highlighted);
}

.lib-banner-x:focus-visible {
  outline: 2px solid var(--ui-text-muted);
  outline-offset: 1px;
}

.lib-err-text {
  color: var(--sd-warn);
}

.lib-state-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.lib-ico {
  flex-shrink: 0;
  color: var(--ui-text-muted);
}

.lib-ico.ok {
  color: var(--sd-ok);
}

.lib-ico.warn {
  color: var(--sd-warn);
}

.lib-dot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--sd-warn);
}

/* 反馈条：进度 / 结果 / 错误 */
.lib-geo {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--ui-bg-accented);
}

.lib-geo-main {
  display: flex;
  align-items: center;
  gap: 8px;
}

.lib-geo-text {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--sd-fs-body);
  color: var(--ui-text);
}

.lib-geo.is-error .lib-geo-text {
  color: var(--ui-error, #e5484d);
}

.lib-geo-count {
  font-size: var(--sd-fs-body);
  font-variant-numeric: tabular-nums;
  color: var(--ui-text-muted);
}

.lib-geo-x {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--ui-text-muted);
  cursor: pointer;
}

.lib-geo-x:hover {
  color: var(--ui-text-highlighted);
}

.lib-spin {
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  flex-shrink: 0;
  margin: 1px;
  border: 2px solid var(--ui-border-accented);
  border-top-color: var(--ui-text-highlighted);
  border-radius: 50%;
  animation: lib-spin 0.8s linear infinite;
}

@keyframes lib-spin {
  to { transform: rotate(360deg); }
}

.lib-geo-bar {
  height: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: var(--ui-border-accented);
}

.lib-geo-fill {
  height: 100%;
  border-radius: 2px;
  background: var(--sd-ok);
  transition: width 0.4s ease;
}

/* 确认框内容（插槽内容，需 :deep） */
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

/* 进出场 */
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

/* 窄屏：侧栏变为顶部 */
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

/* 低动效：无动画 */
:global(html[data-motion='low'] .lib-fade-enter-active),
:global(html[data-motion='low'] .lib-fade-leave-active),
:global(html[data-motion='low'] .lib-fade-enter-active .lib-container),
:global(html[data-motion='low'] .lib-fade-leave-active .lib-container),
:global(html[data-motion='low'] .lib-item),
:global(html[data-motion='low'] .lib-box),
:global(html[data-motion='low'] .lib-check-all),
:global(html[data-motion='low'] .lib-close),
:global(html[data-motion='low'] .lib-add),
:global(html[data-motion='low'] .lib-geo-fill) {
  transition: none;
}
:global(html[data-motion='low'] .lib-spin) {
  animation: none;
}
</style>

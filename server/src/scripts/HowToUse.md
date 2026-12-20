cd server
pnpm run update-aspect-ratio

## 重新生成所有缩略图（不重新扫描、不触发地理编码）

缩略图尺寸/质量调整后，用此脚本就地重生成并更新数据库中的 `thumbnailUrl`（带 `?v=` 版本）、`thumbnailHash`（平均色）、`thumbhash`（占位编码）以及 `data/mini-thumbs` 下的 160px WebP 迷你缩略图和 `miniThumbnailKey` / `miniThumbnailUrl`：

```
cd server
pnpm run regen-thumbs
```

## 补算缩略图占位图（thumbhash）与补生成迷你缩略图（160px WebP）

旧数据库升级后，后端启动执行 `prepareDB()` 会自动补齐可空列 `photos.thumbhash`、`photos.miniThumbnailKey`、`photos.miniThumbnailUrl`，无需重置数据库；现有的平均色字段 `thumbnailHash` 保留不动。这些新字段会随 `/api/photos` 一并返回，迷你缩略图通过 `/mini-thumb/*` 访问（URL 带 `?v=` 内容版本，`immutable` 长缓存）。

新扫描的照片会在生成 460px 缩略图时顺手算好这两项。旧照片只需补算一次，**两种任务都只读取已有的 460px 缩略图，不读原图**，且都接入统一的后台任务列表（与扫描、预览共用读硬盘车道，可随时取消、已完成的保留、下次续跑；缺少 460px 缩略图文件的照片计入 `missing` 并跳过）。

**界面入口**：齿轮菜单 →「图库」→ 选中图库 →「维护」→「缩略图占位图」或「迷你缩略图」。

**接口**（`POST .../backfill` 需要令牌 `X-PhotoMap-Token`，请求体可带 `{ "root": "<图库路径>" }` 或 `{ "root": null }` 只处理未归属，不传则处理全库；`GET .../status` 支持可选查询参数 `?root=`；取消统一用 `POST /api/tasks/:id/cancel`）：

```
GET  /api/thumbhash/status        查看占位图补算状态（total / done / pending / missing / running）
POST /api/thumbhash/backfill      启动占位图补算任务（kind=thumbhash）
GET  /api/mini-thumbs/status      查看迷你缩略图状态（total / done / pending / missing / bytes / running）
POST /api/mini-thumbs/backfill    启动迷你缩略图补生成任务（kind=mini-thumb）
```

说明：任务结束后，已打开的界面会自动重新读取照片列表；迷你缩略图任务运行中和结束后还会自动刷新图库缓存占用统计。

## 补生成高像素图片预览（查看器用）

像素很多的照片（约 1250 万像素以上，长边缩到 2880，宽幅 3840，规则见 `docs/library.md`「高像素图片预览」）在查看器里显示预先缩好的屏幕大小预览，存在 `data/screen-previews`；新扫描的照片扫描时就会生成，已有的照片用此脚本补。可中断（Ctrl+C），再运行从没做的接着做；带数字只做这么多张（试跑）。脚本直接读写数据库，不经过服务器。服务器运行时更建议在界面里做：齿轮菜单 →「图库」→ 选中图库 →「维护」→「高像素图片预览」，按图库生成，进度在齿轮和该行里看，可随时取消；也可以用接口 `GET /api/previews/status` 查看进度（可带 `root` 只看某个图库）、`POST /api/previews/backfill` 开始（需要令牌，可带 `root`；不带则全库），开始后是一个后台任务，取消用 `POST /api/tasks/:id/cancel`。下面的脚本只适合服务器没运行时给全库补，它不出现在界面的任务列表里：

```
cd server
pnpm run backfill-previews        # 全部
pnpm run backfill-previews 200    # 只做 200 张
```

## 放大瓦片的接口（查看器放大用）

查看器放大到比高像素图片预览更清晰时，向服务器按视口请求 512×512 的瓦片，规则、内存和取舍见 `docs/library.md`「放大瓦片」。三个接口都挂在 `/api/photos/:id/` 下，只对有高像素图片预览的照片可用：

```
GET    /api/photos/:id/tiles            准备整图，返回尺寸
GET    /api/photos/:id/tile?l=&x=&y=    取一块瓦片
DELETE /api/photos/:id/tiles            释放内存里的整图
```

- `GET .../tiles`：把原图完整解码一次放进服务器内存（已经在内存里就直接返回），返回 `{ width, height, tileSize, maxLevel }`。`width`、`height` 是按显示方向（EXIF 方向已转正）的整图像素，`tileSize` 固定 512，`maxLevel` 最大 5。查看器在照片上停留约 1 秒，或放大前调用它，让第一次放大不用等；整个服务器同一时间只留一张整图，请求另一张会先丢掉旧的。
- `GET .../tile?l=&x=&y=`：从内存整图裁一块，返回 `image/jpeg`（质量 90，已转成 sRGB）。`l` 是缩小倍数的 2 的幂次（0 为原图 1:1，1 为缩小一半，最大 `maxLevel`），`x`、`y` 是该级别下的块序号，从 0 起；第 `l` 级的一块覆盖原图 `512·2^l` 个像素见方，右边和下边多取一个输出像素与邻块重叠。整图还没在内存里时先解码再裁（解码约零点几秒）。每块现裁，不落盘，响应 `Cache-Control: no-store`。请求断开时还没开始裁的会放弃。
- `DELETE .../tiles`：释放这张照片的整图，返回 `{ released }`（真正释放了为 `true`；没有、或内存里是另一张都是 `false`，也算成功）。查看器换张、关闭时调用。不调用也没关系：整图闲置 60 秒自动释放。
- 错误：`404` 照片不存在、这张照片不需要瓦片（没有高像素图片预览，直接用原图）、原图文件不存在、块坐标或级别超出图片范围；`413` 图片超过 2 亿像素，不做；`500` 原图解码失败。查看器遇到 `.../tiles` 失败，或连续几块失败，就改为整张加载原图。
- 内存：整图按 3 字节每像素，6600 万像素约 200MB。

## 查看各图库的缓存占用（缩略图 / 迷你缩略图 / HEIC 转换 / 高像素图片预览）

界面里在图库对话框的「空间」卡片（点击翻面）和列表底部的汇总（点击展开）里看，口径和显示见 `docs/library.md`「缓存占用」。也可以直接读接口：

```
GET /api/libraries/storage
```

返回 `{ computing, snapshot }`，只读后台统计好的内存缓存，不等硬盘，所以随时可调：

- `computing`：是否正在（重新）统计。`snapshot` 为 `null` 表示还没有结果（服务器刚启动、第一次统计未完成），此时调用会触发一次后台统计。
- `snapshot.computedAt`：这份结果的统计时间。
- `snapshot.libraries[]`：每个有缓存文件的图库一项，`root` 是图库路径（未归属为 `null`），另有 `thumbs`、`miniThumbs`（160px 迷你缩略图）、`previews`（HEIC 转换）、`screenPreviews`（高像素图片预览）四项，各为 `{ files, bytes }`（真实文件数和字节数）。没有缓存文件的图库不在列表里，按 0 处理。
- `snapshot.other`：没有任何照片对应的文件，同样四项。
- `snapshot.total`：各图库加 `other`，等于四个目录（`data/thumbs`、`data/mini-thumbs`、`data/previews`、`data/screen-previews`）在硬盘上的实际大小。
- 原图大小不在这里，来自 `GET /api/libraries` 每个图库的 `totalSize`（数据库里记的文件大小）。

何时重算：移除图库、重置数据库之后；扫描、预览生成或迷你缩略图生成任务结束（含取消、失败）之后；这三类任务运行中每 8 秒一次；读取时缓存超过 60 秒也会在后台刷新。变化在 0.8 秒内合并成一次，统计过程中旧结果照常返回。

每次统计完成，服务器经全局事件通道 `/ws/events` 广播 `{ "type": "storage-changed" }`，界面收到后重新读取；断线重连后界面会再读一次。

## 列出相册里被手动移出的照片，以及放回

界面里在相册内页的「已移出 N 张」，命令行是 `photomap album show <id> --removed`，规则和取舍见 `docs/albums.md` 第 9 节「内页：已移出的照片」。也可以直接读接口（只读）：

```
GET /api/albums/:id/removed?limit=&offset=&order=
```

返回 `{ total, photos }`，`photos` 是和相册照片列表一样的照片简要信息，另加两项：

- `removedAt`：移出时间（ISO 字符串）。早期的记录没有时间，为 `null`。
- `matchesFilter`：清掉这张的移出记录后，按相册**当前**筛选条件会不会被自动收进来。没有筛选条件的相册恒为 `false`。

`limit` / `offset` / `order` 同 `GET /api/albums/:id/photos`：按拍摄时间排，`order=desc` 倒序，没有拍摄时间的排最后。`total` 只数库里还存在的照片，所以可能小于相册概览里的 `manualRemovedCount`（后者数的是记录，包含照片已不在库里的）。相册不存在返回 `404`。

**为什么单独开这个接口，而不用 `POST /api/albums/:id/preview`**：`preview` 走的是成员规则，被手动移出的照片在成员规则里排除在外，永远被算作“不是成员”，回答不了“清掉记录后会不会回来”；而把这个判断放进列表本身，界面就不用再多发一次请求。已有的预览接口也因此不用改。

放回没有专用接口，用已有的两个，按相册有没有筛选条件（相册概览里的 `filter` 是不是空）选：

```
POST /api/albums/:id/photos/reset   { ids }   有筛选条件：清掉移出记录，是否回来由条件决定，返回 { reset }
POST /api/albums/:id/photos         { ids }   没有筛选条件：重新手动加入，一定回来
```

对没有筛选条件的相册调 `reset` 只会清掉记录，照片不会回来（它的成员只认手动加入）。两个都是写接口，和其他改相册的接口一样要带访问令牌（见 `docs/albums.md` 第 11 节「令牌与安全」），成功后会向全局事件通道广播相册变化，打开着的相册墙、内页和「已移出」面板会自动刷新。

## 补全“编辑痕迹”线索字段（software / creatorTool / xmpHistory 等）

为已扫描的照片重新读取并写入这些原始线索列，可重复运行（每次覆盖）；新扫描的照片会自动填充，旧数据库启动时会自动补列：

```
cd server
pnpm run backfill-edit-signals
```

## 补全“连拍 / 包围曝光”线索并重新分组

为已扫描的照片重新读取连拍模式、序号、快门计数、机身序列号、Apple 连拍标识、Canon 包围信息等原始线索列，然后重新计算连拍 / 包围曝光分组（见 `docs/photo-sequences.md`）。可重复运行（每次覆盖）；新扫描的照片会自动填充线索，每次扫描结束后也会自动重新分组：

```
cd server
pnpm run backfill-sequence-signals
```

## 补全“拍摄参数”（曝光补偿 / 曝光模式 / 测光 / 白平衡 / 闪光灯 / 对焦距离 / 防抖 / 相机风格）

为已扫描的照片重新读取这些拍摄参数，合并写入 exif JSON（只补这几个字段，不动其他字段；读不到任何拍摄参数的照片保持不变），在查看器右侧「拍摄参数」里显示。可重复运行（每次覆盖这几个字段）；新扫描的照片会自动填充。图库所在磁盘未连接时，该盘的照片会被跳过并提示“文件不存在”：

```
cd server
pnpm run backfill-shooting-info
```

## 重新计算连拍 / 包围曝光分组

纯数据库计算（不读文件），根据已有的线索列重算分组；每次扫描结束与移除图库后也会自动执行：

```
cd server
pnpm run recompute-sequence-groups
```

## 重新判定“修过的作品”（isEdited / editReasons / originalPhotoId）

纯数据库计算（不读文件），根据已有的编辑线索列和“成片文件夹”设置重算；每次扫描结束与修改成片文件夹设置时也会自动执行：

```
cd server
pnpm run recompute-edit-detection
```

## 地点命名（place_groups / locationName）

把相邻拍摄的照片归成地点组，每组请求一次地理编码（国内用高德，其他地区用 Mapbox 取区域名 + Google Places Nearby 取景点），把结果写回 photos 的 country / city / locationName。需要 `server/.env` 里有 `AMAP_KEY`、`MAPBOX_TOKEN` 和 `GOOGLE_MAPS_KEYS`（格式 `账号标签:key,账号标签:key`，同账号可多个 key；可选 `AMAP_SECRET`）；这些密钥也可以在应用的「设置 → API」里保存（界面保存的优先于 `.env`）。手动改过的地名（单张 / 整组）永远不会被覆盖；新扫描的照片会自动分组并在后台补请求，通常不必手动运行：

```
cd server
pnpm run backfill-places              # 分组 + 只请求尚未编码的组
pnpm run backfill-places --force   # 所有组重新请求
pnpm run backfill-places --overseas   # 只对海外组强制重新请求（旧 OSM 组改写为 Google），国内组不动
pnpm run backfill-places --recompute   # 不发请求，只用已存候选按当前规则重算自动地名
```

远处 3 公里内的知名景点不在回填里请求，而是在查看器编辑区点“查找远处的知名景点”时按需获取（存在组上，只请求一次）。

## 查看外部 API 用量与剩余额度

每次高德 / Mapbox / Google 请求前都会计数（按账号限额，库里只存 key 指纹）。额度用完时不再发请求，回填会停止、后台自动重试也会停止。限额默认值可在 `.env` 里用 `GOOGLE_NEARBY_PRO_LIMIT`（月）、`AMAP_REGEO_DAILY_LIMIT` / `AMAP_AROUND_DAILY_LIMIT`（日）、`MAPBOX_GEOCODE_LIMIT`（月）覆盖。用量存放在 `data/api-usage.sqlite3`，重置数据库不会清掉它：

```
cd server
pnpm run api-usage
```

# 数据依赖

改数据库表、照片 id 或路径、缓存文件命名、扫描或删除逻辑前先读这一页。本页只记**不常变、一改就会牵连别处**的东西，不是接口大全；写法见 [DOCS.md](DOCS.md)。出处都写到文件和函数，不写行号。

目录：

0. 总览：表和设置放在哪
1. 照片怎么认
2. 按照片 id 引用的地方
3. 按路径引用的地方
4. 派生数据和用户数据
5. 改动前检查清单
6. 维护本页
7. [按需读取与按需加载](#7-按需读取与按需加载)

---

## 0. 总览：表和设置放在哪

主库 `server/data/app.sqlite3`（路径见 `server/src/config.ts` 的 `PATHS.DB_PATH`，相对启动工作目录），建表和迁移都在 `server/src/db.ts` 的 `prepareDB()`：`CREATE TABLE IF NOT EXISTS` 建表，后加的列靠 `ALTER TABLE ADD COLUMN` 补，旧库不用重置。

跨批次另开的只读连接用 `openReader` 登记，在 `finally` 里关闭，批次间只用 `getOpenDB()` 核对主连接。重置一开始就停止接收相册读取，排队和新来的请求返回 409。等相册工作线程全部退出后，关闭主连接并禁止重开，最多等 2 秒让只读连接退出。主库文件删除成功或已不存在后，才清理辅助文件和缓存。等待超时或主库删除失败时重新打开原库，保留辅助文件和缓存。

| 表 | 存什么 | 本页哪一节 |
|---|---|---|
| `scene_prompts` / `scene_rules` / `scene_scores` / `scene_exclusions` | 场景描述向量、规则版本、各候选得分和人工排除。由 `services/scenes/schema.ts` 的 `prepareScenes` 随主库建立 | 2、4 |
| `ocr_corrections` | 照片文字的人工订正。按照片、画面版本和行标记（原文与转正后四角的摘要）记录替换文字，不另存自动原文 | 2.1、4.2 |
| `ai_features` / `ai_switches` / `ai_results` | 每项识别选定和生效的模型、按图库的开关、按模型分开的派生结果。由 `services/ai/schema.ts` 的 `prepareAi` 随主库建立。旧的 `ai_jobs`、`ai_scopes` 只在升级时读一次用过的模型，之后不读不写 | 2、3、4 |
| `compare_ignored` / `compare_runs` / `file_digests` | 重复与相似：主人忽略的照片对（两张的 id 和当时的 SHA-256）、已发布的分组和增量用的中间结果、读过的文件的 SHA-256（按路径） | 2.1、4 |
| `photos` | 每张照片一行：文件信息、EXIF、缓存记录、派生判定、手动成片标记、星级、标签和手动地点。`tags` 是早期版本留下的旧列，现在不读不写 | 全部 |
| `albums` | 相册：名称、说明、封面、筛选条件（JSON）、顺序、来源预设 | 2、3、4.2 |
| `auto_covers` | 普通相册的三张相纸和图库九格的自动选择。主键为 `kind, owner, slot, priority`，按相册编号或图库键分开记，格号从 0 开始，0 级为主图、1 级为备用图 | 2.1、3.2、4.2 |
| `album_photos` | 相册里的手动加入 / 移出 | 2、4.2 |
| `album_moves` | 「移到相册」和单纯移出（`toAlbumId = 0`）的逐张记录，含移动前两侧的手动状态，撤销时据此还原。`batchId` 指向所属批次，按次记录之前的旧行为 NULL | 2、4.2 |
| `album_move_batches` | 每次移到或移出一行：`firstId`（本次第一条 `album_moves.id`，主键）、`fromAlbumId`、`toAlbumId`、`movedAt`、`count`、`kept`（目标原有张数）、整次摘要 `digest`、整次失效原因 `invalid`（`filter` / `target` / `record`） | 2、4.2 |
| `album_move_items` | 逐张校验：`moveId`（主键）、`batchId`、`photoId`、本张摘要 `digest`（绑定两本相册的条件、移动前状态和照片版本列）、本张失效原因 `invalid`（`member` / `photo` / `match` / `record`） | 2、4.2 |
| `album_presets` | 自动建议的预设（内置 + 自定义） | 4.2 |
| `dismissed_suggestions` | 被忽略的建议草稿：只记范围（筛选条件 JSON） | 2.3、3、4.2 |
| `place_pending` / `place_pending_groups` | 待整理的照片和地点组 | 2.1、2.3、4.1 |
| `place_groups` / `place_raw` | 地点组与地理编码原始响应 | 2.3、4 |
| `favorite_places` | 常用地点：`name`（唯一）、圆心 `lat` / `lng`（WGS-84）、`radius`（米）、`excludedNames`（移出的原地名，JSON 字符串数组）。不按照片 id 或路径引用任何东西，照片落在哪个圈里由 `resolvePhotos` 按坐标现算 | 4.1、4.2 |
| `trash` | 软件垃圾桶里的照片：`photoId` 主键、`addedAt`（放入时间，同一毫秒批量放入也有先后，撤销恢复时沿用原值）、`filesAtAdd`（放入时各文件的路径、大小、修改时间，JSON，实况视频也在内；早期预览库补的可空列）、`deleteKind`（这张要删哪类文件：`both` / `jpg` / `raw`，主人选的，可空；没有或无效时按 `both`，也就是整张删）、`error`（失败原因 `DeleteFailure`，或无法核实回收结果时的 `unconfirmed:文件名`） | 2、3.2、4.2 |
| `deleted_photos` | 由软件删除的整张照片保留 30 天的手动数据：`portfolioPick`、`rating`、`userTags`、`placeOverride`、当时的 `placeGroupId` 与它的整组手动地名 `groupName`、手动地点各列（`placeNameMode`、`gpsArea`、`manualLat`、`manualLng`、`manualName`、`manualCity`、`manualCountry`，与 `photos` 同名同义，列定义只在 `db.ts` 的 `RETAINED_PLACE_COLUMNS`）、`deletedAt` | 1、2、4.2 |
| `deleted_files` | 由软件放进回收站的文件：`path` 主键、`photoId`、`fileSize`、`lastModified`、`deletedAt`；还原时凭它认出原来的照片 | 1、3.2 |
| `people` | 人物，自动聚好的每一组也是一行：`name`（NULL = 没起名）、`hidden`（不在总览里显示）、`mergedInto` / `mergedAt`（合并只记这里，不改脸的归属）、`rootId`（合并后实际显示的人，由 `mergedInto` 推导）。没起名、没有脸也没有记录的行会自动清掉 | 4.2 |
| `face_marks` | 主人整理过的脸：`photoId`、`personId`（NULL = 移出后没归到别人）、脸框（转正后画面的比例，NULL = 只记到照片）、整理时原图的 `fingerprint`、`lost`（画面变化或重检后无法唯一对位，保留原绑定供复核），自带特征和头像。移动、拆分、合并、改名、隐藏时，涉及的人物当时所有的脸都会记进来，之后自动分组不再改动 | 2.1、4.2 |
| `face_exclusions` | 「不是这个人」：`markId` + `personId`，随 `face_marks` 级联删除。移走、拆出、移出时自动记下，自动分组据此不把两个人并回去 | 4.2 |
| `people_ops` | 人物操作历史，一直留着：`detail` 是当时的名字、头像和张数（JSON），操作时就写定，之后改名、合并不会改它。撤销、重做也各是一条（`kind` 为 `undo`、`redo`），不改也不删原来那条。早期记录启动时按当时的数据倒推补上，推不出的留空 | 4.2 |
| `people_op_links` | 一条撤销、重做或撤销合并（`actId`）针对的是哪几条操作（`opId`）。一条操作现在有没有被撤销，看最后一次针对它的是 `undo` 还是 `redo`。旧记录里定不下来的不写 | 4.2 |
| `people_op_faces`、`people_op_crops` | 一条操作动了哪些脸，和历史里用的头像。头像另存一份，同一张照片的同一张脸只存一次，撤销、重新识别以后仍能看 | 4.2 |
| `people_steps` | 撤销和重做用的数据：最近 30 步有效操作的 `before`（操作前的样子）；撤销过的另有 `after`（撤销前的样子）和 `undoneBy`（撤销它的那条 `people_ops`），有新的操作后删掉 | 4.2 |
| `people_undone_marks` | 撤销时删掉的 `face_marks` 行，重做时放回；有新的操作后清空 | 4.2 |
| `face_scans` / `faces` | 哪些照片用哪个模型分析过；找到的脸、特征、头像，`faces.personId` 是自动归入的人物（可重算；有 `markId` 时以 `face_marks` 为准）。按 `model` 隔离，MT 为检测器/识别模型，MyPhotoMap AI 为 `ai:` 加完整 `modelKey`，两者不比较特征。`pending:` 前缀标记暂存结果，MT 单张失败也记在这里，重试成功后移除，`face_scans.needsGrouping` 是成功切换后待分组的照片，重启后继续 | 2.1、4.1 |
| `pick_sources` | 扫描时记下的原片文件身份：`photoId` 主键、`mainStamp`（主文件）、`rawStamp`（配对的 RAW，没有为 NULL），格式为 `卷号:文件号:大小:修改时间`（`pickWindows.ts` 的 `pickStamp`）。加入选片夹时用它确认原片没被换过，也参与 `pickVersion`。`pendingMain`、`pendingRaw` 分别暂存扫描唯一配对后等待重选图库外指定根的旧原片路径，不代表已加入。接回对应格式时清除，扫描发现文件身份变化时两项都清除 | 2.1、4.1 |
| `gallery_layout` | 画廊精简排版索引的压缩缓存，整库最多一行。只保存可重算的结果，不存完整照片详情 | 4.1 |
| `pick_links` | 选片夹登记：`source`（原片路径）+ `target`（链接路径）为主键，`identity`（加入时原片的 `卷号:文件号`），`managed`（1 = 这次加入新建；0 = 去向原本就是同一文件，扫描不跳过）。`sourceDir` 和 `targetDir` 记两端父目录身份（卷号、文件号、创建时间），`folder` 记指定根（空串为原图旁），`folderId` 记根目录身份。早期仅有 `source` 的登记按原图旁旧名 `picked` 补 `target`，新列为空的登记待原路径核实后补齐 | 3.2、4.2 |
| `settings` | 键值设置 | 3、4.2 |
| `api-usage.sqlite3`（另一个文件） | `api_usage` 用量、`api_keys` 密钥；重置数据库不会清它 | 4.2 |

`photos` 上与 RAW 有关的索引：`idx_photos_rawKey`（扫描按 RAW 路径找回照片）、`idx_photos_fileNames`（按文件名筛选时只读索引）。`deleted_files` 按 `photoId` 建了 `idx_deleted_files_photoId`。

数据库只有六处外键，都是 `ON DELETE CASCADE`（`getDB()` 里 `foreign_keys = ON`）。三处指向 `albums`（`album_photos.albumId`、`album_moves.fromAlbumId`、`album_move_batches.fromAlbumId`），另三处是 `album_move_items.batchId` 指向 `album_move_batches.firstId`、`face_exclusions.markId` 指向 `face_marks`、`pick_sources.photoId` 指向 `photos`（另有 `ON UPDATE CASCADE`）。**其余所有跨表引用（照片 id、地点组 id、相册 id、人物 id）都没有外键、没有级联**，靠代码自己维护。

---

## 1. 照片怎么认

| 概念 | 含义 | 出处 |
|---|---|---|
| 照片 id | `photos.id`，主键，40 位十六进制。新照片 = `sha1(storageKey)`；若这个 id 已被占用（例如旧路径的 id 还在一张搬了家的照片身上），或属于 `deleted_photos` 里还在保留期的照片（`isDeletedPhotoId`），改算 `sha1(storageKey + "\n" + 序号)`，序号从 1 起。从回收站还原的文件先经 `deletedPhotos.ts` 的 `deletedPhotoOf` 认回原 id（见下文）。**入库后不再随路径变化**；已入库的照片靠 `storageKey` 反查并沿用原 id，不再用 `sha1(路径)` 反查 | `services/scan.ts` 的 `processPhotoFile`；`newPhotoId` |
| `storageKey` | 照片文件的完整绝对路径，正斜杠（`normalizeKey`），随规范化后的 `scanRoot` 与目录枚举结果写入。`/local-image/*` 只放行库里 `storageKey` 精确匹配的路径 | `services/scan.ts`；`routes/local-images.ts` |
| `rawKey` | 同名 RAW 的完整绝对路径，写法同 `storageKey`。**一张照片一行**：JPG 和 RAW 都有时 `storageKey` 是 JPG、`rawKey` 是 RAW；只有 RAW 时 `storageKey` 就是 RAW，`rawKey` 为 NULL，`mimeType` 是 `image/x-raw`。判断有没有 RAW 用 `rawKindOf` / `has_raw`，不要只看 `rawKey` | `services/raw.ts` 的 `pairRawFiles`；`services/scan.ts` 的 `nextRawKey`；`utils/rawFile.ts` |
| `scanRoot` | 扫描时给的文件夹，经 `resolveScanRoot` 处理：先用 `resolveCanonicalPath` 改写成硬盘真实大小写（正斜杠、折多余斜杠、盘符大写、去非根尾斜杠、保留 UNC `//`、不用 `realpath`），若库里已有 `samePath` 相同的图库根则沿用库中写法；扫描根**只往外扩**：新旧根有包含关系时留外层的，与扫描顺序无关；同目录不同大小写优先保留已有 `stored`；旧记录为 NULL（「未归属」） | `services/libraryRoot.ts`；`utils/folderPath.ts`；`utils/scanRoot.ts` 的 `pickOuterRoot` |
| 图库 | **没有 libraries 表**。图库 = `photos` 里 `scanRoot` 的去重（`GROUP BY scanRoot`），NULL 单独算一组；图库级设置按根路径记在 `settings`（第 3 节） | `services/libraries.ts` 的 `listLibraries` |

### 照片 id 什么时候不能变

第 2 节列的引用处没有外键，id 一变，它们全部变成孤儿，而且没有任何清理逻辑会发现。所以：

- **改路径不等于改 id**：搬家、改图库位置一律保留 id，只改路径字段（`services/libraryRelocate.ts` 的 `applyRelocate`）。不要用「删掉图库再重扫」代替搬家。
- **删除后重扫回来，id 不一定相同**：
  - 在垃圾桶页删除的整张照片：`deleted_photos` 还有记录（30 天内），而且新出现的文件（JPG 或配对的 RAW 任一个）路径与 `deleted_files` 相同、大小和 `mtime.toISOString()` 都相等时，`processPhotoFile` 沿用原 id，入库后 `applyDeletedMarks` 写回手动成片标记、星级、标签、单张地名和手动地点各列，原组还在时把 `placeGroupId` 先设回原组（分组时仍按距离复查）；扫描收尾 `finishRestores` 写回整组地名、在原组或重建的同名组里接回 `placeNameMode`，并删掉保留记录。`favoritePlaceId`、`placeOriginalName` 不保留，由 `resolvePhotos` 按还原时的常用地点重算。对不上就按新照片处理，且新 id 避开保留中的 id。
  - 其他删除（软件外删文件、移除图库）：新 id = `sha1(当前路径)`。照片 id 恰好等于 `sha1(现路径)`（从没搬过家）时，手动记录能接上；搬过家的照片被删后在新路径重扫，id 是新的，旧的手动记录接不上。
- **同一张照片换了文件，id 不变**：只有 RAW 的补上同名 JPG，或 JPG 被删只剩 RAW，下次扫描由 `scan.ts` 的 `findExisting` 找回原来那一行，改 `storageKey`、`rawKey`，重做画面。垃圾桶页只删 JPG 时不等扫描，立即调 `scan.ts` 的 `switchToRaw` 走同一套处理（RAW 读不了返回 false，留到下次扫描）。原来各有一行的 JPG 和 RAW 放到一起时，`mergeRawRecord` 保留 JPG 的 id，把 RAW 那行的 `album_photos`、`album_moves`、`albums.coverPhotoId`、`library_covers`、`auto_covers`、`portfolioPick`、`rating`、`placeOverride`、`placeNameMode` 并过来（两边都有时以 JPG 的为准），`userTags` 两边的都留，手动地点的 `manual*`、`gpsArea` 整套搬：JPG 已有 `manualLat` 或 `manualName` 时整套保留 JPG 的，不逐列拼；RAW 那行的 `trash` 记录直接删掉，不转给 JPG。**新增引用照片 id 的表或照片行上的手动数据时，这个函数也要补**。
- **磁盘上直接移动文件 / 文件夹（同图库、不改名）**：下一次扫描在第一遍收集后、第二遍处理前按配对规则自动认出，保留 id 和手动数据（`services/scan.ts` 的 `detectAndApplyMoves`）；**改名、跨图库移动、文件内容变更，或在磁盘上直接把子目录 / 文件名仅变更大小写**（Windows 下旧路径仍可访问，不会被判作已删除）：不会配对。仅在扫描时对未改名的**图库根**传入不同大小写、斜杠或尾斜杠写法，入口 `resolveScanRoot` 会自动对齐并沿用已有写法，不会重复入库。

---

## 2. 按照片 id 引用的地方

### 2.1 引用 `photos.id` 的字段

「删除照片」指整行 `DELETE FROM photos`，有四个入口：垃圾桶页删除（`services/trash.ts` 的 `deleteOne`，全部文件都进了回收站才先 `keepDeletedPhoto` 再 `removePhotoRecord`）、扫描清理（仅在非取消、根目录仍可访问、不在 `unreadableDirs` 之下，且单文件 `stat` 报 `ENOENT`/`ENOTDIR` 时删除，`scan.ts` 的 `findDeletedPhotos` 与 `scanOnce` 末尾，经 `removePhotoRecord`；照片还在 `trash` 里时先 `keepDeletedPhoto`，补上删除中途被打断的情况）、移除图库（`services/libraries.ts` 的 `removeLibrary`，分批提交，每批同时清对应的 `trash`，提交后异步删缓存，最后一批才删图库设置；中断后再次移除可继续）、重置数据库（`services/reset.ts`，连库文件一起删）。`removePhotoRecord` 删 `photos` 行和 `trash` 行，再删四类缓存文件。

| 位置 | 用途 | 外键 | 删除照片后 | 重新扫描回来 |
|---|---|---|---|---|
| `place_pending.id` | 待检查分组和地名的照片 | 无 | `place_removed` 触发器删除该条，保留原组待办 | 入库触发器按坐标、组号或手填地名重新登记 |
| `scene_scores.photoId` | 每类的平均分与各条描述得分 | 无 | 对应搜图向量替换或清除时由 `scene_replace` / `scene_clear` 同步删除，垃圾桶内不显示 | 按需重算，不从 RAW 转移 |
| `scene_exclusions.photoId` | 人工排除的标签，按照片和类别保留 | 无 | 软件删除满保留期随 `purgeDeletedPhotos` 清理。移除图库不删 | 同 id 重新生效，`mergeRawRecord` 将 RAW 和 JPG 的排除取并集 |
| `ai_results.photoId` | 按用途和模型保存向量、原文与文字框、模块完成标志或失败码 | 无 | `ai_drop_photo` 同事务删除，放进垃圾桶只排除命中 | 重新计算。合并 RAW 与 JPEG 不转移派生结果，人工数据由对应模块维护 |
| `compare_ignored.photoA`、`photoB` | 忽略的照片对 | 无 | 记录留着，读取时要两张都在库里、内容摘要都对得上才算。由软件删除的满 30 天随 `purgeDeletedPhotos` 清掉。`mergeRawRecord` 删掉 RAW 那行的，不并到 JPG | id 和文件内容都相同则继续生效 |
| `compare_runs` 的 `data` 里的照片 id | 分组结果 | 无 | `librarySnapshot` 读取时按 `storageKey`、大小、修改时间核对，对不上或在垃圾桶里的不列 | 扫描后重算 |
| `album_photos.photoId` | 相册里的手动加入（1）/ 移出（-1） | 无 | 记录留着；成员查询都 `JOIN`/`EXISTS` 到 `photos`，所以不计入张数 | id 相同则立即继续生效；id 不同则成孤儿。自动清理只有两处：`albums.ts` 的 `resetPhotos` 按 id 清；`deletedPhotos.ts` 的 `purgeDeletedPhotos` 清掉由软件删除满 30 天、仍不在库里的照片的记录 |
| `album_moves.photoId` | 移动和移出记录（撤销用） | 无（`fromAlbumId` 有） | 同上 | 记录接上，但撤销不复活：删行时 `move_photo_DELETE` 已把明细标为 `photo`。`purgeDeletedPhotos` 先清明细再清它 |
| `album_move_items.photoId` | 逐张撤销校验 | 无（`batchId` 有） | 明细留着，标 `photo` | 不复活。id 和 `movePhotoVersion` 列（`albumMoveSchema.ts`）变了也标 `photo` |
| `albums.coverPhotoId` | 手动设定的封面 | 无；写入时 `checkCover` 校验照片存在 | 留着；读取时只有它仍是成员且不在垃圾桶里才用，否则暂用自动封面 | id 相同则自动恢复；由软件删除满 30 天时 `purgeDeletedPhotos` 置 NULL |
| `trash.photoId` | 软件垃圾桶里的照片 | 无 | `removePhotoRecord`、`removeLibrary` 同时删；`mergeRawRecord` 删 RAW 那行的 | 不恢复，还原的照片不在垃圾桶里 |
| `deleted_photos.photoId`、`deleted_files.photoId` | 由软件删除的照片保留的手动数据和文件特征 | 无 | 软件删除时写入（`keepDeletedPhoto`、`keepDeletedFile`）；其他删除不写 | 认回原 id 后由 `finishRestores` 删；到期由 `purgeDeletedPhotos` 删 |
| `library_covers.photoId` | 主人给图库封面选的照片，`library` 是图库级设置的键，`slot` 从 0 开始 | 有，`ON UPDATE / ON DELETE CASCADE` | 随外键删掉，那一格变回自动挑。在垃圾桶里或已不属于这个图库时行还留着，暂用自动图，仍保留手选状态 | 不恢复 |
| `auto_covers.photoId` | 自动固定的主图或备用图 | 有，`ON UPDATE / ON DELETE CASCADE` | 照片行删除时级联清掉对应记录，读取时将可用备用图升为主图或补空位。放进垃圾桶只暂用备用图 | 已删除的记录不恢复，从垃圾桶恢复后原图归位 |
| `pick_sources.photoId` | 原片文件身份，加入选片夹时核对 | 有，`ON UPDATE / ON DELETE CASCADE` | 随外键删掉 | 下次扫描重新写入；没有这行的照片加入时报「请重新扫描图库，核实原片」 |
| `ocr_corrections.photoId` | 文字订正 | 无 | 移除图库文件夹、关闭文本识别都保留订正。通过软件删除照片后，满 30 天仍不在库里才由 `purgeDeletedPhotos` 清掉订正。合并 RAW 与 JPEG 时 `mergeRawRecord` 迁到 JPEG，同一画面同一行有冲突时 JPEG 优先 | 换路径重扫后，若照片 id 改变，旧订正不会自动关联。id 相同时，画面版本和行标记都匹配才生效，未匹配的订正可查阅、不参与搜索 |
| `face_marks.photoId` | 主人整理过的脸 | 无 | 记录留着，人物页和张数都 `JOIN photos`，所以不计入；由软件删除的满 30 天随 `purgeDeletedPhotos` 清掉 | id 相同则继续生效；id 不同则成孤儿。RAW 和 JPG 两行合并时由 `mergePhotoMarks` 改到保留的那行（保留的那行已有记录时用它自己的） |
| `people_op_crops.photoId`、`people_undone_marks.photoId`，`people_steps` 的 `before`、`after`、`photos` 里的照片 id | 操作历史的头像、撤销和重做用的数据 | 无 | 记录留着，展开时不列不在图库里的照片。由软件删除的满 30 天，头像和待重做的脸随 `purgeDeletedPhotos` 清掉，文字和数量留着。RAW 与 JPG 合成一条时由 `mergePhotoMarks` 改成留下的 id | 同上 |
| `faces.photoId`、`face_scans.photoId` | 分析结果 | 无 | 移除图库、扫描清理、删除照片都经 `dropPhotoFaces` 删掉。`face_version` 按 `ai/schema.ts` 的画面版本让两种服务的旧结果和暂存同时失效。主动清除先关闭所选图库的开关，按开始时固定的结果清单（行号和照片编号）分批删除，只删当前人物服务的结果（`people.ts` 的 `clearAnalysis`）；换服务途中，正在显示的旧结果也一起删 | 派生，图库开着人物识别时自动重新识别 |
| `albums.filter.placeGroupScopes`、`dismissed_suggestions.filter.placeGroupScopes` | 某个地点组只收哪些照片（数组）或排除哪些照片（`{ exclude: [...] }`），由纠偏并组写入，见 2.3 | 无 | 留着。名单里不在库的照片不命中，一个组的范围全部落空时分面把它列为已失效的值 | id 相同且仍在这个组里则继续生效，回来后进了别的组则不命中 |
| `settings` 中以 `placeFillUndo:v1:` 开头的记录 | 保存填地点时改动的相册、已忽略建议的旧范围及匹配依据，范围可能引用照片 id | 无 | 不随照片删除逐条改写。撤销缺照时失败，记录到期后在下次保存时清理 | 同库重启仍校验整批旧值和手动版本，不给重扫回来的照片补做撤销 |
| `photos.originalPhotoId` | 成片配对到的原片 | 无 | 派生，扫描时只写回变化的行 | 重算 |
| 连拍组 id（`photos.seqGroupId`） | 部分组 id 由成员的拍摄时间和首张 id 哈希而来（`sequenceGroups.ts`） | 无 | 派生，扫描时只写回变化的行 | 重算 |
| HTTP / 命令行的参数 | `/api/photos/:id`、`/:id/screen`、`/:id/tiles`、`/:id/tile`、`/:id/portfolio`、`/:id/place`、`/api/photos/ratings`、`/api/photos/tags`（`ids`）、`/api/photos?ids=`、`photomap album add --ids` 等 | — | id 不存在：相册加入 / 移出忽略并报告（`splitKnown`）；打星、改标签跳过不在的，一张都不在才 404，撤销时全跳过也返回结果；其余 404 | — |
| 内存缓存 | `services/tiles.ts` 的放大瓦片整图按照片 id 缓存 | — | 随进程，换张或关查看器时释放 | — |

不引用照片 id 的：建议草稿 id（`sha1(预设 id|筛选条件 JSON)`）、`dismissed_suggestions` 里 `placeGroupScopes` 以外的部分、前端 `localStorage`（只存草稿 id、失败任务 id、按图库根路径记录断开高像素预览前模式的 `libraryPreviewModeMemory`、选片格式偏好 `pick-mode`、播放实况照片有没有声音 `live-sound`，以及跳过了哪些确认框的 `skipped-confirms`）。查看器里「这次放进垃圾桶的」撤销列表只在内存里，关掉查看器就清空。

### 2.2 挂在照片行上的数据

这类数据跟着**行**走：行被删，数据就没了，重扫是重新 `INSERT`，不会恢复。例外是由软件删除的照片：删行前 `keepDeletedPhoto` 把 `portfolioPick`、`rating`、`userTags`、`placeOverride`、手动地点各列、`placeGroupId` 和组的 `overrideName` 存进 `deleted_photos`，30 天内认回原 id 时写回（见第 1 节）。

| 字段 | 用途 | 重扫时 | 行被删 |
|---|---|---|---|
| `photos.portfolioPick` | 手动成片标记：1 手动加入，-1 手动排除，NULL 自动。看图器改标记时，想要的结果和自动识别一致就存 NULL（`routes/photos.ts` 的 `setPortfolioPick`） | 扫描的 `UPDATE` 不写它；认回原 id 时由 `applyDeletedMarks` 写回 | 丢；由软件删除时保留 30 天 |
| `photos.rating` | 星级：1～5，没打星为 NULL。JPG 和配对的 RAW 是一行，共用一个；只存在数据库里，不写原图和旁车文件（`routes/photos.ts` 的 `setRatings`） | 扫描的 `UPDATE` 不写它；认回原 id 时由 `applyDeletedMarks` 写回 | 丢；由软件删除时保留 30 天 |
| `photos.userTags` | 主人加的标签：JSON 字符串数组，按加上的先后排，没有为 NULL。JPG 和配对的 RAW 共用；只存在数据库里，不写原图和旁车文件，和场景与物品（`scene_*`）无关。没有单独的标签表，没有照片在用的标签就不存在了（`services/tags.ts`） | 同上 | 丢；由软件删除时保留 30 天 |
| `photos.placeOverride` | 单张手动地名；只写名字、没有坐标的照片的名字也在这里 | 同上 | 同上 |
| `photos.manualLat`、`manualLng` | 手动坐标（WGS-84），填地点或纠偏时写；有完整的一对时优先于自带 GPS（计算列 `geoLat` / `geoLng`，定义只在 `db.ts` 的 `GEO_COLUMNS`）。不写回原图 | 扫描的 `UPDATE` 不写它们，自带 GPS 照常刷新 | 丢；由软件删除时保留 30 天 |
| `photos.manualName`、`manualCity`、`manualCountry` | 没有自带 GPS 的照片填地点时选的名字、城市、国家 | 同上 | 同上 |
| `photos.gpsArea` | 纠偏前自带 GPS 所在组的 `autoName`、`city`、`country`（JSON），撤掉手填位置或撤销时重建的组用它恢复，不重新请求 | 同上 | 同上 |
| `photos.placeNameMode` | 单张的组名例外。`auto` 跳过组名（部分照片改用自动名），`group` 使组名优先于已有的常用地点（全组显式改名） | 同上。换组时 `assignPlaceGroups` 清掉 | 同上 |
| `photos.placeGroupId` | 所属地点组 | 同上；由 `assignPlaceGroups` 维护 | 随行 |

### 2.3 同类：按地点组 id 引用

`place_groups.id` 自增、不复用，也没有外键。

| 位置 | 用途 | 组被删（组内照片全没了）后 |
|---|---|---|
| `place_pending_groups.id` | 成员或统计依据变化的组，无外键 | 保留到同一次地点整理末尾，随统计和空组清理一起提交 |
| `photos.placeGroupId` | 所属组 | `assignPlaceGroups` 末尾把指向不存在的组的照片置 NULL |
| `deleted_photos.placeGroupId` | 由软件删除时照片所在的组 | 不处理；`applyDeletedMarks` 在原组还在时把照片先放回原组；`finishRestores` 用它判断原来的组还在不在：不在了才把 `groupName` 写到还原照片新分进、且没有 `overrideName` 的组上 |
| `place_raw.groupId` | 地理编码原始响应 | 随组一起删（同函数） |
| `albums.filter.placeGroupIds`、`dismissed_suggestions.filter.placeGroupIds` 及同一条件的 `placeGroupScopes` | 按地点组收录。组号对应的范围可以是名单或排除名单 | `placeFill.ts` 保存时调用 `moveGroupFilters`。整组并入已有组时，只选来源组的条件保留原成员，只选目标组的条件排除迁入的旧照片。两组都整组选中的仍整组收录。部分纠偏且原组还在时保留原组条件。撤销用 `restoreGroupFilters` 恢复本次改过且之后未另选的范围，并按实际重建的组号换算。若照片回到原有邻组，只补回原来收录的照片。撤销删空新组时，后来新建或改过、仍引用该组的有效条件按照片去向迁移。只剩排除名单内的成员时，条件跟随其余整批移出的成员。无效旧条件跳过。重扫时偏离组中心超过 400 米、删除照片或移除图库造成的删组仍不会改写条件，重新加回后可能要改选新组 |

填地点时，服务端把一次性凭据放在 `previous[0].filterSignatures`。撤销请求原样带回整批 `previous`。服务端用整批内容的摘要查找旧范围，并在同一事务内取走记录、核对 `manualRevision`、恢复照片和条件。凭据不匹配、已用过、已过期或照片被再次手动修改时返回 409。事务失败时，照片、条件和凭据一起回滚。

`FilterUndo` 里的 `lastGroupId` 是纠偏前的最大自增组号，用于区分原有邻组和后来重建的组。`anchors` 以组内的一张照片定位重建后的组。`residents` 保存相关目标组的组号、一张原成员照片的编号和原成员编号列表的摘要。乱序撤销时，如果不能核实原成员整批移到了哪组，或恢复会覆盖另选范围，返回 409，整批回滚。可先撤销较新的操作，再用原凭据重试。

多个来源重建为同一组时，用实际建组照片的来源判断哪个条件继续自动收录。期间补导的照片建组，且有多个来源时，只有原本自动收录全部来源的条件继承整组。`FilterUndo.prior` 记录紧邻的上一条撤销记录键。后一次撤销时，仅当两次操作的相关范围能对应，才用 `returned` 记下重分组的实际去向并更新前一条的校验依据。原凭据和创建时间不变。两次之间或之后手改的条件继续按各自的签名核对。更新后总量超限会返回 409，连同本次撤销一起回滚。旧记录缺失的来源信息不会倒推补写。

界面提示约 10 秒。服务端记录从保存起最多有效 1 小时，最多保留 64 条，内容合计不超过 16 MiB。再次保存时，从新到旧保留限额内的记录并清掉过期或损坏的记录。单条超过 16 MiB 时返回 413，整次保存回滚。新记录的 `digest` 校验记录键、创建时间和撤销内容。读取到损坏的记录时，撤销返回 409。清理只处理同一前缀下的记录。

---

## 3. 按路径引用的地方

### 3.1 写法

统一正斜杠、折叠多余斜杠；Windows 盘符统一大写（盘符根写成 `C:/`）；非根目录不带尾斜杠；UNC 保留开头 `//`。纯路径规范化与比较统一用 `utils/folderPath.ts`（`normalizeFolderPath`、`pathCompareKey`、`samePath`、`resolveCanonicalPath`、`resolveWithinBase`），不再依赖 `process.platform`；`utils/keys.ts` 的 `normalizeKey` 仅做反斜杠转正斜杠。`resolveCanonicalPath` 从根开始逐级 `readdirSync` 对齐硬盘真实大小写（不用 `realpath`，不展开符号链接 / Junction / 映射盘符；UNC 前两段 `//server/share` 原样保留；不存在或有多个忽略大小写同名项时该段及之后保持原样）。

### 3.2 数据库和设置里存了路径的地方

| 位置 | 存的是什么 | 路径变了要怎么办 |
|---|---|---|
| `ai_switches.root` | 图库根，未归属写空字符串 | 整库搬家或移除同事务调用 `changeAiRoot`：搬家改成新根，移除删掉这几行 |
| `photos.storageKey` | 文件绝对路径 | 换成新路径 |
| `photos.rawKey` | 同名 RAW 的绝对路径，没有为 NULL | 和 `storageKey` 一起换成新路径（`applyRelocate`、`detectAndApplyMoves` 都已处理） |
| `photos.scanRoot` | 图库根；所有「按图库」的 SQL 都是 `scanRoot = ?` 精确等值 | 换成新根 |
| `photos.originalUrl` | `/local-image/<encodeURIComponent(storageKey)>`；HEIC 且有转换图时是 `/preview/<转换图文件名>` | 非 HEIC 换成新路径；HEIC 转换图按 id 命名，不用改 |
| `photos.thumbnailKey` / `thumbnailUrl` | 缓存文件名（见 3.3）/ `/thumb/<文件名>?v=内容版本` | 按照片 id 命名，搬家不用改 |
| `photos.miniThumbnailKey` / `miniThumbnailUrl` | 同上，`/mini-thumb/…` | 同上 |
| `photos.previewKey` / `previewUrl` | 同上，`/screen/…` | 同上 |
| `photos.livePhotoVideoKey` | 实况视频（MOV）的绝对路径，写法同 `storageKey`，没有配对为 NULL | 整库搬家由 `applyRelocate` 换根；图库内移动时 `detectAndApplyMoves` 只在视频也到了新位置、原处已没有时一起改，否则留给随后的扫描重新核对 |
| `photos.livePhotoVideoUrl` | 旧列，固定写 NULL，没有数据 | 不用管 |
| `albums.filter` 的 `folders` | 文件夹路径前缀（规范化绝对路径，含子文件夹） | 旧根之内的路径换到新根，否则这类相册会变空 |
| `dismissed_suggestions.filter` 的 `folders` | 同上 | 同上（`remapFilterFolders` 两张表都改） |
| `albums.filter` 的 `fileNames` | 文件名里要包含的文字，不是路径 | 不用改；只比文件名，目录搬家不影响。在软件之外改了文件名，这张照片可能掉出相册 |
| `albums.filter` 的 `pathNames` | 文件名或所在文件夹名里要包含的文字，不是路径 | 不用改。文件夹名从图库自己的那一层算起，图库根改名后，靠那一层名字收进来的照片可能掉出相册 |
| `compare_runs.mode` 的 `pending-root:` | 图库根路径（JSON 字符串）或 null | `moveLibrarySettings` 换键，`deleteLibrarySettings` 清除 |
| `library_covers.library`、图库的 `auto_covers.owner` | 图库级设置的键 `pathCompareKey(scanRoot)` | 重新指定位置时 `libraryRelocate.ts` 调 `moveLibraryCovers` 同步换键。移除图库时 `libraries.ts` 显式清除该库的手选和自动记录 |
| `settings`：`libraryPreviewModes`、`libraryDisabledFeatures`、`libraryLastScanAt` | JSON 对象，键 = `pathCompareKey(scanRoot)`（盘符 / UNC 转小写、去非根尾斜杠、折多余斜杠，POSIX 保留大小写，NULL 用 `__null__`）；值是高像素预览方式、已关闭的项（`compare: true` 表示关闭扫描后更新，缺省开启，与搜图开关独立）、上次扫描时间。预览方式三种值都显式存，**没有记录 = 按需**（新图库）；改默认值前就有的图库由 `db.ts` 的 `pinExistingLibrariesToEager` 一次性补写 `eager`，做完写 `settings.libraryPreviewDefault`。改默认值时要同样考虑已有图库。`db.ts` 的 `migrateLibrarySettingKeys` 在启动时幂等规整旧键 | `moveLibrarySettings` 把键从旧根换到新根；移除图库用 `deleteLibrarySettings` 清 |
| `settings`：`libraryScanErrors` | 上次扫描出错的文件：JSON 对象，键同上（图库级设置键）；值 `{ total, items: [{ path, reason }] }`，`path` 是相对图库根的路径，`items` 每个图库最多 500 条，超出只计进 `total`。扫描结束（含被停止）时由 `services/scanErrors.ts` 的 `recordScanErrors` 更新：重新处理过的换成新结果，没处理到、读不到、不在扫描范围内的保留 | `moveScanErrors` 换键（相对路径不用改）；移除图库用 `deleteScanErrors` 清。丢了重扫即可重建 |
| `trash.filesAtAdd` | 放入时各文件的绝对路径（写法同 `storageKey`）、大小、修改时间 | `applyRelocate` 按相对路径换根，`detectAndApplyMoves` 只改一对一配对的主文件和随它移动的原配 RAW，均由 `moveTrashPaths` 在同一事务内更新。大小和修改时间不变，核对不上仍拒绝删除。缺这一列的早期条目只核对主文件，配对 RAW 无法核实时同样拒绝 |
| `deleted_files.path` | 已放进回收站的文件的绝对路径 | 整库搬家按相对路径换根；图库内识别出照片移动时，同一 id 在原目录里已删除的文件跟着换目录。目标已有记录时不覆盖，保留期不重新计算 |
| `settings`：`editedFolders` | 成片**文件夹名**（不含分隔符，不分大小写），不是路径；判定时只看 `scanRoot` 以下的目录段，所以 `scanRoot` 或相对路径变了，判定结果会变 | 路径变后重算成片判定 |
| `pick_links.source`、`pick_links.target` | 原片和选片夹里链接的绝对路径（写法同 `storageKey`）。整库从登记的 `source` 按 `storageKey` 和 `rawKey` 两个索引查照片，同一张照片只匹配一次；单张先按照片编号查，不存照片 id | 整库搬家由 `applyRelocate` 调 `movePickPaths` 换根（`UPDATE OR REPLACE`）。图库内移动由 `planPickMoves` 核实两端与目录身份，`applyPickMoves` 和照片配对在同一事务改登记，提交后才从第二遍排除链接。重选同一指定根时仅按旧登记的相对路径复核 |
| `settings`：`pickFolder` | 选片夹的指定文件夹（`resolveCanonicalPath` 写法），空串或没有 = 原图旁 | 随整库搬家时 `movePickPaths` 一起换；扫描认出指定根移动且当前仍用此根时，`applyPickMoves` 同步换根 |
| 后台任务的 `target`（内存，不落库） | 图库根，同写法 | 不用管，但搬家时要拒绝有任务在跑 |
| 画廊网址的 `folder=` 参数（`web/src/utils/galleryFilterUrl.ts`） | 文件夹路径，存在网址里 | 书签里的旧网址不会被改 |
| 环境变量 `PHOTOS_BASE_PATH`、`THUMBS_BASE_PATH`、`MINI_THUMBS_BASE_PATH`、`PREVIEWS_BASE_PATH`、`SCREEN_PREVIEWS_BASE_PATH` | 默认扫描目录和四个缓存目录；开发模式下相对启动时的工作目录解析，打包模式（`PHOTOMAP_PACKAGED=1`）下默认改放 `PHOTOMAP_DATA_DIR`（未传则取 `runtimeDir()`）且 `PHOTOS_BASE_PATH` 不再默认 `../test_photos` | — |

`picks.ts` 的 `pickScanFilter` 在没有自建链接登记或本次未列出任何登记目标时跳过入库路径查询。其余情况分批查主文件和 RAW 路径，核实文件身份后才跳过链接。

不存路径的：`albums` 的其他列、`album_presets.params`（预设参数里没有文件夹字段）、`place_groups`、`place_raw`、`deleted_photos`、`settings.trashFiles`。

### 3.3 缓存文件命名

文件名统一由**照片 id**（`photos.id`）推出（`utils/cacheNames.ts`），与路径无关，避免同名不同格式（如 `IMG_1.jpg` / `IMG_1.heic`）或路径转义后撞名，搬家也不用再改名。

| 缓存 | 目录（默认，相对启动工作目录） | 文件名 | 库里的记录 |
|---|---|---|---|
| 缩略图 | `PATHS.THUMBS_BASE_PATH`（`./data/thumbs`） | `thumbFileName(id)` = `<id>.webp` | `thumbnailKey`、`thumbnailUrl` |
| 迷你缩略图 | `MINI_THUMBS_BASE_PATH`（`./data/mini-thumbs`） | `miniThumbFileName(id)` = `<id>.webp` | `miniThumbnailKey`、`miniThumbnailUrl` |
| HEIC 转换图 | `PREVIEWS_BASE_PATH`（`./data/previews`） | `heicPreviewFileName(id)` = `<id>.jpg` | **没有列**，用到时由 `cacheNames.ts` 按 id 算；`originalUrl` 指向它 |
| 高像素预览（屏幕预览） | `SCREEN_PREVIEWS_BASE_PATH`（`./data/screen-previews`） | `screenPreviewFileName(id)` = `<id>.jpg` | `previewKey`、`previewUrl`、`previewSize`、`previewLastViewedAt` |
| 占位图 | 无文件 | — | `thumbhash` 列 |

按需预览淘汰通过部分索引 `idx_photos_preview` 找出有预览的图库，再按图库读取按需预览的查看时间、大小、照片编号和文件名。没有单独维护累计值。

全部缓存文件名都由 `utils/cacheNames.ts` 产生。清理和移除图库的实际文件删除由 `services/cacheFiles.ts` 的 `unlinkCache` 执行。读写方清单：`services/scan.ts`（判断「未变化」、写入缓存；`removePhotoRecord` 删照片时删四类缓存，扫描清理和垃圾桶页删除共用）、`services/libraries.ts` 的 `removeLibrary`、`services/libraryStorage.ts`（`scanStorage()` 只读四个缓存目录第一层普通文件、HEIC 转换图仅认领 `mimeType = 'image/heic'`，统计占用与识别残留共用同一定义；`cleanOrphanCache()` 逐个删除残留文件、失败跳过并计数、不改数据库、结尾调用 `invalidateLibraryStorage()`；路由为需令牌的 `DELETE /api/libraries/orphan-cache`，有任何后台任务排队或运行中时返回 409）、`thumbBackfill.ts` / `miniThumbBackfill.ts` / `heicBackfill.ts`、`screenPreview.ts`、`services/cacheMigration.ts`（旧路径转义名的一次性迁移，完成后写 `settings.cacheNaming = 'id-v1'`）。另：`services/reset.ts` 整体清空四个目录；`routes/images.ts`（`/thumb`、`/mini-thumb`、`/preview`、`/screen`）直接按 URL 文件名读取；`libraryRelocate.ts` 搬家不再重命名缓存文件。旧 `thumbs/` 前缀和 `utils/keys.ts` 的 `escapeKey` 已随迁移移除（`keys.ts` 只保留 `normalizeKey`）。

URL 里的 `?v=` 是内容哈希：内容变 URL 就变，浏览器才会放弃旧缓存。只改文件名不改内容时，保留原来的 `?v=`。

### 3.4 路径比较规则

服务端与前端各自保留**唯一一套**同规则纯函数（盘符路径和 UNC 不分大小写，POSIX 区分大小写，不看运行平台），**不要自己写 `toLowerCase` 或直接 `===` 比较路径**：

| 场景 | 规则 | 出处 |
|---|---|---|
| 入口路径写入与已有图库对齐 | 扫描与重定位新位置先经 `resolveCanonicalPath` 改写成硬盘真实大小写；扫描再经 `findExistingLibraryRoot` 沿用库里已有 `samePath` 相同的 `scanRoot`；查询 / 维护 / 移除 / 重定位旧根经 `resolveExistingLibraryRoot` 对齐（不要求目录在线） | `routes/scan.ts`、`services/scan.ts`、`services/scanTask.ts`、`services/libraryRoot.ts`、`services/libraries.ts`、`services/libraryRelocate.ts` |
| SQL 里 `scanRoot = ?`、`storageKey = ?` | 精确，区分大小写、区分斜杠（库里已统一写法，传入的根须已通过 `libraryRoot.ts` 对齐） | `libraries.ts`、`scan.ts`、`libraryRoot.ts` 的 `libraryRootClause`、`libraryRelocate.ts`、`routes/local-images.ts` |
| 扫描清理与移动检测前缀匹配 | SQL 用带目录边界的 `storageKey LIKE ? ESCAPE '\'`（先转义 `\` 再转义 `%`、`_`，默认忽略 ASCII 大小写），JS 端再用 `isUnderDir` 按目录边界精确区分大小写复核；`unreadableDirs` 同样用 `isUnderDir` 精确匹配 | `scan.ts` 的 `escapeLike`、`dirPrefix`、`isUnderDir`、`queryPhotosUnderDir`、`filterDeletedPhotos`、`findDeletedPhotos`、`detectAndApplyMoves` |
| 文件夹筛选（`filter.folders`） | 先规范化；盘符路径（`C:/`）和 UNC（`//` 开头）不分大小写，POSIX 路径区分；按目录边界匹配（前缀补 `/`，且文件路径要比前缀更长，所以只匹配目录**之下**的照片，不含目录本身） | `utils/folderPath.ts`；SQL 函数 `in_folder_prefix`（`db.ts`） |
| 文件名筛选（`filter.fileNames`） | 只取路径最后一段（含扩展名），不分大小写，按普通字符做包含匹配；`storageKey`、`rawKey` 两个文件名任何一个包含就算；几项全部符合 | `utils/fileName.ts`；SQL 函数 `file_name_contains`（`db.ts`） |
| 扫描根的包含关系 | 按路径形态比较：盘符 / UNC 不分大小写，POSIX 区分，`\` 与 `/` 等价，不同时为 UNC / 非 UNC 返回 false；`pickOuterRoot` 遇同目录不同大小写时保留已有 `stored` | `utils/scanRoot.ts` 的 `isAncestorPath`、`pickOuterRoot` |
| 图库级设置的键、后台任务 `target`、各补齐任务与 `*Task.ts`、占用统计图库键、`maint-summary` 匹配 | 统一用 `pathCompareKey` / `samePath` / `libraryRoot.ts`（`resolveRootOpt`、`libraryScopeKey`、`libraryRootClause`）；`libraryStorage.ts` 仅在缓存文件名（`<id>.webp` / `<id>.jpg`）去重上保留 `foldFile`（Windows 文件系统大小写不敏感） | `librarySettings.ts` 的 `keyOf`、`tasks.ts` 的 `sameTarget`、`*Backfill.ts`、`*Task.ts`、`libraryStorage.ts`、`routes/libraries.ts` |
| 重新指定位置 | `oldRoot` 经 `resolveExistingLibraryRoot` 对齐，`newRoot` 经 `resolveCanonicalPath` 改写；判同与相对路径用 `samePath`；重叠用 `isAncestorPath`；`filter.folders` 重映射用 `folderCompareKey` | `libraryRelocate.ts` |
| 成片文件夹名 | 目录段转小写后比；是否在 `scanRoot` 之下用 `isAncestorPath` | `editDetection.ts` 的 `inEditedFolder` |
| 目录穿越边界校验 | `resolveWithinBase` 校验解析路径等于 `base` 或以 `base + path.sep` 开头 | `utils/folderPath.ts`、`routes/images.ts`、`services/scan.ts` 的 `safeJoin` |
| 前端 | 统一复用 `web/src/utils/folderPath.ts` 的 `normalizeFolderPath` / `pathCompareKey` / `samePath` / `parentFolder`（含 UNC、盘符根保持 `C:/`、折叠 `//`）；图库页、关系图、维护状态、`folderSelection.ts`、`FolderPicker.vue`、`galleryFilterUrl.ts`、`graphWires.ts`（含 `localStorage` 旧键规范化）均已收口 | `web/src/utils/folderPath.ts` |

---

## 4. 派生数据和用户数据

### 4.1 可以随时重算的

| 数据 | 存在哪 | 由什么算出 | 重算入口 |
|---|---|---|---|
| 画廊精简排版索引 | `gallery_layout` | 照片增删、排版输入列更新（包括星级、标签、成片和坐标的来源列）、`pick_sources` 或 `settings.libraryPreviewModes` 改动时，触发器在同一事务删除缓存 | `services/photoIndex.ts` 按需重建。已用过索引后，照片、选片、照片标记或预览地址停止变化一分钟且没有活跃任务时可后台重建，五分钟内最多一次，退出不等待 |
| 场景分类 | `scene_prompts`、`scene_rules`、`scene_scores` | 文字缓存按模型、实际设备、查询前缀和原文分开。`ai_results.device` 记录图像的实际执行器，`scene_rules.device` 记录文字的实际执行器，混用时按描述顺序用逗号分隔。得分按规则版本隔离。规则变化后旧分不参与筛选 | `services/scenes/index.ts` 的 `classifyScenes` 只补指定照片缺失或已失效的类别 |
| 分图库识别进度 | 当前连接的临时表 `progress_ai_results`、`progress_face_scans` | 按识别项、模型和图库汇总。结果变化时在同一事务内修正单张计数 | `services/ai/progressCounts.ts` 按需重建。已有图库增删照片、放进或移出垃圾桶时只修正该照片。新增图库、照片换库或编号变化时失效，关闭连接后丢弃，不影响识别结果 |
| 本机识别结果 | `ai_results` | 按照片 id、用途、模型身份与画面版本。按图库清除先关开关，再按开始时的行号分批删除，保留期间单张识别的新结果。大小、修改时间、类型、尺寸、方向或缩略图版本变化时由 `ai_version` 失效。向量、文字和人物的 `device` 记录该次推理的设备，缺失为 NULL，不参与模型身份 | `services/ai` 按图库开关自动识别；大图「识别并保存」单独写入一张文字。主人清除的文字记 `error='cleared'`，不自动重做 |
| 全画廊文字搜索索引 | 每个连接在内存中保留一份规范化文字行、结果行号和覆盖计数。估算超过 24 MiB 时仍搜完全部照片，但不保留索引 | 生效的文字模型、文字识别结果、人工订正、垃圾桶、照片增删及 id、存储路径、RAW 预览可用性或画面版本字段变化时失效 | `services/ocr/gallery.ts` 的 `searchAll` 分批核对画面指纹，按需重建。未识别清单单独查 |
| 人物列表汇总 | 每个连接在内存中保留一份人物列表，不限字节数 | `people`、`faces`、`face_marks` 的临时触发器把新旧归属涉及的根人物记入 `changed_people`。换模型、照片增删或 id 更新、垃圾桶变化时整份失效 | `services/people.ts` 的 `listPeople` 在变动的根人物少于原列表一半时只重算这些人物，否则重算全部。`idx_faces_summary` 覆盖按模型和标记查询的汇总字段，跳过向量和头像内容 |
| 搜图范围预览 | 每个连接在内存中只保留最近一组条件和计数，不限字节数 | 生效的搜图模型、筛选条件、照片、地点分组、垃圾桶或搜图识别结果变化时失效 | `services/ai/findPhotos.ts` 的 `previewFind` 按需统计。用主键统计已有记录，再用只收录 `payload IS NULL` 记录的部分索引 `ai_missing` 扣除没有向量的记录并区分失败和清除 |
| 重复与相似的待办和版本 | `compare_runs.mode` | `pending-files` 记全局文件变化，`pending-root:` 加 `JSON.stringify(root)` 记单库待办（含 null）。`library-index-v1` 保存文件版本及实际参与的向量版本，`library-v1` 保存分组快照 | 完整发布在同一事务写入版本和快照。文件核对清对应库待办，全库核对清全部库待办，无新文件变化时清全局标记。仅更新向量不清文件待办。启动时的 `observedAi` 只去重通知，不能替代发布版本 |
| 重复与相似的分组、文件摘要 | `compare_runs`、`file_digests` | 文件内容，和 `ai_features` 里正在生效的搜图模型的 `ai_results`。模型或相近标准变了整体重算，其余只补变化的部分 | `services/compareLibrary.ts` 的 `watchComparison`，按库开关安排扫描后和识别收尾的更新，照片范围或垃圾桶变化也会触发核对。手动更新走 `updateComparison`。图库页的 `libraryComparisonStatus` 分批核对搜图结果和文件版本，同一连接上 `total_changes()` 相同的请求共用计算和结果，计算期间有写入则不缓存结果 |
| 拍摄时间：`dateTaken`（照片里记录的钟点，不带时区）、`tzOffset`、`tzInferred` | `photos` | 原图的日期标签 → 文件名 → 文件修改时间；时区只有来自日期标签的才有：取照片里的记录，没有则按 GPS 等推断（`tzInferred = 1`） | 扫描；`services/captureTime.ts`。比较先后用 `days.ts` 的 `takenMs`（SQL 里 `taken_ms`），不直接排钟点。`timePending = 1` 表示升级时还没从原图补读，首屏后（或启动超时后）和扫描时接着补（`services/captureTimeUpgrade.ts`） |
| 成片判定：`isEdited`、`editReasons`、`originalPhotoId` | `photos` | 照片行里的线索列、路径（`storageKey`、`scanRoot`、`title`）、设置 `editedFolders`；**不读文件** | `editDetection.ts` 的 `recomputeEditDetection()`；`pnpm recompute-edit-detection`。扫描、垃圾桶删除、移除图库和修改成片文件夹的收尾见下文。重新指定位置时由 `applyRelocate` 触发。线索列本身要读文件重取：`pnpm backfill-edit-signals` |
| 最终成片结果：`isFinal` | `photos` 的虚拟计算列（不占存储） | `portfolioPick`，为 NULL 时取 `isEdited`；定义只在 `db.ts` 的 `FINAL_EXPR` | 不用重算，读取时现算。改表达式要在迁移里删列重建 |
| 连拍 / 包围分组：`seqGroupId`、`seqKind`、`seqIndex` | `photos` | 连拍线索列 + `isEdited`（挑重复文件时用，所以**先成片、后连拍**） | `sequenceGroups.ts` 的 `recomputeSequenceGroups()`；`pnpm recompute-sequence-groups`。扫描、垃圾桶删除、移除图库和修改成片文件夹的收尾见下文。重新指定位置或运行 `pnpm recompute-edit-detection` 时，判定成片后立即重算连拍。线索列：`pnpm backfill-sequence-signals` |
| 拍摄时间来源：`timeFromFile`（1 = 照片和文件名里都没有时间，用的是文件修改时间） | `photos` | 扫描。旧库升级时 `db.ts` 的 `markFileTimes` 按「拍摄时间和文件修改时间相符且没有品牌、型号和曝光时间」只给还是 NULL 的照片补标，与 `settings.fileTimesMarked` 同一事务写入，中断后下次启动重来。同一事务把没有坐标、只有单张手动名的照片的 `locationName` 补成 `placeOverride` | 扫描时随整行重写。推荐地点（`placeSuggest.ts`）两边都排除这类照片 |
| 有效坐标：`geoLat`、`geoLng` | `photos` 的虚拟计算列 | 完整的 `manualLat/manualLng` 优先，否则 `latitude/longitude`；定义只在 `db.ts` 的 `GEO_COLUMNS` | 读取时现算。旧库的表达式不同时 `prepareDB` 删列重建，记下 `rebuildManualGps`，启动时 `index.ts` 重新分组、解析地名后删掉这个标记 |
| 地点组：`placeGroupId`、`place_groups` 的坐标均值与时间范围 | `photos`、`place_groups` | 照片的有效坐标与拍摄时间 | 扫描、垃圾桶删除、移除图库、填地点和撤销填地点调用 `places.ts` 的 `settlePlaces()`，只处理待办。启动时补读拍摄时间、旧坐标升级和 `pnpm backfill-places` 用完整入口 `assignPlaceGroups()`，两者共用分组逻辑。 |
| 地名解析结果：`photos.locationName`、`placeOriginalName`、`favoritePlaceId`、`city`、`country` | `photos` | `placeOverride` → 常用地点 → 组的 `overrideName` → `manualName` → `autoName` → 组的 `city`（例外由 `placeNameMode` 决定，优先级只在 `placeName.ts`）；`favoritePlaceId` 按有效坐标和 `favorite_places` 算，重叠取圆心最近、跳过 `excludedNames`；`city` / `country` 先取组的，组里没有时取 `manualCity` / `manualCountry`，没有坐标为 NULL | `places.ts` 的 `resolvePhotos()`（可只算一个组或一批照片）。常用地点增删改时，`favoritePlaces.ts` 的 `change` 按原归属和新圆筛选，只更新变动的归属和名字。纬度预筛走自带 GPS 与手动纬度索引，距离按有效坐标核对 |
| 组的自动地名：`autoName` 等、`place_raw` | `place_groups`、`place_raw` | 外部地图服务；已存候选可免费重新挑选 | `geocodePendingGroups`（**走外部 API，花额度**）；`recomputeAutoNames()`（只用已存候选，不花额度）；清掉：`libraries.ts` 的 `clearLibraryAutoPlaceNames`（保留手动名） |
| 没有自带预览图：`rawNoPreview`（1 = 只有 RAW 且画面是占位图；不是只有 RAW 的为 NULL） | `photos` | RAW 文件 | 扫描；文件变了或换了文件时随整行重写 |
| 实况照片：`isLivePhoto`、`livePhotoVideoKey`、`liveCheck`（上次核对标识时照片和同名 MOV 的文件名、大小、修改时间，JSON；没有同名 MOV 或有文件暂时读不到时为 NULL） | `photos` | 照片和同名 MOV 里的 Apple ContentIdentifier | 扫描；旁边有同名 MOV 而且 `liveCheck` 对不上时才读标识。没变化的文件不重读 |
| 原片文件身份：`pick_sources` | 同名表 | 原图和配对 RAW 的 `stat`（bigint） | 每次扫描写入，只在变化时更新 |
| 缩略图、迷你缩略图、占位图、HEIC 转换图、高像素预览 | 文件 + 对应列 | 原图 | 各补齐任务（`*Backfill.ts`，`fill` 补缺 / `rebuild` 重做；是否允许按图库设置，见 `cacheRules.ts`）；图库页「空间与维护」的「补齐 / 全部重新生成」；`pnpm backfill-previews` |
| EXIF、尺寸、拍摄参数 | `photos.exif`、`width` 等 | 原图；扫描只在文件大小或修改时间变了才重读 | `pnpm backfill-shooting-info`、`backfill-focus-point`、`backfill-sony-makernote`、`update-aspect-ratio` |
| 缓存占用统计 | 内存快照 | 四个缓存目录第一层普通文件与 `photos` 引用关系（普通统计按行号分批核对，清理残留时连续核对；目录清单与原图检查共用 `cacheFiles.ts`，HEIC 转换图仅认领 `mimeType = 'image/heic'`） | 按需生成预览后，`scheduleLibraryStorageRefresh()` 合并重算（5 秒节流、800 毫秒防抖），`getOnDemandPreviewDisplayBytes()` 优先读快照，无快照时查库，淘汰仍查库。扫描结束（含取消、失败）或手动刷新时，`settleLibraryStorage()` 主动重算，统计就绪后推送 `storage-changed`，扫描进度和扫描期间读取过期快照均不触发重算。 |
| 找到的脸、特征、自动分组：`faces`、`face_scans` | 同名表 | 高像素预览（没有时用 HEIC 转换图或原图现缩）+ 本机识别服务 | MT 用 `faceTask.ts` 的 `startFaceTask()`、`analyseAgain()`，MyPhotoMap AI 由 `peopleAi.ts` 注册任务。`faceResults.ts` 的 `publishFaces` 在同一模型下只替换成功项并接回人工整理，切换来源需整批成功，`groupPublished` 完成分组；只重新分组用 `people.ts` 的 `regroupAll()`，不连识别服务。都不改 `people`、`face_marks` 的归属和 `face_exclusions`，只更新 `face_marks` 对上的位置和 `lost` |
| 图库列表与维护共用的照片汇总、图库封面 | 按根目录缓存在内存中，连接内临时触发器将变化记入 `library_dirty` | `photos` 相关字段变化标记新旧根。只有增删已入组照片、改变所属组或已入组照片换库时，才使跨库地点归属失效。`place_groups` 变化只重算地点归属。垃圾桶、手选或自动封面、预览方式变化刷新对应库封面，缺失缩略图清单变化刷新所有库封面 | `libraries.ts` 的 `libraryStats` 按标记重算汇总，首次读取、换连接或其他连接提交导致 `data_version` 变化时全量重算。列表与维护汇总共用 `currentLibraryCovers`，由它调用 `libraryCovers` 补齐失效的封面 |
| 相册成员、散页、建议草稿 | **不落库**，每次查询实时算 | — | — |

**地点待办**。`placePending.ts` 的持久触发器与原写入一起提交。`place_pending.id` 记照片编号（含组消失、组名或城市、国家变化的成员），`place_pending_groups.id` 记需要重新统计的旧组和新组。删除照片时移除照片待办，保留旧组号以清空组。两表不保存手动数据，丢失时需完整分组并解析地名。启动时核对两张待办表和全部 `place_*` 触发器。表缺失或触发器有增删、定义变化时，在同一事务里补表、重建触发器并登记全部照片和组，防止旧库漏掉变化。定义相同且两表齐全时不写库。首屏后和移除图库后分批核对大量待办，只提前清掉分组和地名均无需改写的照片待办，组待办仍全部保留。分组或地名计算新读取一列时，同步加进触发器的监听列，否则改动后不会重新整理。单独更改文件路径不影响地点。

`settlePlaces` 在同一写事务内按原先顺序分配照片、统计受影响的组、接回还原的组名、按待办写回地名并清除待办。中心移动后，越界成员记入下一轮待办。地点待办独立于成片、连拍，出错回滚后无变化扫描也会重试。`settlePlaces` 返回组号或地名（含原地名、城市和国家）实际变化的照片编号。无文件变化的扫描据此通知。填地点和撤销先接回新组的地名再写回，变动超出本次选择时另发不带操作编号和照片清单的刷新通知。

**与整库重算的已知差异**。照片离组中心超过 400 米、离原锚点不超过 200 米时，可能重分后仍回到原组。若中心没有移动，不再登记越界复查。以后附近新建更近的组，整库重算可能将它移入新组，增量整理仍保留原组。反复小幅改坐标或跨越 180° 经线时可能出现。若每轮都登记，待办可能一直存在，还会反复清除单张的组名例外。

**扫描、垃圾桶删除、移除图库和修改成片文件夹的成片和连拍匹配**。改动匹配依据时用 `markMatchingPending()` 给 `settings` 的 `scanMatchingPending` 写入新值。扫描外删除照片记录、只删 JPG 后改用 RAW、修改成片文件夹、补读拍摄时间和补写成片线索也要在写入事务中标记。没有待办就跳过匹配。有待办时，`scanMatching.ts` 的 `settleMatching` 按 `rowid` 顺序分批读取全库所需字段，保留机型尺寸平票时的先后顺序。先判定成片，再用本轮结果挑选连拍中的重复文件，只写回有变化的行。不同窗口保存成片文件夹时依次执行保存和匹配。设置已提交后若匹配失败，保留待办并通知页面，下次扫描重新统计。

写回前核对待办值和其他连接的 `data_version`，同一连接写入地名不影响匹配。连续两次被打断时，在一个同步事务中读完、匹配并写回。没有差异或末批提交时只清除本轮开始时看到的待办。扫描时地点处理或匹配出错会记录日志，继续发送通知、保存错误明细和扫描时间。中断或出错后保留的待办由下次扫描补算，即使没有新照片也会处理。垃圾桶删除和移除图库后，地点、匹配分别捕获错误，不影响已完成的删除、占用统计刷新和页面通知。

**搜图结果索引**。`ai/schema.ts` 在 `ai_results` 上为 `task='clip' AND payload IS NOT NULL` 的记录建立局部索引 `ai_clip_valid`。`compareLibrary.ts` 的 `aiSignature` 统计结果数量、最大行号与行号之和，`comparePictures.ts` 的 `picturePages` 核对照片编号、向量长度和指纹。两处都要显式指定 `INDEXED BY ai_clip_valid`，否则 SQLite 可能选用主键索引，逐行回表访问带向量的记录。

文字搜索索引、人物列表汇总、搜图范围预览、重复与相似的核对数和未标地点分组都按数据库连接复用。`services/readRevision.ts` 用临时触发器在同一事务内更新本连接的版本，回滚时一并撤销。其他连接提交写入后，SQLite 的 `data_version` 变化，这些结果都失效。换连接后重新按需计算。

**判断「是不是成片」一律读 `isFinal`**（SQL、接口返回、前端、命令行相同）。`isEdited` 只表示自动识别结果，仅识别过程、原片配对、修图信息、连拍挑重复文件使用；`server/test/final-rule.test.ts` 限定了能读 `isEdited` / `portfolioPick` 的文件和次数。`PRAGMA table_info` 不列出计算列，判断它是否存在要用 `table_xinfo`。

重算入口**不能写用户数据**：上面这些只写派生列，不碰 `portfolioPick`、`rating`、`userTags`、`placeOverride` 和手动地点各列（`placeNameMode`、`gpsArea`、`manualLat`、`manualLng`、`manualName`、`manualCity`、`manualCountry`）；扫描对已有照片的 `UPDATE` 也不含这些列。

**旧库升级拍摄时间**（`services/captureTimeUpgrade.ts`）：库里还有带 `Z` 的 `dateTaken` 时，`prepareDB()` 先用 `VACUUM INTO` 备份到数据库旁的 `backups/`，再在一个事务里改成钟点（只有旧值等于 EXIF `DateTimeOriginal` 且记了时区的照片直接算准；其余先保持原来显示的钟点、标 `timePending`，启动后从原图补读，没有拍摄日期但记了时区的也在此列）；磁盘不够或备份失败就不升级，后端只回答说明（`middleware/upgradeBlocked.ts`）。备份里有全部用户数据，程序不会自动删除。

**画廊索引版本**。改动排版字段、排序、选片校验、成片或坐标公式（`db.ts` 的 `FINAL_EXPR`、`GEO_COLUMNS`）、RAW 后缀（`utils/rawFile.ts`）、预览像素门槛、格式清单或地址规则（`screenPreview.ts`）时，必须同步提高 `services/layoutCache.ts` 的 `version`，并核对触发器覆盖所有输入列。重建前写入带唯一编号的空记录，压缩后只更新编号仍匹配的空记录。没有时区偏移量的照片按电脑时区排序。数据库身份、电脑时区名、版本或校验值不符以及未写完的记录均不复用。

### 4.2 用户数据：绝不能丢

| 数据 | 位置 | 谁会让它丢 |
|---|---|---|
| 排除的场景与物品 | `scene_exclusions` | 取消排除、软件删除照片满保留期、重置主库。切换模型、更改分类规则、清除搜图结果不删 |
| 忽略的照片对 | `compare_ignored` | 找回、软件删除照片满保留期、重置主库。重新分组、换模型、清除搜图结果、关闭搜图不删 |
| 每项识别选定的模型和正在生效的模型 | `ai_features`（`model`、`active`、`chosen`、`error`） | 更换模型、重置主库 |
| 每个图库的识别开关，和识别是否暂停 | `ai_switches`（`task`、`root`、`enabled`）、`settings`：`aiPaused`。`enabled=0` 表示主人关过或清除过识别结果，软件不得自己改回。新图库由 `ai/store.ts` 的 `switches` 写入：原有图库全部关闭时为 0，否则为 1 | 再次开关、移除图库、重置主库 |
| 本机识别服务的手填地址和密钥 | 用量库 `api_keys` 的 `local-ai` 记录，v1 地址和密钥始终配对。显式选择原版 Immich ML 时 `key` 为空字符串，`secret` 存协议、回环地址、离线确认与模型选择的 JSON，读取时重新校验。环境变量和当前用户的自动凭据不写入数据库 | 切换到自动连接或重新保存，重置主库不清 |
| 相册本身：名称、说明、手动封面、筛选条件、顺序、来源预设 | `albums` | 删相册；重置数据库 |
| 普通相册和图库固定的自动封面、相纸与备用图 | `auto_covers`（见 2.1），`settings.autoCoversSince` 记录启用时间，用于识别旧相册 | 主动重选替换对应格，改回自动只撤掉手选，保留自动主图和备用图。重新指定图库位置先清目标键下两类封面，再一起迁移。删相册由 `album_cover_delete` 清该册，移除图库清该库，照片删除随外键清理，重置数据库清空 |
| 相册里的手动加入 / 移出 | `album_photos` | 删相册（外键级联）；重置数据库。**删照片不会删它**，这是有意的（见第 2 节）；照片 id 变了会成孤儿 |
| 移动和移出记录 | `album_moves`、`album_move_batches`、`album_move_items` | 删来源相册（`deleteAlbum` 删 `album_moves`，批次和明细级联）；撤销后用掉的行删除，批次的最后一条删掉时由 `move_row_DELETE` 顺带删批次；照片保留期满由 `purgeDeletedPhotos` 清；重置数据库 |
| 手动成片标记 | `photos.portfolioPick` | 照片行被删（移除图库、扫描清理；垃圾桶页删除保留 30 天）；重置数据库 |
| 星级 | `photos.rating` | 同手动成片标记 |
| 标签 | `photos.userTags` | 同手动成片标记 |
| 手动地名（单张） | `photos.placeOverride` | 同上 |
| 手动填的地点、纠偏坐标、组名例外 | `photos` 的 `placeNameMode`、`gpsArea`、`manualLat`、`manualLng`、`manualName`、`manualCity`、`manualCountry` | 同上 |
| 常用地点 | `favorite_places` | 在地点页里移除；重置数据库 |
| 手动地名（整组） | `place_groups.overrideName` | 组里照片全没了，空组被 `assignPlaceGroups` 删掉（由软件删除的照片在 `deleted_photos.groupName` 留一份）；重置数据库 |
| 自定义预设、改过参数的内置预设 | `album_presets` | 删自定义预设；「恢复默认」；重置数据库（内置预设已存在时 `prepareDB` 不覆盖） |
| 被忽略的建议 | `dismissed_suggestions` | 在界面里取消忽略；重置数据库 |
| 画面相似的向量缓存上限（全局） | `settings.pictureMemoryMiB`，0、缺失或无效时自动，固定档为 32、64、128、256、512、1024 MiB。`services/librarySettings.ts` 的 `pictureMemoryLimit`、`setPictureMemoryLimit` 读写，`services/comparePictures.ts` 的 `updatePictures` 下次计算时读取。只保存选择，向量缓存不落盘。只读页面查询也沿用此预算限制每个连接的临时文件映射 | 重置数据库 |
| 成片文件夹、常驻地、相册墙背景参数、扫描线程数、智能识别同时处理张数、HEIC 同时解码张数、预览缓存上限、垃圾桶默认删哪类文件 | `settings`：`editedFolders`、`residenceCities`、`albumBackdropTuning`、`scanThreadCount`、`aiPreparationCount`、`heicDecodeCount`、`previewCacheLimitBytes`、`trashFiles`（`both` / `jpg` / `raw`，没有或无效时按 `both`，旧版存下的 `none` 也按 `both`） | 重置数据库 |
| 软件垃圾桶里的照片 | `trash` | 恢复、删除完成；照片行被删（扫描清理、移除图库）；重置数据库 |
| 照片文字的手动订正 | `ocr_corrections` | 恢复该行原文、删除保留期届满或重置主库。清除自动结果、换模型和关闭识别不删 |
| 人物的名字、合并、隐藏，移动、拆分和移出过的脸 | `people`、`face_marks`、`face_exclusions`、`people_ops`、`people_op_links`、`people_op_faces`、`people_op_crops`、`people_steps`、`people_undone_marks` | 人物页右上角菜单里的「清除人物」（先分批解除人脸归属，最后一个事务再清途中新增的归属、人物、人工标记和历史；清除途中退出软件，下次启动在首屏后接着清完；软件仍在运行时清除报错则取消续做，由用户决定是否重试）；重置数据库。「重新识别」「清除识别结果」、换模型、移除图库都不会删。没整理过的自动人物不算在内，可以重算 |
| 选片夹登记和存放位置 | `pick_links`；`settings`：`pickFolder` | 重置数据库（选片夹里的文件不动，之后不再算已加入，在图库里的会被扫描入库）。移除图库不删登记 |
| 人物识别用哪种服务、MT 的地址和模型 | `settings`：`peopleProvider`、`faceServiceAddress`（MT），`faceModel`（当前可查结果）、`previousMtFaceModel`（切回 MT 的模型）、`mtFaceRebuild`（中断的 MT 重算目标）。开关与另两项共用 `ai_switches`。旧的 `peopleEnabled`、`peopleFolders` 已不使用 | 重置数据库（识别服务的密钥在 `api_keys`，不受影响） |
| 由软件删除的照片保留的手动数据 | `deleted_photos`、`deleted_files`，以及仍留在 `album_photos`、`album_moves`、`albums.coverPhotoId` 里的记录 | 到期：`deletedAt` 早于等于 `KEEP_DAYS`（30）天前，由 `purgeDeletedPhotos` 清，照片已在库里的不清；每个 `deleted_files` 行按自己的 `deletedAt` 到期。启动时一次（升级受阻时不跑）、之后每 24 小时、每次扫描处理前各调一次。重置数据库 |
| 关掉了哪些确认框（「以后不再显示」） | `settings`：`skippedConfirms`（JSON 字符串数组，元素是 `web/src/composables/confirmSkip.ts` 的 `IDS` 里登记的标识；读写只走 `server/src/services/confirmSkip.ts`，一次只追加一个或整体清空，坏值按空数组） | 设置 → 通用 → 确认弹窗 →「全部恢复」；重置数据库 |
| 图库封面：选了哪些照片、用哪种排法 | `library_covers`（见 2.1）；`settings`：`libraryCoverLayout`（`mix` / `eight` / `four`，没有或无效时按 `mix`，所有图库共用） | 「改回自动挑选」只清一格，「全部改回自动挑选」和移除图库清该库所有手选；照片行被删时清那一格；重置数据库 |
| 图库级设置（预览方式、已关闭的项、上次扫描时间） | `settings`：`libraryPreviewModes`、`libraryDisabledFeatures`、`libraryLastScanAt` | 移除图库；重置数据库 |
| 照片大小、搜索历史、地点页地图和照片的分界、大图顶栏和底栏是否固定、照片信息是否展开、是否显示对焦点记号和画廊空格放大提示次数 | 浏览器 `localStorage`：`gallery.photo-size`、`search-history`（每套最近 20 条）、`places-curtain`、`viewer-tools`、`viewer-info`、`viewer-focus-mark`、`gallery-peek-hints` | 清除站点数据、换浏览器；搜索历史还能在界面里删。重置数据库不清 |
| API 密钥、用量 | `api-usage.sqlite3` | 界面里删除；**重置数据库不会清** |

**相册移动与移出的撤销记录**（`services/albumMoves.ts`、`albumMoveSchema.ts`，手册见 `docs/albums.md`「内页：已移出的照片」）

- 写入。`split`（移到）和 `albums.ts` 的 `setManual` 经 `beginRemoval`（移出）在同一事务里写 `album_moves`，再由 `saveBatch` 写批次和逐张摘要。移到只记当时确实是成员的照片。移出记下所有当时不是 -1 的照片，包括命令行排除的非成员，撤销时这类只删掉 -1 行，`listMoveBatches` 用 `excludedIds` 标出。`setManual` 的 upsert 不改已是 -1 的行，重复移出不覆盖原来的证据。时间戳取 `albumWriteTime()`，同一次启动内严格递增，两侧手动记录的 `addedAt` 与 `movedAt` 相同，据此认出这条手动记录仍是这次操作留下的。
- 失效标记只增不减，改回原值也不复原。持久触发器在两侧 `album_photos` 的这张照片被 UPDATE 或 DELETE 时标 `member`，`photos` 的 id 或 `movePhotoVersion` 列变化、整行删除时标 `photo`，`album_moves` 行被改或删时标 `record`，任一侧相册 `filter` 变化标整次 `filter`，目标相册删除标整次 `target`。每个连接注册的临时触发器 `move_match` 在筛选用到的列变化且两侧之一的匹配结果变了时标 `match`，匹配算不出来（条件损坏）也标。扫描在同图库内配对挪动只改 `storageKey` 等路径列，不触发失效。`scanRoot` 在版本列里，重新指定位置或扫描根往外扩都会让这些照片标 `photo`。
- 系统同步条件。常用地点增删改（`favoritePlaces.ts` 的 `change`）、填地点和撤销填地点（`placeFill.ts`，经 `placeGroupFilters.ts` 的 `saveFilter`）、重新指定图库位置（`libraryRelocate.ts`）都包在 `withAlbumFilterRewrites` 里，相册条件只能经 `rewriteAlbumFilter` 改写。事务内 `move_match` 先把匹配变化记进 `collectMatchChanges` 的集合，不立即标记。结束前对改写涉及的批次，用改写前的两册条件原文重算旧摘要，与明细一致才换成新摘要并撤掉整次的 `filter` 标记，匹配结果变了的标 `match`，其余对不上的标 `record`。不涉及改写相册的批次，事务内匹配变过的照片一律标 `match`。已失效或缺明细的不补签，写入失败整体回滚。其他入口改 `albums.filter`（相册设置、命令行）仍由 `move_filter` 永久标整次 `filter`，新增改条件的系统入口必须走这两个函数。
- 撤销。`undoSplit` 在写事务里重新 `evaluate`，只还原通过核对的照片，用掉的 `album_moves` 和明细删除。返回 `returnedIds`（实际回到原相册的，界面只给这些描边）和逐张 `skips`（原因不止一种时整次原因为 `mixed`）。目标相册已删除时返回 404，一张都不通过时返回 409，都不写入。原相册还原为 `fromPrevMode`，不再在条件不收时改记手动加入，因为条件和匹配已核实未变。界面只能提交服务端签发的整次凭据（`signAlbumChange`，密钥按连接随机生成，重启后旧凭据失效，`listMoveBatches` 重新签发）。
- 列表。`listMoveBatches` 只列仍有照片保持这次移出状态（原相册 `mode = -1` 且 `addedAt = movedAt`）的批次，每页最多 20 次、约 1000 张，不拆开一次操作。
- 早期记录。`listRemovedPhotos` 里 `recorded = false` 的手动移出（没有对应批次或明细），由 `restoreEarlyRemoval` 只改原相册，有条件时 `resetPhotos`，没有条件时 `addPhotos`，并按签名核对照片版本、条件和匹配结果。新版的移动即使明细损坏，也不会当成早期记录。
- 旧库升级。`prepareMoveHistory` 给旧 `album_moves` 补 `batchId`（主线旧行留 NULL，作为早期记录，不推断批次），建两张表和触发器。只有本功能开发期间的库有整次摘要而没有明细，首次建明细表时 `upgradeMoveItems` 只给两本相册都还在、条件能读、整次摘要和 `kept` 仍对得上的批次补逐张摘要，其余整次标 `record`，之后不会再补签，界面显示「移动记录不完整」。
- `scan.ts` 的 `mergeRawRecord` 改 `album_moves.photoId` 会触发 `record`（两侧 `album_photos` 合并也会标 `member`），合并过的照片随之不能撤销。

新增用户数据列时：不要放进扫描的 `UPDATE` 语句，不要让任何重算入口写它；决定「行被删后要不要保住」，要保住就别存在照片行上，改存单独的表（像 `album_photos` 那样，按 id 记）。

---

## 5. 改动前检查清单

| 要做的改动 | 先读 | 要对照、要做什么 |
|---|---|---|
| **改照片 id**（生成规则、与路径脱钩、迁移） | 1、2、4.2 | 第 2 节每一行都要同事务迁移：`album_photos`、`album_moves`、`album_move_items`、`albums.coverPhotoId`、`trash`、`deleted_photos`、`deleted_files`、两类筛选条件里的 `placeGroupScopes`，并保住 `portfolioPick`、`rating`、`userTags`、`placeOverride` 和手动地点各列；迁完重算成片、连拍；新 id 的唯一性（`newPhotoId`）。迁不了就不要改 |
| **改照片路径 / 图库根**（搬家、扫描配对、改大小写、改规范化方式） | 1、3 全部、4.1 | id 保持不变；3.2 每一行都要改（缓存文件按照片 id 命名、不用改名，只需改非 HEIC 的 `originalUrl`）；整库搬家还要重映射 `filter.folders`（`albums`、`dismissed_suggestions` 两处）并给图库级设置换键；之后重算成片、连拍，`invalidateLibraryStorage()`；整库搬家在有后台任务时拒绝；全程一个事务、出错能回滚。参考 `libraryRelocate.ts`。图库内扫描配对（`scan.ts` 的 `detectAndApplyMoves`）在第一遍收集后、第二遍处理前执行，复用 `queryPhotosUnderDir` / `filterDeletedPhotos` 的 `unreadableDirs` 与 `ENOENT`/`ENOTDIR` 判断，配对键 = `文件名（区分大小写） + fileSize + stat.mtime.toISOString()`，排除核实过的随行选片链接后严格一对一（任一边 > 1 不配），只在同一次扫描、本次根目录之下（按目录边界，不限 `scanRoot`、`scanRoot` 用 `pickOuterRoot`）配对，单事务更新 `storageKey`、`rawKey`、非 `/preview/` 的 `originalUrl`、`scanRoot` 和垃圾桶、还原记录里的路径（不改 `filter.folders`），失败整体回滚并按未配对继续扫描；只挪动照片时 `scanTask.ts`、`index.ts` 与 `SettingsCenter.vue` 仍需按 `moved` 触发刷新 |
| **删除照片**（新增删除入口、改扫描清理或移除图库） | 2、3.3、4.2 | 用 `scan.ts` 的 `removePhotoRecord` 删 `photos` 行、`trash` 行和四类缓存文件（HEIC 转换图没有列，用 `cacheNames.ts` 的 `heicPreviewFileName(id)` 算）；要让手动数据能在还原后接上，删行前调 `keepDeletedPhoto`（目前只有垃圾桶页删除和扫描清理垃圾桶里的照片这样做）；**不要**级联删 `album_photos`、`album_moves`；之后重算成片、连拍、`assignPlaceGroups()` + `resolvePhotos()`；整库移除时清图库级设置；`invalidateLibraryStorage()`。扫描清理须先复查根目录可访问性（失败则跳过整次清理并置 `cleanupSkipped`）、跳过 `walk()` 记下的 `unreadableDirs` 之下的记录、按带目录边界前缀加 `ESCAPE '\'` 查询并精确复核，且单文件检查用 `statSync`（仅 `ENOENT`/`ENOTDIR` 算已删除，其余错误只打日志跳过该文件，不记入 `unreadableDirs`）。核对结束后和每次删除前都要复查根目录，访问不了就置 `cleanupSkipped` 并停止清理。本轮列出后才消失的文件留到下次扫描识别移动或确认删除。清理每约 12 毫秒在记录之间让出执行，逐条删除前还须确认文件仍不存在、同一编号的记录仍指向原路径。其他情况保留记录。同时想清楚会丢的：`portfolioPick`、`rating`、`placeOverride`、手动地点各列、空组的 `overrideName`，以及引用被删组 id 的筛选条件（只有填地点、纠偏会迁移它们，见 2.3） |
| **只删除 JPG、RAW 中的一个**（新增删除入口） | 1、2 | 不要删 `photos` 行。只删 RAW：`rawKey` 置 NULL，其他不动。只删 JPG（实况视频一起删，只删 RAW 时视频不动）：同一行改用 RAW，清空实况照片各列，`storageKey` 换成 RAW、`rawKey` 置 NULL，并重读信息、重做画面和缓存，调 `scan.ts` 的 `switchToRaw`（与扫描里 `findExisting` + `processPhotoFile` 同一套）。删掉的文件用 `keepDeletedFile` 记下 |
| **改垃圾桶或删除到回收站的流程** | 1、2、3.2、4.2 | 原图只经 `services/recycleBin.ts` 放进 Windows 回收站，进不了就失败，不能加彻底删除的后备；删哪些文件只按服务端 `trash.deleteKind` 的记录，不用网页传来的类型；删除前核对 `trash.filesAtAdd` 与当前文件的路径、大小、修改时间，以及确认时的整桶 `rev`（改任何一张的 `deleteKind` 都会变）和各类文件个数，对不上整次不删；放入后文件配对有变化的不删；有实况视频时先核对全部文件，再用 `liveProblem` 重新列文件夹、重新读标识，按扫描的规则（`liveGroups`）确认视频仍归这张照片，然后先删视频、后删照片，视频没删成就不动照片；旁边有标识相同却还没配对的 MOV 时也不删，除非它按规则归排在前面的同名照片（那张可以没入库）；照片自己没有标识时不看旁边的 MOV；标识读不到不等于不相同，读不到就不删；读旁边文件的标识前先经 `bin.inspect`，不触发云端下载；只删一份时也核对保留文件；在 Windows 文件操作前再次核对大小和修改时间，拒绝过长或有路径段以点、空格结尾的路径；文件确认进了回收站才改数据库；删除任务登记为 `delete`，与扫描同走读硬盘线；删除进行中拒绝移除图库和重置（`hasActiveTask('delete')`） |
| **改缓存命名**（`utils/cacheNames.ts`、后缀、目录、URL 格式） | 3.3、3.4 | 3.3 列出的所有使用方一个不漏；`libraryStorage.ts` 的 `scanStorage()` 同时决定占用统计与残留清理范围，改了会把在用文件算成残留并误删；旧文件怎么迁移（参考 `services/cacheMigration.ts`）；重置要清到新目录 |
| **改筛选条件格式**（`PhotoFilter` 增删改字段、`folders` 规范化） | 3.2、3.4、4.2 | `albums.filter` 和 `dismissed_suggestions.filter` 里已经存着旧格式：`validateFilter` 遇到不认识的字段会抛 400，`parseStoredFilter` 读库时再抛「筛选条件已损坏」，会让整个相册列表打不开，所以删字段、改名必须带迁移，只加可选字段才是安全的；路径类字段同步改重映射；同时改命令行 `server/cli/lib/filters.mjs`、前端 `albumFilter.ts`、`galleryFilterUrl.ts` |
| **新增引用照片 id 的表或字段** | 2、4.2 | 先定三件事：有没有外键（照片没有，照片整行删除又重新插入，不要指望级联）；删照片时留还是清；重扫回来要不要恢复。照片行上的新手动数据要在 `keepDeletedPhoto` / `applyDeletedMarks` 里补上，单独成表的要在 `purgeDeletedPhotos` 里登记到期清理。写进第 2 节的表；用户数据登记到 4.2。引用的是地点组 id 的话看 2.3 |
| **新增引用路径的表、字段或设置** | 3.2、3.4 | 写进 3.2；搬家流程里加上重映射；比较路径用 3.4 里已有的工具，选哪套规则要写清 |
| **新增派生列** | 4.1 | 先按[新功能怎样按需处理](#新功能怎样按需处理)判断是否需要保存结果；登记重算入口；确认扫描的 `UPDATE` 要不要覆盖它；`db.ts` 里用 `ALTER TABLE ADD COLUMN` 补列 |
| **新增或修改任何表、列** | 0 | 只用 `prepareDB()` 的 `CREATE TABLE IF NOT EXISTS` + 补列，旧库要能原地升级 |

**新增这类表或字段（引用照片 id、路径、缓存文件，或属于派生 / 用户数据）时，同一个 PR 里更新本页。**

---

## 6. 维护本页

- 触发条件：第 5 节最后一行。
- 本页写的是**约定和依赖关系**，不抄代码；改了函数名、文件名就更新出处。
- 本页对应的代码范围登记在 [DOCS.md](DOCS.md) 第 3.1 节的对照表里；这些范围内的改动按第 5 节自查。

---

## 7. 按需读取与按需加载

以五万张照片为起点设计。以下七条适用于所有页面、交互、命令行和后台任务的读写流程，供设计和验收使用，不代表现版已全部实现。

1. **日常查询以图库记录为准**。浏览、检索、统计和推荐使用已入库的数据。外部文件的增删改通过扫描等明确操作同步，打开页面不逐个核对源文件。显示原图、生成预览等确实需要文件时按需读取，删除等操作前仍须复核目标文件。缓存文件是否存在、数量和实际占用遵循[统一来源](SOURCES.md)，按需查盘，共用统计快照。
2. **逐层限制字段和范围**。前端只请求并缓存需要的数据，接口只返回必要字段和范围，数据库查询限定行和列，文件只读必要部分。能用缩略图或预览时不读原图。启动只准备必要索引和首屏数据，不能把全库详情提前到启动时读取。预取限定范围和并发量。
3. **持久化昂贵且能长期复用的结果**。跨次启动复用有效结果，避免每次进入页面重新计算。缓存要能从原始输入重建，不能把用户手动保存的内容当作缓存清理。
4. **按相关输入决定是否更新**。明确每项结果依赖哪些记录、设置和计算规则。返回页面或收到无关改动通知时复用有效结果，相关输入变化时才使对应结果失效。
5. **优先局部增量更新**。写入后只重算、传输和刷新受影响的部分。例如后台补缩略图时，先找出缺失或失效的项，只为这些项读源文件。确需处理全库时可分块遍历，不能漏项。
6. **允许手动刷新**。需要主动核对或重算时，可复用已有扫描、补齐或刷新入口，范围随操作确定。无需给每个页面增加刷新按钮。
7. **耗时任务与交互分离**。扫描、批量计算和缓存重建放到后台，避免阻塞界面主线程和服务端事件循环。页面不等全库准备完才允许操作。进度只推送或查询任务状态、完成量等轻量数据，不能轮询整库来推算进度。

### 新功能怎样按需处理

开始前先看结果由什么决定，再照着现有功能做。代码在 `server/src/services/`，测试在 `server/test/`。

| 结果由什么决定 | 做法 | 参考代码 | 自动测试 |
|---|---|---|---|
| 只看这张照片，如公共节日、年份、相机 | 不保存结果，打开页面时直接查 | 画廊按日期筛选 `photoFilter.ts` 的 `filterClauses()` | `capture-store.test.ts` |
| 还要看别的照片，如按地点分组 | 数据库自动记下变化，共用步骤只整理受影响的照片和组 | 地点组 `places.ts` 的 `settlePlaces()` | `place-pending.test.ts` |
| 每次都要看全部照片，如搜图、统计张数 | 单独开线程计算，输入没变就复用上次结果。把依赖的表和列登记在 `readRevision.ts` 的 `inputs` 里，漏登记会一直显示旧结果 | 找相似 `ai/findPhotos.ts` 的 `createFinder()`、相册条件 `albumRead.ts` 的 `readPage()` | `find-photos.test.ts`、`page-reading.test.ts` |
| 要逐张读照片文件，如生成缩略图、识别 | 只处理缺少或过时的项。分批做，每批之间让出主线程，允许取消。耗时长的还要能暂停和继续 | 智能识别 `ai/index.ts` 的 `batch()`，补齐缩略图 `thumbBackfill.ts` 的 `runThumbBackfill()`（可取消，不能暂停） | `cache-rules.test.ts`、`ai-library.test.ts` |

第二类照地点组登记变化。在 `placePending.ts` 的 `preparePlacePending()` 里用触发器把照片编号和新旧组号记入 `place_pending`、`place_pending_groups`，新增输入列也要监听。地点组触发器会自动换新。其他模块用 `IF NOT EXISTS` 建的触发器不会自动换新，改定义时先删旧的再建，并加旧库升级测试。

各入口只调用共用步骤。扫描在 `scan.ts` 的 `scanOnce()` 收尾时调用，垃圾桶删除和移除图库经同文件的 `settleAfterRemoval()` 调用，填地点和撤销经 `placeFill.ts` 的 `regroup()` 调用。

**每次提交自动跑以下三项。** 大图库测量只在[验收](#验收方法)时做。

1. 随机增删、修改照片，每轮都和全部重算的结果比对，必须相同。个别例外写明原因。见 `place-pending.test.ts`。
2. 从数据库读取照片列名，逐列修改，每改一列就比对复用和重算的结果。[reuse.test.ts](../server/test/reuse.test.ts) 本机单独运行约 11～15 秒。新增列会自动测到，新增的复用结果要加进它的 `read()`。
3. 扫描或识别正在进行时，功能仍能正常使用。见 `ai-library.test.ts` 中扫描打断后台识别时的搜图和文字识别测试。

### 读取与刷新的边界

- **启动**。正常启动时先打开数据库、升级表结构、订阅识别和比较事件并读取比较基准，再监听端口。只有进入画廊才需要等待精简排版索引，其他页面各自按需读取。第一个页面绘出主要内容后由 `useFirstPage` 通知后端；监听后 10 秒仍未收到通知也会开始。`afterFirstPage` 只执行一轮，分别清理到期删除记录、检查待补拍摄时间、继续未完成的人物分组、恢复人物任务、连接识别服务并继续未暂停的识别。
- **完整范围**。检索、筛选、排序和跨区间选择按操作指定的完整范围计算，不能局限于已加载项。全库搜索和统计优先用索引、聚合，只返回所需结果。判断规则沿用[统一来源](SOURCES.md)。
- **读取时补封面**。普通相册和图库正常读取可按编号校验已有选择，只为缺位查询候选并通过 `autoCovers.ts` 的 `saveMissing` 补写。选图不持写锁，提交前发现其他连接已写入则重读，写锁忙时暂存在内存，下次读取再试。相册设置预览和命令行试运行只读。图库没有扫描完成时间且有活动扫描任务时，该图库及包含其照片的相册只展示，不固定，手选和相册主动重选仍保存。命令行删除相册未确认时用 `?preview=1` 读取。
- **非核心且计算成本低的派生结果**可不落库，也无需在各处写入逻辑中添加刷新触发器。例如相册页优先显示相册集和封面，主内容显示后约 300 至 500 毫秒，由建议模块异步刷新一次建议草稿。用户提前点开时立即读取并取消待执行的刷新。若请求已发出或本次已有有效结果，直接复用。此例外只适用于可重算的草稿，不包括用户已确认的操作。
- **相册墙**。前端只在当前墙面共享列表和散页概览，刷新时替换。卡片按视口分批查缩略图，背景只取样本，建议入口和面板共用当前结果。内页在照片列表为空且未加载时调用 `store.fetchAll()` 读取精简排版索引，再按成员和用途补齐字段。不要把这项依赖带回墙面。
- **相册统计**。`albums.ts` 的 `currentStats` 按数据库连接在内存中复用各册统计和散页概览。用 `readRevision('albums')` 跟踪照片、相册和手动成员的变化，版本改变后按需重算。固定封面不参与统计。事务内跳过缓存，普通相册封面另行核对。
- **页面查询**。`albumRead.ts` 的工作线程按请求打开只读事务，发送结果前关闭连接，空闲时不保留数据库映射。相册条件、相册预览、地点组和年度封面按主连接各复用最近一次结果，依赖见 `readRevision.ts` 的 `places`、`preview` 和 `years`。搜图按查询向量摘要、筛选、排除项、模型和 `clip` 版本复用最近一次排名，向量逐行读取，照片或识别结果变化时仍返回本次快照但不缓存，换模型、换库或取消时丢弃在途结果。相册预览和年度封面都受图库高像素预览方式影响。取消搜图时停止等待，已发给服务的推理保持连接，仍由识别任务负责停止。
- **文件映射的风险**。数据库所在硬盘发生读取错误时，普通读取可以将错误返回给当前请求，仅该请求失败。映射读取发生同样的错误时，SQLite 无法将它作为普通错误处理，整个软件可能退出。详见 [SQLite 的文件映射说明](https://www.sqlite.org/mmap.html)。
- **相册读取**。`albumRead.ts` 在工作线程的只读事务中查建议、内页成员编号、各预设的建议条数和参数预览。离页、关闭预设管理或新请求替换旧请求时，取消对应的排队或计算。`idx_photos_album` 供手动相册汇总城市、日期和成片数，`idx_photos_final` 供散页从全部成片中排除已收照片，`idx_photos_backdrop` 供背景从有缩略图的照片中优先取成片、再补其他照片。
- **重复与相似**。`compareLibrary.ts` 的 `librarySnapshot` 按分组、忽略记录和硬链接别名收集编号，一次查询核对 `storageKey`、`fileSize` 和 `lastModified`，排除已移出、进垃圾桶或版本不符的照片。`compareView` 应用忽略记录后只返回剩余分组的成员和别名。核对数按照片编号与文件版本、垃圾桶、比较索引和模型变化重算，不能用统计或快照代替操作前的原文件核对。
- **未标地点**。`placeSuggest.ts` 在内存中保留当前数据库连接的分组快照。依赖的表和列见 `services/readRevision.ts` 的 `inputs.unplaced`。只有读取列表摘要时才核对变化并按需重算，分组内容相同就沿用原版本号。扫描或查地名期间，选组和翻页沿用当前连接的快照。快照版本不符或选组时发现成员已删除，页面会重读列表，按照片编号定位，保留正在填写的内容。选中组后按该版本取完整成员编号、排版尺寸和建议，勾选与整组填写使用完整编号。`PlacePhotos.vue` 分批读取可见行和查看器当前位置附近的缩略图地址与拍摄时间，每批最多 60 张，不混用不同版本的分页。
- **足迹**。网页跨页面复用位置索引，按数据库连接标识和变更序号请求更新。服务端按编号合并变更，只补新增或更新的点，删除或失去有效坐标的照片只传编号。成片标记监听 `isEdited` 和 `portfolioPick` 的写入，只在 `isFinal` 改变时补发该点。首次读取、连接改变、其他连接提交写入导致 `data_version` 变化、序号无效或比当前落后超过 10,000 条变更时重取完整索引。夜景聚合和悬停预览所需的地名、缩略图地址随索引按字典传输，打开照片时再取原图地址。
- **画廊示例**。首屏只取排版和交互必需的数量、日期、方向校正后的宽高、照片标识等，缩略图按视口加载。需要完整 EXIF 时与打开大图并行读取，可有限预取相邻照片。正常打开和连续翻图时不得闪现「EXIF 加载中」、上一张的信息或出现布局跳动，也不能延迟显示大图来等详情。丢弃过期响应，区分字段缺失和读取失败，如实显示。

### 验收方法

在仓库根目录运行 `pnpm --filter myphotomap-server perf` 测日常操作，加 `--bulk` 测批量和清理操作。选测和对比其他代码目录见[脚本说明](../server/scripts/HowToUse.md#大图库响应时间)。

日常开发按改动范围核对读写路径、失效条件和刷新时机，检查无关改动是否引发重算、局部写入是否触发全库重读。按需选用下列检查项，无需每次都跑大图库基准。

验收时用至少五万张照片的测试库测一次，覆盖不同日期、方向、器材、标签及完整和缺失的 EXIF。在相同环境下对比改动前后，分别记录冷缓存和热缓存结果。逐项记录操作总耗时和其他页面请求的最长等待时间。其他页面最多等约 0.1 秒，超过的逐项写明原因。

1. 对每个受影响的页面、操作或任务，沿请求、接口、查询到文件读取逐层核对字段、行数、字节量和重复读取。用未加载区间内的已知样本核对检索、筛选、排序和跨区间选择。
2. 分开记录启动到可操作的时间、首屏请求数与传输量及耗时、返回原处的耗时和重复请求。打开大图和连续翻图时分别记录画面与详情到达时间，观察信息是否对应、布局是否稳定，并验证缺失和读取失败两种情况。
3. 对比后台空闲与任务运行时的 CPU、内存、磁盘读写和前台响应时间，检查预热、预取和增量刷新是否抢占当前操作的资源。

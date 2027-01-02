# 同一个数据只有一个来源

适用于整个软件：界面、后端查询、接口、命令行、后台任务。新增或修改任何数字、状态、判断、换算规则前先读；要普查旧代码时照第 3 节做。完整规则只写在这一页，别处引用。界面上的做法见 [UI.md](UI.md) 第 10 节。

目录：1. 规则　2. 来源清单　3. 怎么复查　4. 自动检查

---

## 1. 规则

- **一个数据、一个判断只在一个地方算**。其他地方读它的结果或调它的函数，不照着再写一遍公式、SQL 或 `if`。
- **重复了就开 Issue**：发现同一条规则写了不止一份，开 Issue 安排统一，不留到「以后顺手改」；新代码不准再写第二份（唯一的例外见下面「第二份」）。
- **放在哪里**：依赖数据库或跨图库的放服务端（列、查询片段、服务函数），前端和命令行通过接口取。命令行只读接口，不自己推。
- **前后端分工**：
  - 分类和判断（例如一张照片算不算广角、属于哪个时段、地点显示什么名字）由后端算好，界面只显示结果。
  - 由界面已经取到的数推出的合计、缺口（例如总数减已有），可以在前端算，放一个共用函数；给照片、图库分类或下判断不算这一类。
  - 单纯的显示格式（例如文件大小写成 MB 还是 GB）留在前端，但只保留一份。
- **第二份**：只有界面必须当场算的分类和判断，才能在前端（`web/` 不引用 `server/`）留第二份。两边注释写明为什么必须当场算、互相指明另一份在哪，并配测试比对两边结果。
- **缓存文件以硬盘为准**：缓存文件有没有、有几个、占多大，看硬盘上真实存在的文件。后台统计一次并记住结果，各处共用这一份，不要每次显示都扫硬盘。
- **改完要通知**：任何改动（写入、清理、改设置、改名、后台任务）完成后，通知受影响的地方更新变化部分。非核心且计算成本低的派生结果可由模块自行刷新，适用条件见[数据读写与刷新原则](DATA.md#7-按需读取与按需加载)。统计是延后重算的，等重算完再通知，不能让界面重读到旧的统计。

  | 做了什么 | 发哪种通知 | 谁会重读 |
  |---|---|---|
  | 相册的任何改动、照片的成片标记、星级和标签 | `albums-changed`（成片标记、星级、标签带 `photos`，只含改了的照片和改了的那一项） | 相册墙、内页、已移出面板、选相册弹层、查看器里的相册数、建议；照片 store 只改这几张的标记 |
  | 改地名、撤销改名 | `photos-changed`（带 `rev`、`photos`） | 照片 store 只改这几张 |
  | 填地点、纠偏、清除或撤销填地点，增删改常用地点 | `routes/places.ts` 的 `announce` 发 `photos-changed` 和 `suggestions-changed`。前者始终带 `rev`，最多 500 张时带 `photos`，涉及重新分组时另带 `moved`。超过 500 张时只带 `rev`。改到相册条件时另发 `albums-changed`（填地点类看 `albumsChanged`，常用地点看 `albumsRenamed`） | 照片 store 按需更新或重读，建议抽屉和相册同步更新 |
  | 重新获取或清除地名、改成片文件夹 | `photos-changed` | 整体重读照片：画廊及筛选、相册内页、两个地图页、分组页等。相册墙背景按新概览重新取样 |
  | 移除图库、更改图库位置、重置数据库 | `photos-changed`（带 `invalidated: true`）+ `suggestions-changed` | 同上，加建议抽屉与预设管理 |
  | 清理迷你缩略图 / 占位图 / HEIC 转换 / 高像素预览 | `photos-changed`（统计算完另发 `storage-changed`） | 整体重读照片；图库页重读占用统计 |
  | 切换高像素预览方式 | `libraries-changed` + `photos-changed` | 图库页、缓存上限栏；整体重读照片 |
  | 开关迷你缩略图 / 占位图 / HEIC 转换 / 地名 | `libraries-changed` | 图库页、缓存上限栏 |
  | 改按需缓存上限 | `libraries-changed`（清掉了预览时另发 `photos-changed`） | 图库页、缓存上限栏；整体重读照片 |
  | 改常驻地 | `suggestions-changed` | 建议抽屉 |
  | 预设的任何改动 | `presets-changed` + `suggestions-changed` | 建议抽屉、预设管理 |
  | 确认、批量收入、合并建议 | `albums-changed` + `suggestions-changed` | 相册各处、建议抽屉 |
  | 忽略、取消忽略建议 | `suggestions-changed` | 建议抽屉 |
  | 放进垃圾桶、恢复、改要删的文件（默认的或某一张的）、扫描清理垃圾桶或移动、更新照片 | `trash-changed` | 垃圾桶 store：画廊垃圾桶按钮的张数、画廊卡片和相册内页的标记、查看器、垃圾桶页；清单版本变化时年度画册重选配图 |
  | 删除照片（后台任务结束） | `task` + `trash-changed` + `photos-changed` + `albums-changed` + `suggestions-changed`（`services/trash.ts` 的 `settle`，删成与否都发） | 任务菜单、垃圾桶 store、整体重读照片、相册各处、建议 |
  | 已删除照片的保留记录到期清除（首屏后或监听满 10 秒，之后每天） | `albums-changed`（清掉了才发；扫描开始前的清除随扫描的通知） | 相册各处 |
  | 关掉确认框、全部恢复、重置数据库 | `confirms-changed`（`routes/config.ts`、`routes/reset.ts`） | 各窗口重读关掉了哪些确认框（`appEvents.ts` 调 `loadConfirms`；断线时先按全部未关掉处理，重连后重读） |
  | 智能识别的开关、批量识别方式与本轮回退、同时处理张数、暂停、换模型、连接状态、识别进度、清除结果 | `ai-changed`（`appEvents.ts` 的 `subscribeAiEvents`，重连也通知） | `web/src/composables/ai.ts` 的 `aiState` 由 `useAi` 订阅，首屏绘出后 `allowAi` 允许首次读取，随后按通知重读。删除和重连时保留旧状态，成功才替换。人物、重复与相似和后台任务菜单直接调 `refreshAi`，图库和智能识别设置直接调 `recheckAi` 检测连接并取得状态，图库页、设置、搜索类型、人物页和左下角的进度都跟着变；带 `progressOnly: true` 的识别进度和完成通知不转发为 `mpm-ai-changed`，画廊搜索、筛选和大图不重查。选定新模型和全部识别完成后切换到新模型时各发一次完整通知。订正文字、移除场景标签、清除结果等通知及重连仍触发重读 |
  | 人物的任何改动（移动、拆分、移出、合并、隐藏、撤销、改名）、重新识别、清除、换用识别服务 | `people-changed`（识别过程中也会发） | 人物页、独立窗口和已打开的大图通过 `usePeople` 收到通知后重读当前列表或详情。普通识别进度不触发人物重读，通知重读也不触发整理 |
  | 加入选片夹（含中途失败）、改选片夹存放位置；扫描结束时库里有选片登记 | `picks-changed`（`routes/picks.ts`、`scan.ts`） | `web/src/composables/picks.ts` 的 `usePicked` 重新核对：画廊卡片标记、大图的加入按钮、选片夹窗口和设置示例；不带 `photos` 的 `photos-changed` 和重连同样重读 |
  | 后台任务（扫描、查地名、各类补齐、取消） | `task`。扫描清理照片记录或合并同名 JPEG 和 RAW 时，`scan.ts` 用 `removed` 统计撤下的记录，`cleaned` 只统计清理的缩略图。即使合并后清理旧缓存失败，`removed > 0` 时仍发一次带 `invalidated: true` 的 `photos-changed`。扫描和查地名有改动时另发 `albums-changed`，统计算完发 `storage-changed` | 任务菜单、图库页、相册各处。`SettingsCenter.vue` 收到扫描完成通知时，若 `removed > 0` 就不重复读取照片。足迹在扫描或查地名完成、取消或失败后重读一次位置 |

  - 操作成功才通知，失败不通知（重新查询地名例外：中途出错但已经写进一部分时照样通知）。
  - 新页面用现成的订阅方式（`web/src/composables/appEvents.ts`、`web/src/utils/suggestionsApi.ts`，照片数据直接用照片 store，垃圾桶用 `web/src/stores/trash.ts`），不要定时去查。垃圾桶 store 另在收到不带 `photos` 的 `photos-changed` 时重读，因为移除图库、重置会让垃圾桶里的照片消失而不发 `trash-changed`。
  - 断线重连后整体重读一次，断开期间的通知收不到。
  - 后端新增会改数据的接口，要在 `server/test/route-notifications.test.ts` 登记：发哪些通知，或为什么不用发。漏登记测试会失败。
- **口径可以不同，但要写明**：名字或注释里说清楚各算的是什么（例如含不含残留缓存）。没写明的差异按算错处理。
- **新增显示或使用位置前**先搜字段名找现成的来源；没有就先抽出来，新旧两处一起改用它。
- **新增来源、换来源、改函数名或文件名时，同一个 PR 更新第 2 节的表**。

---

## 2. 来源清单

只收已经统一、在代码里核对过的。「自动检查」里：**防绕过**指别处另写一遍时测试会失败；**行为**指只测来源本身算得对；**两端比对**指测前后端镜像一致。

| 数据 / 判断 | 唯一来源 | 谁在用 | 自动检查 |
|---|---|---|---|
| 画廊排版索引与原片对应的成片 | `server/src/services/photoIndex.ts` 的 `photoIndex` 优先使用有效的 `gallery_layout` 缓存，未命中时从只读快照重建。字段和失效条件见下方[画廊照片读取范围](#画廊照片读取范围) | `web/src/stores/photos.ts` 读取索引，`server/src/routes/photos.ts` 用 `photos.originalPhotoId` 的非空索引反查成片，按拍摄时间、编号升序返回 | 行为：`server/test/photo-index.test.ts`、`server/test/layout-cache.test.ts` |
| 按用途补充的照片信息 | `server/src/routes/photos.ts` 按[用途和成员范围](#画廊照片读取范围)返回字段，单图详情沿用照片列表的编号查询。`web/src/composables/photoFields.ts` 校验数据库标识，单图另核对照片编号和选片版本，标记以照片 store 为准 | 画廊、相册、首页跑马灯、轨迹匹配、选片夹、重复与相似、大图查看器 | 行为：`server/test/photo-index.test.ts`（单图详情） |
| 场景标签、匹配依据、已分类张数、可补齐的范围 | `services/scenes/rules.ts` 的 `rules`、`compatible`、`verifiedDevice`、`unit` 和 `score`；`services/scenes/index.ts` 的 `inspect` 复用 `ai/store.ts` 的 `selection` 读取已有结果（与图库开关无关），补分类和写分前再核对一次，按实际推理设备、当前类别版本、未舍入平均分与人工排除判断 | `/api/scenes`、画廊筛选和大图。更新分类与排除后发 `ai-changed`。`web/src/components/scenes/useScenes.ts` 的 `capture` 和 `restore` 只在同一图库恢复选择，按当前范围重读结果 | 行为：`server/test/scenes.test.ts`、`route-notifications.test.ts`、`scene-restore.test.ts` |
| 批量识别的可用性、建议、选择、显存估算和本轮回退 | `server/src/services/ai/index.ts` 的 `batchState` 读取 `linkStatus()` 的共驻能力和容量、已开启项的模型、`aiBatchMode` 和 `activeRun`。只有成功响应明确报告 `oom` 才提示显存不足 | `AiState.batch`，设置或回退变化发 `ai-changed` | 行为：`ai-library.test.ts`、`route-notifications.test.ts` |
| 智能识别的全部状态：三项功能、每个图库的开关与张数、正在识别哪一项、有没有暂停 | `server/src/services/ai/index.ts` 的 `aiLibrary.state()`，重连后继续用 `resumeAi`。每次 `aiLibrary.state()` 只读一次 `libraryRoots()`，含 MT 人物识别。批量模式复用各项的已保存开关 `saved`，运行状态复用本次人物进度。本机服务和 Immich 的分库计数用 `ai/store.ts` 的 `countByRoot`，不关联地点表。它和 `faceTask.ts` 的 `faceCounts` 都用 `ai/progressCounts.ts` 按图库和模型增量更新，状态接口首次读取时由 `peopleAi.ts` 的 `prepareRecognitionStatus` 分段统计。单次执行设备由 `client.ts` 的 `deviceOf` 读取，仅信任 v1 本次响应头 `X-PhotoMap-AI-Device`，缺失、无效或兼容连接均返回 null | `/api/ai/state`、各识别模块。前端只有一份：`web/src/composables/ai.ts` 的 `aiState`，变化后发 `ai-changed` | 行为：`server/test/ai-library.test.ts`、`ai-settings.test.ts`、`ai-immich.test.ts` |
| 一个图库的某项识别开没开、新图库要不要开 | `server/src/services/ai/store.ts` 的 `switches`，修改只走 `saveSwitches`，已开启的图库取 `enabledRoots` | 队列、图库页、人物页、搜索类型 | 行为：`server/test/ai-library.test.ts` |
| 智能识别的单库与跨库剩余时间 | `server/src/services/ai/timing.ts` 的 `RecognitionTiming` 按本轮实际处理间隔计速。待处理张数取 `ai/store.ts` 的 `countByRoot`，MT Photos AI 取 `faceTask.ts` 的 `mtLibraries`。单库按当前图库估算，后台按同一项已开启的图库合计。切换图库重置单库计时，恢复识别重新计时 | `aiState` 中图库和识别项各自的 `etaSeconds`，未提供时隐藏，null 表示正在估算。`web/src/components/ai/status.ts` 的 `recognitionEta` 统一格式，图库列表、关系图详情和后台任务共用 `AiProgressText.vue` | 行为：`server/test/ai-timing.test.ts`、`ai-library.test.ts` |
| 后台识别的准备数量、解码像素、交互优先和等待图库任务 | `server/src/services/librarySettings.ts` 的 `getAiPreparation` 提供选项、内存估计和当前张数，`setAiPreparation` 保存选择，未选时用 `recommendedAiPhotos` 按 `getCpuThreadInfo` 和系统总内存建议的张数，与扫描线程无关。`ai/prepare.ts` 的 `preparationLimits` 按当前张数分配解码预算，改动后已开始的先交完，下一批用新值。`decodedPixels` 和 `preparePage` 限制解码和预备数量，输入画面与长边取 `faceTask.ts` 的 `readAnalysisInput` 和 `ANALYSIS_EDGE`。推理由 `inference.ts` 的 `background` 让交互先行。`tasks.ts` 的 `libraryWork` 通过 `tasks.ts` 的 `hasActiveTask`、`onTaskChange` 判断何时暂停和恢复 | 设置 → 智能识别、后台识别队列。准备前和写入前用 `store.ts` 的 `plannedPhoto`、`samePhoto` 复核范围、已有结果和画面版本 | 行为：`server/test/ai-library.test.ts` |
| 何时重新核对识别模型 | `server/src/services/ai/link.ts` 的 `verifyModel`、`needsRecheck` 和 `forgetModels`，以 `client.ts` 的 `modelKey` 和 `socketOf` 确认模型及连接。兼容协议样例复查间隔只在 `IMMICH_PROBE_MS` 定义 | `ai/index.ts` 的 `batch` 标记首张，后台识别、单张和搜索共用 `inference.ts` 的 `inferChecked`。断线、服务报错、换模型后重新核对 | 行为：`server/test/ai-library.test.ts`、`ai-immich.test.ts` |
| 换模型后什么时候换上新结果 | `server/src/services/ai/index.ts` 的 `batch` 和 `store.ts` 的 `losesPrevious`：原来有结果的照片还没识别好或失败时不换。是不是正在换用 `switching` | 换模型、换人物识别服务、搜索用哪份结果 | 行为：`server/test/ai-library.test.ts`、`people-ai.test.ts` |
| 智能识别各处写的状态文字、张数、重试和清除的张数 | `web/src/components/ai/status.ts` 的 `libraryView`、`cellText`、`totalsOf`、`modelView`、`retryLabel`、`clearCount`，左下角的进度用 `aiJob`，只写张数的地方用 `gapReason` 说明为什么没识别全。组件不自己拼文字、不自己加总 | 图库页的列表、表格和关系图，`SettingsCenter.vue` 的任务列表，重复与相似页 | — |
| 识别服务连没连上、用不了的原因 | 后端 `server/src/services/ai/link.ts` 的 `linkStatus`（已连接、正在连接、原因、模型清单，检查间隔也在这里定）。前端文字只由 `web/src/components/ai/connection.ts` 的 `linkProblem` 给出，搜索类型能不能用由 `web/src/components/nav/searchBlocked.ts` 的 `blockedReason` 判断 | 图库页、设置、搜索类型 | 行为：`server/test/ai-connection.test.ts`、`ai-settings.test.ts` |
| 模型的显示名、标记、下载百分比、来源 | `web/src/components/ai/models.ts` 的 `modelName`、`modelTag`、`downloadPercent`、`modelSources`。能选哪些模型取 `aiLibrary.state()` 的 `options` | 图库页、设置 | 行为与前后端对照：`server/test/ai-settings.test.ts` |
| 关系图里智能识别的连线怎样算开启、拖线后开关哪些图库 | `web/src/components/library/aiWires.ts` 的 `aiWireStates`、`planAiWire`。总线接没接上只影响显示，存在浏览器的 `libraryAiMainLines` | 图库页关系图 | 行为：`server/test/library-ai-wires.test.ts` |
| 要识别哪些照片、照片版本与已识别张数 | `server/src/services/ai/store.ts`：`eligible`（哪些照片能识别）、`plan`（开启的图库，换模型时再加上以前识别过的照片）、`selection`、`count`、`countByRoot`，失败只用 `FAILED` 判断，画面版本见 `schema.ts` 的 `fingerprint` | 队列、进度、向量与文字查询 | 行为：`server/test/ai-library.test.ts` |
| 本机识别服务的连接来源、地址与认证 | `server/src/services/ai/connection.ts` 的 `connectionStatus` 和 `connection`。Windows 自动连接由 `peer.ts` 的 `createAccountAgent` 核对当前连接的对端进程所属账户，无法核对不发请求，核对限时只在 `VERIFY_MS` 定义 | 连接、模型管理、推理 | 行为：`server/test/ai-connection.test.ts` |
| 原版 Immich ML 兼容协议、可选映射与模型身份 | `server/src/services/ai/immich.ts` 的 `immichConnection`、`immichStatus`、`selectedModels` 和 `immichModel`，由 `client.ts` 的 `capabilities` 用合成样本核验 | `/api/ai/state`、连接检查、搜图与照片文字识别。旧协议无模型管理与人物识别 | 行为：`server/test/ai-immich.test.ts` |
| 识别模型各组件的下载来源 | `server/src/services/ai/client.ts` 的 `listModels` 和 `displaySources`，角色来自 `contracts.ts` 的 `modelSourceRoles`。多来源仅供展示，缺省沿用 `source` | 模型清单 | 行为：`server/test/ai-connection.test.ts` |
| 本机识别服务的能力、模型兼容性和推理格式 | `server/src/services/ai/client.ts` 的 `capabilities`、`modelKey`、`predict`，地址和密钥沿用 `faceClient.ts` 的校验 | 搜图、文字和人脸模块 | 行为：`server/test/ai-client.test.ts` |
| 照片上能复制和搜索的文字 | `server/src/services/ocr/lines.ts` 的 `linesOf`、`readText` 和 `findText`。原文按行保留，订正以画面版本和原文、文字框核对；只用 `searchKey` 转简体、统一大小写和空白。查找范围见下一行 | `/api/ocr`、画廊搜索和大图文字面板。保存、订正或清除后发 `ai-changed`，临时提取不写库 | 行为：`server/test/ocr.test.ts`、`route-notifications.test.ts` |
| 画廊按照片文字查找的命中行、已识别张数和未搜索原因 | `server/src/services/ocr/gallery.ts` 的 `galleryText`。画廊条件用 `filterToSql`，拍摄顺序用 `orderLimitSql`，查找范围是全部已识别的照片，与图库开关无关。逐行匹配沿用 `lines.ts` 的 `searchKey` 规范化规则，当前页及需核对订正的照片由 `linesOf` 读取框。已识别无字算可查，不能识别、未识别和失败分别计数。`useGalleryText.ts` 用 `coverage.total - unavailable - searchable` 判断是否有尚未识别的照片（含失败），点开时才取清单 | `POST /api/ocr/gallery`，命中照片与未搜索照片分别分页 | 行为：`server/test/ocr.test.ts` |
| 是不是成片 | `photos.isFinal` 计算列；定义只在 `server/src/db.ts` 的 `FINAL_EXPR` | 相册、筛选、分面、建议、照片查询与统计、图库成片数、命令行、前端 | 防绕过：`server/test/final-rule.test.ts` |
| 照片的星级（1～5，没打星为空） | `photos.rating`。打星、清除和撤销都走 `server/src/routes/photos.ts` 的 `setRatings`（返回各自原来的星级和写入值，撤销在事务内核对当前值，跳过已变更或不存在的照片），界面只经 `stores/photos.ts` 的 `setRatings` 写。画廊里选中多张时亮几颗、会改几张由 `web/src/components/rating/usePickedRating.ts` 算；连拍卡片显示组里最高的星级，由 `GalleryCard.vue` 算 | 大图、画廊卡片和操作条、筛选、相册、图库封面、命令行 | 行为：`rating.test.ts`；扫描、移动、删除后还原：`trash.test.ts`、`raw.test.ts`、`scan-moved.test.ts` |
| 星级条件的含义和写法 | 条件里的 `rating`：1～5 是这么多星及以上，0 是没打星。匹配见下面「是否匹配」一行；文字由 `web/src/utils/filterSummary.ts` 的 `ratingLabel` 写，命令行另有 `format.mjs` 的 `describeFilter` | 画廊和相册的筛选、条件行、网址（`star`）、命令行 `--rating` | 两端比对：`filter-single-source.test.ts`；写法：`rating.test.ts` |
| 照片的标签 | `photos.userTags`。加、去掉和撤销都走 `server/src/services/tags.ts` 的 `setTag`、`restoreTags`（撤销在事务内只核对并还原本次改动的标签，保留其他标签的新改动。JPG 和 RAW 合并时由 `mergeRawTags` 先取 JPG 再取 RAW，按原顺序去重后一次写回），界面只经 `stores/photos.ts` 的同名方法写。选中多张时会改几张由 `web/src/components/tags/TagPicker.vue` 算；连拍卡片显示整组用到的标签，由 `GalleryCard.vue` 算 | 大图、画廊卡片和操作条、筛选、相册、命令行 | 行为：`tags.test.ts`；扫描、移动、删除后还原：`trash.test.ts`、`raw.test.ts`、`scan-moved.test.ts` |
| 用过的标签和张数 | `web/src/utils/photoTags.ts` 的 `countTags`：从已读进来的照片数出来，不另存。全部照片的是 `stores/photos.ts` 的 `tags`，相册内页只数本相册的 | 加标签的小窗口、画廊筛选弹窗、按条件收录的相册、相册内页筛选 | `tags.test.ts` |
| 哪些写法算同一个标签 | `services/filterDefs.ts` 的 `tagKey` 和 `uniqueTags` 忽略大小写与空格，去重保留首次写法。SQL 的 `tag_key` 调用同一函数，`services/tags.ts` 选用已有写法。`web/src/utils/photoTags.ts` 有一份，供输入、网址和相册内页即时判断 | 加标签 | 两端比对：`tags.test.ts` |
| 标签条件的含义和写法 | 条件里的 `tags`：按 `tagKey` 完整匹配，有其中任意一个就算。匹配见下面「是否匹配」一行；文字由 `web/src/utils/filterSummary.ts` 的 `formatTagChip` 写，命令行另有 `format.mjs` 的 `describeFilter` | 画廊和相册的筛选、条件行、网址（`tag`）、命令行 `--tag` | 两端比对：`filter-single-source.test.ts`；写法：`tags.test.ts` |
| 选片夹各级目录、张数和实际格式 | `server/src/services/picks.ts` 的 `pickDetails` 核实登记，同一目录按照片合并格式。`web/src/utils/pickFolders.ts` 的 `pickTree`、`filterPickTree` 用实际存放目录分层，`photoCount` 每级按照片 id 去重，`viewKey` 用登记键区分多处存放的同一张 | 选片夹目录、搜索、网格和大图；`web/src/composables/picks.ts` 的 `picked`、`pickedLabel` 由同一份 `pickDetails` 按照片 id 合并格式，供画廊卡片标记、大图和对照的加入按钮 | 行为：`pick-folders.test.ts`、`picks.test.ts` |
| 加入选片夹时放哪个文件、放到哪里、能不能加入 | `server/src/services/picks.ts` 的 `planPicks`（格式偏好与只有一种格式时的回退、各项拒绝原因）和 `placeOf`（原图旁新建 `MyPhotoMap_picked` / 指定文件夹下的完整层级，`sameDestination` 复用已核实的旧去向，含旧 `picked`）。设置里的「示例」由 `pickFolderInfo` 调同一个 `placeOf` | 批量加入、大图单张加入、选片夹设置的示例 | 行为：`picks.test.ts` |
| 选片随目录移动时是否更新登记、排除重复收录 | `server/src/services/picks.ts` 的 `planPickMoves` 核对软件创建的登记、扫描身份、目录身份、链接数和实际文件。扫描和重选图库外指定根可先后进行，按 `pick_sources` 暂存的旧路径或 `pickFolder` 指定的根核实另一端。`applyPickMoves` 只提交两端核实且原图未动或已唯一配对的登记。原目录与旁边的选片夹都消失时，`needPeer` 标记的单文件只允许普通移动配对，须有另一张身份相符的照片独立配对到相同起止目录，不更新选片登记 | `scan.ts` 的 `detectAndApplyMoves`，`setPickFolder` 重选同一指定根 | 行为：`scan-moved.test.ts`、`picks.test.ts` |
| 选片格式偏好 | `web/src/composables/picks.ts` 的 `pickMode`、`rememberMode`（`localStorage` 的 `pick-mode`，默认 `raw`） | 批量加入弹框的初始值、选片夹设置、大图单张加入 | — |
| 路径规范化与比较 | `server/src/utils/folderPath.ts`、`web/src/utils/folderPath.ts`（镜像）的 `normalizeFolderPath`、`pathCompareKey`、`samePath`；细则见 [DATA.md](DATA.md) 3.4 | 扫描、维护、图库设置、任务、文件夹筛选、图库页 | 两端比对：`path-compare.test.ts` |
| 图库 / 文件夹显示名 | `server/src/utils/folderPath.ts`、`web/src/utils/folderPath.ts`（镜像）的 `folderDisplayName`（`libraryName`、`folderSelection.ts` 只是转出它）。添加图库时刚选中的文件夹、任务和照片信息里的根路径要当场显示，所以界面留一份 | 图库列表与提示、任务、文件夹筛选、相册条件、查看器 | 两端比对：`library-rules.test.ts` |
| 传入的路径对应哪个图库根 | `server/src/services/libraryRoot.ts`（`resolveScanRoot`、`resolveExistingLibraryRoot`、`libraryRootClause`） | 扫描、查询、维护、移除、重新指定位置 | 行为：`path-compare.test.ts` |
| 缓存文件名 | `server/src/utils/cacheNames.ts` | 扫描、补齐、移除图库、占用统计、预览 | 无 |
| 一张照片按筛选条件是否匹配 | `server/src/services/photoFilter.ts` 的 `filterClauses`（按维度给出 SQL 条件；整个条件是 `filterToSql`）。自动建议仅有起止日期时，在按 `DAY_SQL` 排序的照片中二分定位含首尾的范围，其他条件仍用 `filterToSql`（`suggestions.ts`，见 `suggestion-source.test.ts`）。相册内页的临时筛选用 `web/src/utils/albumFilter.ts` 的 `matchesFilter`：它只作用于已读进来的照片，每点一下要立刻反应，不能等请求；改匹配规则时两份一起改 | 相册、画廊、照片查询与统计、分面的选项张数、自动建议 | 行为与两端比对：`filter-single-source.test.ts`；另有 `folder-filter.test.ts`、`gallery-filter.test.ts`、`gear-filter.test.ts`、`focal-ranges.test.ts` |
| 地点组收录范围（`placeGroupScopes`）是否有效、怎么匹配 | `server/src/services/photoFilter.ts`：`validateFilter` 校验，`filterClauses` 只给有范围的组加「在名单里」或「不在排除名单里」，同一地点维度的国家、城市、地名不受它限制。网址和表单要在发请求前拦住损坏的范围，否则会退回收整个组，所以 `web/src/utils/filterSummary.ts` 的 `checkPlaceScopes` 留第二份校验，两边注释互指。`galleryFilterUrl.ts` 解析 `pgs` 时只调它 | 相册、已忽略的建议、画廊与网址、新建相册、分面的失效值、命令行 `--filter-json` | 行为与两端比对：`place-group-filters.test.ts`（同一组损坏范围两边都要拒绝） |
| 纠偏后相册和已忽略建议的地点组条件怎么改 | `server/src/services/placeGroupFilters.ts` 的 `moveGroupFilters` 和 `restoreGroupFilters`，由 `placeFill.ts` 在保存和撤销事务中调用。`placeFillUndo.ts` 的 `rememberFill` 和 `takeFill` 管理本次改动的旧范围与一次性凭据。见 [DATA.md](DATA.md) 2.3 | 地点页保存、撤掉手填位置和撤销 | `place-group-filters.test.ts`、`place-fill.test.ts` |
| 相机型号、镜头型号怎么从照片取（去首尾空格，纯空格算没有记录） | `server/src/services/filterDefs.ts` 的 `gearText`；SQL 里只经 `photoFilter.ts` 的 `CAMERA_SQL`、`LENS_SQL` 取，「未记录镜头」是 `NO_LENS_SQL`。数据库里的 EXIF 原值不改 | 筛选、分面、相册规则、相机与镜头显示名、统计、查询结果、命令行 | 行为：`filter-single-source.test.ts` |
| 文件名是否匹配“文件名含”、文件名或文件夹名是否匹配搜索的文字（几个条件要全部符合） | 匹配规则 `server/src/utils/fileName.ts` 的 `matchedFileName`（SQL 里是 `file_name_contains`）、`matchesNameOrFolder`（SQL 里是 `name_or_folder_contains`，文件夹从图库自己的那一层算起），同名 JPG 和 RAW 的两个文件名都查；综合搜索的两段由 `gallerySearch.ts` 的 `searchPhotos` 分别调这条规则和照片文字的查找，不另写 | 筛选条件、分面计数、画廊的「文件名和文件夹」与综合搜索、命令行 | 行为：`filename-search.test.ts`、`name-search.test.ts` |
| 哪些文件是相机 RAW、一张照片有哪些文件（「JPG + RAW」「RAW」） | `server/src/utils/rawFile.ts` 的 `RAW_EXT`、`isRawPath`、`rawKindOf`（SQL 里是 `has_raw`）；界面读照片接口的 `fileKind`（`services/raw.ts` 的 `rawLabels`），不自己看后缀 | 扫描、配对、筛选、分面、命令行、画廊角标、查看器 | 行为：`raw.test.ts`、`raw-search.test.ts` |
| 同名 JPG 和 RAW 怎么配对 | `server/src/services/raw.ts` 的 `pairRawFiles`；结果存进 `photos.rawKey` | 扫描 | 行为：`raw.test.ts` |
| HEIC 实际同时解码张数 | `server/src/services/librarySettings.ts` 的 `getHeicDecodes`，取保存的选择（没设过用默认值）和扫描线程数中的较小值 | 扫描、HEIC 转换补齐与重新生成 | 行为：`heic-decode.test.ts` |
| HEIC 解码内存估算 | `server/src/services/librarySettings.ts` 的 `heicMemoryGb`，按张数估算；`routes/config.ts` 返回各档估算值，设置页按实际张数取用 | 默认解码张数、设置 → 图库 | 行为：`heic-decode.test.ts` |
| RAW 的画面从哪里来 | `server/src/services/raw.ts`：`listRawPictures` 用随包 ExifTool **只读**列出内嵌数据和各层小图，取像素最多的一张，方向按 RAW 主信息；不按品牌分别写规则，不写任何文件。扫描做缩略图时，`scan.ts` 优先用 `fitsThumbnail` 选出的合适小图，读取或解码失败就用最大画面；其他需要原图的地方通过 `readRawImage` 或 `imageSource` 取大图，sharp 不直接打开 RAW（DNG 会被当成很小的 TIFF 打开，不报错） | 扫描、缩略图补齐、高像素预览、放大瓦片、查看器 | 行为：`raw.test.ts`、`scan-embedded-preview.test.ts` |
| JPG 能否用自带预览图做缩略图 | `embeddedPreview.ts` 的 `readEmbeddedPreview`，读取失败用原图，小图解码失败由 `scan.ts` 改用原图重试；修改和拍摄钟点由 `captureTime.ts` 的 `tagDate` 取得，相差超过一分钟用原图；修图软件名单共用 `editDetection.ts` 的 `EDITING_SOFTWARE_RE` | 扫描 | 行为：`scan-embedded-preview.test.ts` |
| 哪张照片是实况照片、视频是哪个文件 | `server/src/services/livePhotos.ts`：`liveGroups` 找同文件夹同名的 HEIC / JPG 和 MOV，`liveStateOf` 比对 Apple ContentIdentifier，相等才配对，扫描写进 `photos.isLivePhoto`、`livePhotoVideoKey`。界面只读照片接口的 `isLivePhoto`，视频的名称和大小读 `/files` 的 `video`，不看后缀或文件名。播放时按照片编号取 `/api/photos/:id/live`（地址只由 `web/src/utils/liveVideo.ts` 的 `liveVideoUrl` 拼），服务端只给配对的那个文件 | 画廊、相册、垃圾桶的角标，查看器的「实况」和照片信息，画廊和大图里的播放，删除 | 行为：`live-photos.test.ts` |
| 自带预览图算不算「预览较小」 | `server/src/services/raw.ts` 的 `isSmallPreview`，随 `/files` 接口给出 `small` | 查看器 | 行为：`raw.test.ts` |
| 相册里有哪些照片 | `server/src/services/albums.ts` 的 `membershipSql`。手动加入和移出统一由 `manualMemberSql` 判断，整本汇总、建议和散页也从这里取手动成员条件 | 相册张数、内页、封面、散页、设置与收入确认页的照片列表 | 行为：`album-*.test.ts` |
| 相册内页的成员编号和顺序 | `albumMembers.ts` 的 `albumMemberIds` 沿用 `membershipSql`（散页用 `looseSql`）和 `photoQuery.ts` 的 `orderLimitSql`，只取编号 | `AlbumDetail.vue` 按编号从照片库取排版信息 | `album-reading.test.ts` |
| 相册墙的张数、成片数、日期范围和前三个城市 | `albums.ts` 的 `albumStats` 按城市汇总成员，手动相册用 `manualMemberSql` 从相册索引读取加入记录，条件相册用 `membershipSql` | `summarize` 同时供相册墙和内页使用 | `album-reading.test.ts` |
| 散页 | `albums.ts` 的 `looseSql` 从成片中排除所有相册的成员。`getLoose` 统计张数和日期，按拍摄时间取首张，再从其余照片中均匀取两张 | 散页概览、内页和背景 | `album-reading.test.ts` |
| 一次移到或移出能否撤销、哪几张能撤、目标原有几张、跳过原因 | `server/src/services/albumMoves.ts` 的 `evaluate`（逐张核对摘要，失效标记由 `albumMoveSchema.ts` 的触发器写入）。列表 `listMoveBatches` 和撤销 `undoSplit` 都调它，逐张原因 `skips`、实际收回的 `returnedIds`、只清记录的 `excludedIds` 都由它给出，界面不自己判断 | 移动完成提示的「撤销」和描边、「已移出」面板每行的按钮、张数、标签和说明 | 行为：`album-move-history.test.ts`、`album-moves.test.ts`、`scan-moved.test.ts` |
| 软件同步改写相册条件后，哪些移动和移出仍可撤销 | `server/src/services/albumMoves.ts` 的 `withAlbumFilterRewrites` 和 `rewriteAlbumFilter`（匹配变化先记在 `albumMoveSchema.ts` 的 `collectMatchChanges`）。常用地点、填地点与地点组条件、重新指定图库位置只经这两个函数改条件，其他改动由 `move_filter` 整次失效 | 「已移出」面板、完成提示的撤销 | 行为：`place-fill.test.ts`、`place-group-filters.test.ts`、`library-relocate.test.ts`、`album-move-history.test.ts` |
| 手动移出是早期记录还是按次记录 | `server/src/services/albums.ts` 的 `RECORDED`（`listRemovedPhotos` 返回 `recorded`，`restoreEarlyRemoval` 只接受早期记录） | 「已移出」面板的「早期记录」分组和单张加回 | 行为：`album-move-history.test.ts` |
| 「已移出 N 张」的 N | `server/src/services/albums.ts` 的 `summarize` 给出的 `manualRemovedCount`（这本相册的全部手动移出，含照片已不在图库的） | 内页「已移出」按钮；面板的「N 张已不在图库」用它减去列表总数 | — |
| 相册墙背景的照片 | `AlbumWallBackdrop.vue` 按列数和各组张数分配名额，`server/src/services/albums.ts` 的 `backdropSample` 复用 `membershipSql` 和 `looseSql`，按拍摄时间等距抽取有缩略图的成片，不足再取其他照片，跨组去重后从全库补足，与卡片共用 `wallThumbnails` | 背景走马灯 | `album-cover.test.ts` |
| 普通相册实际封面和叠放相纸 | `server/src/services/albums.ts` 的 `albumCovers` 经 `autoCovers.ts` 的 `resolveSlots` 先放仍在相册且不在垃圾桶的手选，再放固定主图、备用图，最后补空位。相册涉及首次扫描的图库时沿用 `waitingForFirstScan` 判断是否暂缓固定。首次后两张由 `pickPreviewIds` 取样。旧相册首次优先最早的成片，新册和重选按 5 星、成片、4 星、其余，同档按拍摄时间升序 | 相册墙、内页、说明扉页、设置和收入确认页的 `previewCover` | 行为：`album-cover.test.ts`、`fixed-covers.test.ts` |
| 焦段、时段的分档 | `server/src/services/filterDefs.ts`（`focalBandKeyOf`、`lightSlotKeyOfHour`）。界面读照片接口随每张给出的 `focalMm`、`focalBand`、`lightSlot`（`photoLabels`） | 筛选、分面、相册内页筛选与排布 | 行为 + 防绕过：`photo-labels.test.ts` |
| 超长焦快捷范围、多段焦距 | 分档起点是 `filterDefs.ts` 的 `SUPER_TELE_STARTS`，各档张数由 `albumFacets.ts` 算（`superTeleCounts`）；匹配是 `photoFilter.ts` 的 `filterClauses`（`focal_mm` 取整后比较，含端点），校验与去重是 `validateFilter` 里的 `checkFocalRanges`。界面要当场编辑草稿、校验网址、给相册内页本地计数，所以 `web/src/utils/focalRanges.ts` 留第二份：`SUPER_TELE`、五档的等价数值 `BAND_RANGES`（对应 `focalBandKeyOf`）、`parseFocalDraft`（校验、互换、去重），相册内页的计数在 `albumFilter.ts` 的 `computeFocalOptions`。命令行的 `--focal-range` 解析（`server/cli/lib/filters.mjs`）和摘要写法（`format.mjs` 的 `describeFilter`）各有一份，最后都交给 `validateFilter`。`albumFacets.ts` 按直方柱的中点（无上限时用下限）调用 `focalBandKeyOf` 得到 `band`。`web/src/components/album/filter/focalEditor.ts` 的 `isBinActive` 按生效的常用档与 `band` 一致或数值范围与柱相交来点亮 | 画廊、分面、相册规则与临时筛选、网址、命令行 | 前后端比对：`focal-ranges.test.ts`、`focal-editor.test.ts` |
| 焦段、时段区间的中文名称 | `filterDefs.ts` 的 `FOCAL_BANDS`、`LIGHT_SLOTS`。界面和命令行只保留这份名称（不含分档判断）：`web/src/utils/albumFilter.ts` 的同名常量（条件块、排布标题要当场显示）、`server/cli/lib/format.mjs` 的 `FOCAL_LABEL`、`SLOT_LABEL`（命令行不引用 TS 源码） | 分面、条件块、相册内页、命令行 | 两端比对：`photo-labels.test.ts`（另有 `album-facets.test.ts` 比对界面那份的区间写法） |
| 相机、镜头显示名 | `filterDefs.ts` 的 `cameraDisplayName`、`lensDisplayName`；界面读照片接口的 `cameraName`、`lensName`（`photoLabels`）。查看器的焦距读数显示的是 EXIF 原样字段 | 查看器、画廊月份侧栏、相册内页筛选与按镜头排布、器材浮层的镜头名 | 行为 + 防绕过：`photo-labels.test.ts` |
| 相机品牌归类 | `filterDefs.ts` 的 `cameraBrandOfExif`（SQL 里是 `camera_brand`） | 筛选、分面 | 行为：`gear-filter.test.ts` |
| 候选坐标、同时段拍摄参考 | `server/src/services/geo.ts` 在线和原文共用解析，`places.ts` 的 `captureReferences` 按两组最近一对照片的拍摄时刻差选前后两小时内最近三组，组中心来自有效坐标 | 地点页右栏和地图 | 行为：`place-fill.test.ts` |
| 地点页的默认勾选、未保存判断、保存方式和修改标记 | `web/src/components/gallery/placeScope.ts`（`defaultPicked`、`placeDraft`、`planGroupSave`、`changeText`） | 地点页：打开、换地点组、保存后、「保存」的提示 | 行为：`place-scope.test.ts` |
| 地点页撤掉手填内容的范围、按钮、警告与结果 | 仅有地名时由 `placeScope.ts` 的 `planRestore` 决定范围。有手动坐标时清除勾选照片手填的位置和名字。`web/src/components/gallery/place/restoreText.ts` 中的 `groupRestore`、`fillRestore`、`restoreButton`、`restoreResult`、`restoreFailure` 统一生成提示，只按本次提交的照片核对结果。撤掉和撤销失败通过 `placeText.ts` 的 `placeActionFailure` 附上已知原因 | 地点页「全部」与「未标地点」、只写名字的行、从查看器打开的已填地点照片 | `place-fill.test.ts`、`place-scope.test.ts` |
| 哪些照片和组要重新分配、统计或写回地名 | `server/src/services/placePending.ts` 记录变动并定义偏离中心的距离上限，`places.ts` 的 `settlePlaces` 和完整入口共用 `assign`。复查时机、通知和例外见 [地点待办](DATA.md#41-可以随时重算的) | 扫描、垃圾桶删除、移除图库、填地点与撤销 | `place-pending.test.ts`、`trash.test.ts`、`scan-cleanup.test.ts` |
| 地点显示哪个名字（单张手动 → 常用地点 → 整组手动 → 填地点时的名字 → 自动 → 城市，例外看 `placeNameMode`） | `server/src/services/placeName.ts`。照片的最终地名写进 `photos.locationName`、被常用地点替换掉的原地名写进 `placeOriginalName`（`places.ts` 的 `resolvePhotos`），地点组的名字随地点组接口的 `name` 给出，地名来源是 `PLACE_SOURCE_SQL`。界面和命令行直接读；只写了名字、没有坐标的照片也有地名 | 画廊、查看器、相册内页、地点页、分面、查询结果、建议起名 | 行为：`photo-labels.test.ts` |
| 地图语言和点选地名 | `useMapCommon.ts` 的 `mapLanguage`，`mapPick.ts` 的 `renderedPoi` 按地图语言取名称，缺少译名用原名 | 地图、地点页 | `place-choices.test.ts` |
| 界面语言（没选过、跟随系统、中文、English） | `web/src/composables/uiText.ts` 的 `observeLanguage` 定出 `isEnglish`；界面文字经同文件的 `ui`、`uiLabel`、`photoCountText` 等取，英文词条在 `translations` 和 `web/src/locales/`。地图标注不读它，另由 `mapLanguage` 决定 | 全部界面文字、设置「通用 → 界面语言」 | 行为：`ui-language-setting.test.ts`、`ui-language.test.ts`；防漏接：`ui-copy.test.ts` 检查模板静态文字和词条占位符 |
| 无名地点组的显示名 | `server/src/services/albumFacets.ts` 的 `groupLabel` 给兜底的「地点组 #编号」加 `unnamed` 标记；界面用 `web/src/utils/placeSelection.ts` 的 `placeGroupLabel`，只翻译带标记的 | 画廊与新建相册的筛选、搜索建议、0 张提示 | 行为：`ui-language.test.ts` |
| 有效坐标 | `db.ts` 的 `GEO_COLUMNS` 先取完整手动坐标，再取原始 GPS；前端 `web/src/utils/photoPoint.ts` 的 `photoPoint` 读计算列。推荐来源仍须有原始 GPS | 足迹、照片信息与小地图、画廊侧栏小地图、地点组、筛选、常用地点 | `place-fill.test.ts` |
| 是不是「未标地点」（没有坐标、也没有地名） | `server/src/services/placeSuggest.ts` 的 `UNPLACED_SQL`。界面要当场判断查看器里这张照片显示什么，所以 `web/src/utils/photoPoint.ts` 的 `isUnplaced` 留第二份，注释指向服务端那份（服务端那份还没有反向注明） | 地点页「未标地点」、查看器「地点」一行与打开哪一页 | 行为：服务端 `place-fill.test.ts`，前端 `place-choices.test.ts`（还没有两端比对） |
| 推荐地点（同一天、前后 2 小时、最多 3 个、钟点或真实时刻） | `placeSuggest.ts` 的 `suggestPlaces`（单张）、`listUnplaced`（分段，两者共用 `daySuggestions` 和 `nearest`）；只现算不落库 | 查看器的推荐与确认、地点页「未标地点」 | 行为：`place-fill.test.ts` |
| GPX 轨迹能不能填、估算位置、跳过原因、可填与已选张数 | 轨迹只在本机读取，所以在前端算：`web/src/utils/gpx.ts` 的 `matchTrack`、`linkProblem`（正好命中、同段前后两点按时间比例、最大间隔、断段、冲突、180° 经线、每秒 60 米），`web/src/utils/gpxPhotos.ts` 的 `hasReliableTime`（拍摄时间能否对轨迹，「可能来自文件名」读照片接口的 `timeMayBeFromName`，由 `server/src/services/captureTime.ts` 算）、`zoneOf`（推断值不作明确时区）、`zoneKey`（按机身或单张补时区）、`matchPhoto`、`reviewPhotos`、`keepReady`。列表、地图、三行时间轴、计数、确认框都读 `GpxPane.vue` 里同一份 `results`。确认时 `photos.ts` 的 `bindPlaceWrite` 绑定原库，`fillExpectation` 保留原拍摄时间、时区和推断标记。写入前服务端 `placeDatabase.ts` 的 `checkPlaceDatabase` 核对原库，`placeFill.ts` 的 `assertUnchanged` 核对 `UNPLACED_SQL` 和原值，不重算位置。重读后 `visibleGpxSaves` 根据原库标识、写入信号与整批手动位置核对回执展示 | 地点页「GPX 轨迹」 | 行为：`gpx-match.test.ts`、`gpx-fill.test.ts`、`gallery-place-database.test.ts` |
| 照片落在哪个常用地点 | `places.ts` 的 `favoriteIdSql`（重叠取圆心最近，跳过 `excludedNames`），`resolvePhotos` 和 `favoritePlaces.ts` 的 `change` 用它写进 `favoritePlaceId`。后者只检查原成员和新圆内的照片，纬度预筛与手填名建议共用 `latitudeMargin`；常用地点页拖动范围时的预览也用它（`favoritePlaces.ts` 的 `favoritePhotos`） | 地名解析、常用地点列表的张数与原地名、范围预览 | 行为：`place-fill.test.ts` |
| 地点页里的手写地名候选 | `server/src/services/handNames.ts` 的 `handNames`（这组和 300 米内照片的 `HAND_NAME_SQL`，直接查照片，不另存） | 地点页右栏「手动命名」 | 行为：`place-fill.test.ts` |
| 按名字搜索用哪一家、坐标怎么换算 | `server/src/services/placeSearch.ts` 的 `searchOptions`（默认服务商）、`searchPlaces`（只请求选中的一家，GCJ-02 → WGS-84）；GCJ-02 反算只在 `server/src/utils/gcj02.ts` 的 `gcj2wgs` | 地点页的搜索框、常用地点的中心搜索 | 行为：`place-search.test.ts` |
| 手动修改筛选和候选 | `placeName.ts` 的 `HAND_NAME_SQL`，`places.ts` 的 `namedRows` 按组内手写名汇总，只有手动坐标时单独成行，只有名字而无坐标的由 `nameOnlyGroups` 按月和名字汇总，详情给出每张的 `handName` | 地点页 | `place-fill.test.ts` |
| 照片的城市、国家 | `photos.city` / `country`，由 `resolvePhotos` 写入：先取地点组的，组里没有时取填地点时记下的 `manualCity` / `manualCountry`，没有坐标为 NULL | 画廊、查看器、相册、查询结果 | 行为：`place-fill.test.ts` |
| 拍摄时间（钟点）与时区怎么从照片取 | `server/src/services/captureTime.ts` 的 `readCaptureTime`，存进 `dateTaken`、`tzOffset`、`tzInferred` | 扫描、升级后的补读 | 行为：`capture-store.test.ts` |
| 拍摄时间的显示 | 直接读钟点 `dateTaken`；界面经 `web/src/utils/localDay.ts` 的 `localWallTime`，各处只决定显示格式 | 画廊卡片、查看器、`/home`、同名地点组的时间说明 | 行为 + 防绕过：`capture-time.test.ts` |
| 拍摄时间比较先后的时刻 | `server/src/services/days.ts` 的 `takenMs`（SQL 里是 `taken_ms`、`photoFilter.ts` 的 `TAKEN_SQL`）；界面镜像 `localDay.ts` 的 `takenMs` | 排序、地点分组、连拍分组、成片判定、建议 | 两端比对 + 防绕过：`capture-time.test.ts`、`capture-store.test.ts` |
| 拍摄时间的小时（时段用） | `days.ts` 的 `hourOf`（SQL 里是 `light_slot`）；界面不算小时，读 `lightSlot` | 时段筛选、分面、照片接口 | 行为：`capture-time.test.ts`、`photo-labels.test.ts` |
| 拍摄时间是当天第几分钟 | `days.ts` 的 `minuteOf` | 年度画册的最早、最晚和日落比较 | 行为：`year-book.test.ts` |
| 照片属于哪一天（钟点里的日期） | `server/src/services/days.ts` 的 `dayKey`（SQL 里是 `local_day`）；界面当场分组用镜像 `localDay.ts` 的 `photoDayKey` | 画廊分组、相册、日期筛选与统计、图库日期范围、「地点」的年月分组 | 两端比对：`capture-time.test.ts` |
| 年度画册总览的封面 | `readRevision.ts` 的 `years` 与相册预览共用 `previewModes` 失效条件，设置键来自 `librarySettingKeys.ts`。`GET /api/photos/year-covers?years=2024,2025` 接收逗号分隔的四位年份（0001 至 9999），`yearBookCovers` 去重后按年返回照片编号，无可用照片时为 `null`。与单本详情 `GET /api/photos/year/:year` 共用 `server/src/services/yearBook.ts` 的 `selectCover`。前端 `loadYearBookCovers` 按年份列表、照片版本和垃圾桶 `rev` 复用结果，任一变化时重新请求。临时失败后等待 400 毫秒重试一次，离开页面或版本变化时取消未完成的请求 | `Yearbooks.vue`，`BookImage.vue` 仅加载可见封面的缩略图 | 行为：`year-book.test.ts` |
| 年度画册单本的各项统计和选图（张数、成片、拍摄天数、月份、最多的一天、地点、再访、器材、焦距、钟点、连拍、首尾） | `server/src/services/yearBook.ts` 的 `yearBook` 给整年统计和配图，不受画廊筛选影响。垃圾桶照片计入张数和最长连拍用时，不作配图。`picker` 先分日期再分场景（`markScenes`），同组连拍只放一张（成片墙不够时可补同组），各页尽量不重复。地点按国家、城市、地名组合，器材按 `photoLabels` 的机身、镜头显示名分组；`photoQuery.ts` 的 `photoStats` 按单个地名或型号（`Model`、`LensModel`）分组，缺失值另计。`web/src/components/yearbook/` 用已加载的照片按年、月、日、地点（国家、城市、地名）或成片状态筛选各章大图列表，改归属规则时同步修改前后端。`web/src/utils/yearBook.ts` 按年份、照片版本和垃圾桶 `rev` 缓存，`leader` 仅在非零且独占第一时标「最多」 | 年度画册 | 行为：`year-book.test.ts` |
| 年度画册里合并连拍后的张数（每组连拍在同一天内只算首张，包围曝光照常计数） | `yearBook.ts` 各项统计的 `once`；连拍组取 `photos.seqGroupId` | 年度画册的日历、器材、焦距、连拍 | 行为：`year-book.test.ts` |
| 某地某天几点日落 | `server/src/utils/sunset.ts` 的 `sunsetMinute`，按 NOAA 公式在本机计算；只用于有坐标、时区不是推测的照片 | 年度画册的钟点 | 行为：`year-book.test.ts` |
| 操作时间（移出、忽略、启动、人物操作） | 按本机时区：界面用 `localDay.ts` 的 `instantWallTime`，命令行用 `server/cli/lib/format.mjs` 的 `localDateTime` | 相册「移出于」、人物「操作历史」、命令行 | 行为：`capture-time.test.ts` |
| 地点组是否待取地名（没查过，或上次请求出错） | `server/src/services/places.ts` 的 `PENDING_SQL`；地点组接口给出 `incomplete`，图库接口给出 `pendingGroups`，界面不自己判断 | 查询地名的目标与估算、地点页「未完成」、图库页的待取数 | 行为与防绕过：`filter-single-source.test.ts` |
| 所选图库的地点数（总数、已有、待取） | 跨图库归属：`server/src/services/libraries.ts` 的 `placeBucketsByRoot`（随 `/api/libraries` 给出 `placeBuckets`）；所选范围的合计：`web/src/components/library/placeTotals.ts` 的 `placeTotals` | 关系图地名节点、地名卡片 | 行为与防绕过：`server/test/place-totals.test.ts` |
| 地图服务失败的分类和提示 | `server/src/services/geoErrors.ts` 负责错误分类，保存密钥时用 `geo.ts` 的 `checkApiKey`。`groupGeocodeError` 按服务端的错误表区分密钥类型、IP 限制、账号、结算与服务状态，将已知原因转换为 `geocodeFailure` 标识，移除账号和错误码，无法识别时返回 `unknown`。`web/src/components/gallery/place/placeText.ts` 的 `lastLookupError` 按标识和界面语言生成提示，不显示原文。`lookupRefresh.ts` 在查询完成后重读当前库的列表和详情，不重复请求地图服务 | 查询任务停队、任务结果、地点页和保存密钥 | `geocode-errors.test.ts`、`place-lookup.test.ts` |
| 外部接口的用量、限额、周期（按天还是按月）和重置时间 | `server/src/services/apiUsage.ts`（`SKUS`、`usedCount`、`nextResetAt`）；默认限额在 `config.ts` 的 `resolveApiLimits` | 发请求前的检查、额度用完的提示、设置页、用量估算、命令行 | 行为：`api-usage.test.ts` |
| 常驻地是哪些城市 | `server/src/services/residence.ts` 的 `getResidence`（`residenceCities`） | 设置页、自动建议 | 无 |
| 某个城市算不算外地 | `server/src/services/residence.ts` 的 `isAwayCity`（没有城市、没有常驻地时无法判断） | 自动建议 | 行为：`filter-single-source.test.ts` |
| 图库的高像素预览方式、已关闭的项 | `server/src/services/librarySettings.ts` 的 `getPreviewMode`、`getDisabledFeatures` | 补齐、按需生成、图库列表接口 | 行为：`cache-rules.test.ts`、`preview-default.test.ts` |
| 给界面的高像素预览地址（含「已关闭」的图库怎么给） | `server/src/services/screenPreview.ts` 的 `photoPreviewUrl`（查询结果经 `photoQuery.ts` 的 `briefRows`，整行照片经 `withPreviewUrl`） | 照片、查询、相册、散页接口，放大瓦片；说明扉页的封面（`AlbumReader.vue`，没有或读取失败时退回缩略图，不读原图） | 行为：`live-refresh.test.ts` |
| 画廊以文搜图、以图搜图与找相似 | `server/src/services/ai/findPhotos.ts` 的 `scope` 以 `selection` 叠加 `filterToSql` 取得可查照片，查找范围是全部已识别的照片，与图库开关无关。未识别与失败按 `missingGroups` 分开统计和列出。没识别过的参考照片只临时推理一次，不保存。`rankPhotos` 按余弦相似度取前 200 张，排除参考照片，同分按编号。`web/src/components/gallery/find/useFindPhotos.ts` 的 `ranked` 决定翻看顺序，`visible` 每次展开 24 张 | 画廊、查看器 | 行为：`find-photos.test.ts` |
| 画廊大图的翻看顺序与切回筛选结果的落点 | `web/src/utils/galleryViewer.ts` 的 `galleryViewerOrder`、`resultPhotoId`。时间排序的两种范围都按 `groupPhotosByDate` 的卡片展开，整个画廊取画廊未筛选时的照片。选择和批量操作始终用原网格。退出定位由 `galleryReturn` 将最后看的照片交给最新查询 | 画廊、查看器及胶片条 | `gallery-viewer.test.ts` |
| 放大鼠标所在的照片 | `shortcuts.ts` 的 `gallery.peek` 提供按键，`gallery/photoPeek.ts` 判断是否接管并记录提示次数。顺序取 `peekItems` 展开的排版行或相册的 `snapshot`，同一张照片分段出现时按段和照片编号定位。清晰图与查看器和对照共用 `useImagePreload.ts` 的 `screenSource` | 画廊、相册内页、人物页的照片、选片夹、快捷键设置 | `photo-peek.test.ts` |
| 提示里的「撤销」是否响应快捷键 | `shortcuts.ts` 的 `matchesUndo` 判断按键，`ignoreViewerKey` 排除输入和已处理的按键，`shortcutOverlayOpen` 与按空格放大共用。`useNotice.ts` 的 `noticeButton` 判断按钮文字、对照和菜单状态，按键和点击共用执行中的判断。画廊打星和改标签是否提供按钮由 `Gallery.vue` 的 `changePhotos` 按提交时的勾选张数判断 | `ToastAction.vue`（通用提示、图库关系图提示） | 行为：`gallery-viewer.test.ts` |
| 大图顶栏和底栏是否固定、照片信息是否展开、两栏何时临时显示、Esc 先退哪一层 | `web/src/components/gallery/useFullView.ts` 的 `useFullView`（浏览器 `localStorage` 的 `viewer-tools` 默认开，`viewer-info` 默认关）、`useViewerTools` 和 `createEdge`（两栏各自判断鼠标距离和停留时间）、`escapeLayer` | `PhotoViewer.vue` 的菜单、快捷键和 `PhotoView.vue` 的空白点击共用 `tools.toggle`，样式在 `fullView.css` | 行为：`full-view.test.ts` |
| 大图顶栏和照片上的阴影 | `PhotoViewer.vue` 的 `topShown` 统一控制顶栏和阴影，`shadeStyle` 用 `usePanZoom.ts` 的当前帧 `view` 和画框、按钮的位置判断相交，阴影跟随照片的缩放层 | 大图，样式在 `viewerTools.css` | — |
| 放大到对焦点时的记号 | `PhotoView.vue` 的 `focusPoint` 读取 `exif.FocusPoint`，放大与记号共用。`web/src/composables/focusMark.ts` 的 `useFocusMark` 按对焦视图、缩放状态和 `showFocusMark`（本地 `viewer-focus-mark`，默认开启）决定显示位置和时机 | 大图、设置的「通用」 | 行为：`focus-mark.test.ts` |
| 整库刷新失败与画廊旧结果的可用范围 | `web/src/stores/photos.ts` 的 `loadFailed` 记录最新一次整库读取是否失败。`web/src/utils/photoSync.ts` 的 `transientReadError` 判断是否为临时故障。`Gallery.vue` 单独核对筛选条件和请求版本。图库失效通知、权限失效或重连后无法确认原图库时撤下旧照片 | 画廊、查看器、建册与批量操作 | `gallery-viewer.test.ts`、`live-refresh.test.ts` |
| 画廊里的地点组、按组建册与大图地点写入所属的数据库 | `server/src/db.ts` 的 `currentDatabaseId` 取数据库主文件标识。整库照片响应通过 `X-PhotoMap-Database` 交给照片 store。画廊为带地点组的历史记录保留标识，建册和查看器地点写入时由服务端核对原库 | 画廊、建册窗口、查看器 | `gallery-database.test.ts`、`gallery-place-database.test.ts` |
| 核对和更改图库位置时原连接是否仍可用 | `server/src/services/libraryRelocate.ts` 的 `requireRelocateDB` 用 `db.ts` 的 `getOpenDB` 核对当前连接，用 `reset.ts` 的 `isResettingDatabase` 排除重置期间的请求。检查本身不打开数据库 | 图库页核对新位置、更改位置 | `library-events.test.ts` |
| 画廊重读时的地点保存、撤销与新建相册后加入照片 | `web/src/stores/photos.ts` 用 `refreshing` 表示正在重读，`writesInvalid` 表示读取失败或需要重新确认图库。`PhotoViewer.vue` 和 `place/placeWrites.ts` 还核对筛选读取状态与当前照片。`PlaceView.vue` 用 `useNotice` 暂停计时。`albumsApi.ts` 的 `albumPhotoGuard` 在建册后加入照片前检查写入状态与 `libraryRevision` | `PlaceView.vue`、`AlbumPicker.vue` | `gallery-viewer.test.ts`、`live-refresh.test.ts` |
| 已读进来的照片怎样跟着改动更新 | `web/src/stores/photos.ts` 的 `startSync`（只在 `App.vue` 订阅一次；合并与写入在 `web/src/utils/photoSync.ts`）；服务端推送 `albums-changed`（带 `photos`）和 `photos-changed`（`server/src/services/websocket.ts`）。`pendingRevs` 暂存需要重读的地点改动编号，发起读取时移入 `seenRevs`，避免重复处理同一改动。后台任务结束后的重读另在 `SettingsCenter.vue` | 画廊、查看器、相册内页 | 行为：`photo-sync.test.ts`、`live-refresh.test.ts`、`library-events.test.ts`、`raw.test.ts` |
| 改数据的接口各发哪些通知 | 各路由里的 `broadcastEvent`（`server/src/services/websocket.ts`）；登记表在 `server/test/route-notifications.test.ts` | 全部打开着的界面 | 行为 + 防绕过：`route-notifications.test.ts`、`library-events.test.ts` |
| 清理缓存确认框里「清理之后会怎样」、高像素预览清理的标题 | `web/src/components/library/cleanupNotes.ts`（`cleanupNote`、`previewCleanupTitle`） | 单个图库、批量表、关系图卡片的清理确认框 | 行为：`cleanup-notes.test.ts` |
| 别处改了设置时图库页怎样重读（本窗口正在写时推迟，丢掉过时的返回） | `web/src/utils/reloadGate.ts`。分组结束不重读图库列表和维护统计，分组进度由 `useTasks` 提供，结果由 `compare-changed` 通知更新 | 图库页的图库列表 | 行为：`reload-gate.test.ts` |
| 哪些照片不参与各类缓存（某图库的某一项是否被批量补齐 / 重新生成跳过、原因） | `server/src/services/cacheSkip.ts`；后端各补齐入口经 `cacheRules.ts`（`cacheSkipReason`、`makeCacheAllowed`），图库列表和改设置接口随每个图库给出 `cacheSkip`，界面只读它 | 各 `*Backfill.ts`、批量表、关系图、清理确认框 | 行为：`cache-rules.test.ts`（含接口结果与后端执行比对） |
| 图库缓存的总数、已有、还差、被跳过、单格状态文字（界面） | `web/src/components/library/libraryCachePlan.ts`（`batchPlan`、`kindPlanOf`、`libKindStatus`、`generatedCount`、`previewSplitOf`） | 关系图节点、卡片、补齐按钮、批量表 | 行为：`library-cache-plan.test.ts` |
| 图库缓存的大小 | 硬盘占用：`server/src/services/libraryStorage.ts` 的 `getLibraryStorage`（占位图例外，取数据库里的字节数）；界面取数：`libraryCachePlan.ts` 的 `cacheBytesOf`、`previewSplitOf`（首次统计完成前，高像素预览回退数据库记的大小） | 接口、关系图、卡片、列表、清理菜单和确认框 | 行为：`library-storage.test.ts` |
| 重复与相似从哪里打开、正在看哪里 | 整页看地址（`/compare`：`photo` 指定照片，`view=ignored` 已忽略，`pair` 正在对比的两张），旧地址在 `web/src/router.ts` 转过来；从大图打开时盖在照片上，用 `web/src/composables/settingsControl.ts` 的 `compareWindow`。两种共用 `web/src/components/compare/CompareView.vue` | 左侧导航、后台任务、查看器、重复与相似页 | |
| 重复与相似的按库开关、进度和更新 | `librarySettings.ts` 的 `getDisabledFeatures(root).compare` 取反为自动更新。`compareLibrary.ts` 的 `readStatus` 供图库页 `libraryComparisonStatus` 和后台 `comparisonStatus` 共用，按当前文件版本算 exact，已核对且有当前搜图结果算 available，模型和已发布向量版本也相符才算 similar。列表、关系图、批量表共用 `web/src/composables/duplicates.ts` 的 `dupView`，可更新条件为 `exact < total || available > similar`，已有任务跳过。手动与扫描后更新共用 `updateComparison` | 图库列表、关系图、批量表 | 行为：`compare.test.ts` |
| 识别让路与分组时机 | `server/src/services/tasks.ts` 从 `LANE_OF` 派生 `libraryWork`，`setBackgroundRecognition` 控制读盘队列，`faceTask.ts` 用 `yieldToLibraryWork` 保留任务重排。`ai/index.ts` 的 `completedRoot` 包含共享写入收尾，`clipFinished` 标记搜图整项收尾，`watchComparison` 比对签名及按库缺口，普通进度不触发更新 | 后台识别、分组、任务队列 | 行为：`tasks.test.ts`、`ai-library.test.ts`、`compare.test.ts` |
| 重复与相似的分组、核对了多少、忽略 | 分组只由 `server/src/services/compareLibrary.ts` 在后台发布，读取和去掉已忽略的只在 `compare.ts` 的 `compareView`。画面相似读正在生效的搜图模型的结果，多像才算由 `comparePictures.ts` 的 `lineOf` 按模型定，分组用 `similarPairs.ts` 的 `similarGroups`。`coverage` 按当前照片和已发布索引算总数和核对数，同一个文件已知的几条路径只算一份。图库列表和关系图用 `libraryComparisonStatus` 按库统计，`dupView` 复用 `percentOf` 和 `progressText`。扫描后更新开关走 `PUT /api/libraries/feature-state` 和 `libraries-changed`。识别结果无效的不算已核对。没核对全的原因取 `gapReason`，接口不另给 | 重复与相似页、双图查看器 | 行为：`compare.test.ts` |
| 画面相似的向量缓存上限 | `server/src/services/librarySettings.ts` 的 `pictureMemoryChoices`、`isPictureMemoryLimit` 定义并校验档位，`pictureMemoryLimit`、`setPictureMemoryLimit` 读写 `settings.pictureMemoryMiB`（0 自动）。`pictureMemoryBudget` 每次开始时取一次，自动取可用内存的 5%，最高 1 GiB，固定档按 MiB 换算。`comparePictures.ts` 用于向量缓存，`albumRead.ts` 用于搜图、相册条件与预览、地点组、年度封面的只读连接文件映射上限 | `routes/config.ts` 的 `pictureMemoryConfig` 提供当前选择和档位，设置 → 图库展示，下次分组生效 | 行为：`server/test/compare.test.ts` |
| 查重候选、内容相同与摘要复用 | `server/src/services/compareLibrary.ts` 的 `checkFiles` 核对文件属性，沿用没有变化的大小组，把有变化的大小组连同本轮读取的文件状态交给 `fileContent.ts` 的 `findIdentical`，由它按实际大小筛选候选。合并硬链接后恰好两份且都未命中路径和文件戳对应的摘要时，`compareChunks` 边比边算，相同并复核通过才缓存。其余按摘要筛选再逐字节核对。`capture` 按版本和文件戳复用成员摘要，否则调用 `digestOf` 取缓存或补算 | 重复组、忽略记录、画面相似组 | 行为：`compare.test.ts` |
| 更新重复与相似分组的阶段、百分比与估时 | `compareLibrary.ts` 上报检查路径数、查重核对项（`findIdentical` 按摘要和内容各一项，按块推进）和补摘要成员数，`comparePictures.ts` 上报准备和比较画面的工作量。`server/src/services/tasks.ts` 的 `report` 传递 `comparePhase` 和本阶段完成量、总量。`web/src/composables/tasks.ts` 用 `percentOf` 和 `progressText` 显示阶段百分比，`updateEta` 跳过分组任务 | 后台任务列表、图库页列表和关系图的 `dupView` | 行为：`ai-settings.test.ts` |
| 进组时先放哪两张、换哪一边 | `web/src/components/compare/compareSelection.ts` 的 `firstPair` 跳过已忽略的照片对，`initialPair` 和 `nextMember` 按打开时的顺序先往后再往前，跳过垃圾桶和另一边，`replaceSide` 只换一边。直接打开的顺序取大图的组内胶片条或画廊的 `gridOrder`（综合搜索按段展开，结果外的勾选接在末尾） | 重复与相似页、连拍和勾选的对照窗口 | 行为：`compare-selection.test.ts` |
| 大图和对照的垃圾桶动画 | `trash/useViewerTrash.ts` 判断减少动效，`trash/genie.ts` 的 `funnel` 按照片和图标位置计算网格 | 大图和对照的垃圾桶 | 行为：`genie.test.ts` |
| 大图和对照的挑片操作与撤销 | `useViewerRating.ts`、`useViewerTrash.ts`、`picks.ts` 的 `useViewerPick` 共用操作。`gallery/viewerHistory.ts` 按操作顺序记星级、标签、成片、放进垃圾桶和恢复，记录随大图或单独打开的对照窗口关闭而清空。星级与标签用原有的撤销接口，成片由 `routes/photos.ts` 的 `setPortfolioPick` 核对 `isFinal`，垃圾桶由 `services/trash.ts` 的 `putBack` 核对放入时间和选项，撤销恢复由 `addToTrash` 跳过已在清单里的照片 | 大图与对照的固定撤销键、回到操作前的照片 | 行为：`compare-selection.test.ts`、`night-viewer.test.ts`、`trash.test.ts` |
| 对照照片的尺寸与文件大小标注 | `web/src/utils/compareApi.ts` 的 `compareDetails`，大小用 `formatPhotoFileSize`。JPG + RAW 的 `fileSize` 只对应 JPG | 对照照片缩略图、双图说明 | 行为：`compare-selection.test.ts` |
| 文件大小、按需缓存上限的写法 | `web/src/utils/fileSize.ts`（查看器单张照片大小是其中单独的 `formatPhotoFileSize`） | 图库页、设置、任务结果、查看器 | 行为：`library-rules.test.ts` |
| 图库列表与维护共用的照片汇总 | `server/src/services/libraries.ts` 的 `libraryStats` 按扫描根目录汇总，`listLibraries` 和 `listLibraryMaintSummary` 共用。复用与刷新范围见 [数据依赖](DATA.md#41-可以随时重算的) | `Library.vue` 随列表读取维护汇总，硬盘统计更新后按 `countedAt` 补读汇总，缺失缩略图版本 `missingVersion` 变化时随汇总返回 `currentLibraryCovers` 的结果，不重读列表 | 行为：`library-list-cache.test.ts` |
| 图库列表里扫描中的占位行和行的顺序 | `server/src/services/libraries.ts` 的 `listLibraries`（占位行带 `pending`，和真实图库一起排序）；界面照返回的顺序显示，不另排序、不自己造行，`libraryRows.ts` 的 `unreadScans` 对照任务和已读取的扫描编号。`Library.vue` 合并请求前与服务端取数时已结束的扫描，完成、取消、失败及重连时只补读尚未覆盖的结果 | 图库页侧栏 | 行为：`library-rows.test.ts` |
| 图库缓存的已有张数、补齐不了的张数 | `libraryStorage.ts` 的后台统计（`CacheCounts`，看硬盘文件；占位图看数据库），经 `listLibraryMaintSummary` 给出；缩略图能从哪里生成在 `cacheRules.ts` 的 `thumbSource`。各类缓存的 `/status` 接口共用 `cacheFiles.ts` 的目录清单和原图检查，补齐前复用状态里的待处理张数 | 关系图节点、卡片、列表、批量表 | 行为：`cache-counts.test.ts`（含与 `/status` 接口比对） |
| 清理、补齐、重新生成的进行中状态 | `web/src/components/library/cachePending.ts`（何时开始和结束、显示哪个词）；操作结束时间由删除接口的返回值和任务的结束时间给出 | 关系图节点、卡片、列表、批量表 | 行为：`cache-pending.test.ts` |
| 图库封面用哪几张、哪些格有手选 | `server/src/services/libraryCovers.ts` 的 `libraryCovers` 经 `prepareLibrary`、`resolveSlots` 先放有效手选，再放固定主图、备用图，缺位按 `TIERS` 补。手选状态由 `hasPin`、`pinCount` 给出。首次扫描判断用 `waitingForFirstScan`，手选、重选、改回自动和撤销走 `changeLibraryCovers`，排法用 `getCoverLayout`。相册和图库连续换图的记录上限共用 `autoCovers.ts` 的 `COVER_HISTORY_LIMIT` | 图库页的封面、图库列表的小图、换封面 | 行为：`library-covers.test.ts`、`fixed-covers.test.ts` |
| 缩略图文件不在的照片（相册和图库新挑时跳过，已固定的保留） | `libraryStorage.ts` 的 `getMissingThumbIds`（同一次后台统计） | `albums.ts`、`libraryCovers.ts` 的封面挑选 | 行为：`cache-counts.test.ts` |
| 关系图连线状态、黑白球、分支个数 | `web/src/components/library/graphWires.ts` 的 `computeWireStates` | 连线、端口、节点、详情卡片 | 行为：`graph-wires.test.ts` |
| 后台任务的状态与排队 | `server/src/services/tasks.ts`（`listTasks`、`enqueueTask`、`findActiveTask`） | 任务接口、推送、任务菜单 | 行为：`tasks.test.ts` |
| 等高行的排版：换行、行高、日期标签和各段标题的位置，跳转停在哪 | `web/src/components/gallery/galleryRows.ts` 的 `dateRows`（按日期）、`partRows`（分段）、`flatRows`（按相似程度）；行高只由 `rowMetrics` 按照片大小和窗口宽度定 | 画廊、选片夹、人物的照片、地点的照片、换封面（都经 `PhotoRows.vue`；能滚动的框用 `useScrollRows.ts`） | 行为：`gallery-rows.test.ts` |
| 画廊现在读到哪（顶部栏的日期、时间轴的圆点、热力图的当前日期） | `web/src/components/gallery/readingPosition.ts`（位置取自上一行的排版结果，圆点由 `timelineDot` 算；滚动节流、刚跳到哪一天在 `useReadingPosition.ts`） | `GalleryDate.vue`、`TimelineNav.vue`、`PhotoHeatmap.vue` | 行为：`reading-position.test.ts` |
| 热力图一天算第几档、多快呼吸、图例的文字 | `web/src/components/gallery/heatLevels.ts` 的 `heatLevel`、`breathSeconds`、`HEAT_LEGEND`；颜色只在 `heatCells.css` | 日期面板、「年度画册」页、筛选的日期日历、图例 | 行为：`heat-levels.test.ts` |
| 一年的四个统计（张数、拍摄天数、最长连续、单日最多） | `web/src/utils/yearStats.ts` 的 `yearStats`，显示只在 `YearStats.vue` | 日期面板（当前筛出的照片）、「年度画册」页（全部照片） | 无 |
| 画廊有哪些筛选条件、标签怎么写、共几项 | `web/src/utils/galleryConditions.ts` 的 `filterConditions`、`conditionText` | 条件行、筛选窗口、筛选图标的读屏文字 | 无 |
| 画廊勾选了哪些照片、几张不在结果中 | `web/src/utils/gallerySelection.ts`，按照片 id 记，卡片的勾选状态由 `pickedCards` 算，不在结果中的由 `outsideResults` 算 | 卡片、日期旁的勾选圈、操作条、放进垃圾桶和移出相册的确认 | 行为：`gallery-select-all.test.ts` |
| 五种搜索的名称、提示和长度上限；搜索历史 | `web/src/components/nav/searchBox.ts` 的 `SEARCH_KINDS`；历史在 `searchHistory.ts`（以文搜图单独一套，其余三种文字搜索共用） | 搜索框、类型下拉、综合搜索的段标题 | 行为：`search-history.test.ts` |
| 画廊时间轴的日期与位置换算（按天数等距、没有照片时就近取哪天、刻度和年份的取舍） | `web/src/components/gallery/timeline.ts` 的 `timelineScale`，由 `useReadingPosition.ts` 算一次；整天的换算用同文件的 `calendarDay` | `TimelineNav.vue`、圆点的位置；`PhotoHeatmap.vue` 的格子和 `yearStats.ts` 的最长连续天数（只用 `calendarDay`） | 行为：`gallery-timeline.test.ts` |
| 画廊按日期跳转停在哪（折叠时停在月或年那一行） | 位置取自 `galleryRows.ts` 的 `tops`，`useGalleryRows.ts` 的 `dateMark`、`dateTop` 换算；`useDateJump.ts` 只负责把跳转传给子组件 | `TimelineNav.vue`、日期面板 | 无 |
| 足迹的照片位置与自动更新 | `/api/photos/locations`，`web/src/utils/mapRefresh.ts` 忽略扫描、查地名的排队和运行通知，合并任务结束（含取消、失败）、整体改动和重连触发的读取。`server/src/services/locationData.ts` 提供位置版本，`web/src/utils/locationData.ts` 合并变更，`MapGlobe.vue` 按版本判断是否刷新标记；查看器用 `mapPhotoList.ts` 的 `viewerAfterScan` 按编号核对已无位置的照片 | `MapGlobe.vue` 的气泡、夜景、查看器 | 行为：`map-refresh.test.ts`、`night-viewer.test.ts` |
| 足迹「夜景」的一盏灯含哪些照片、地名和张数 | `web/src/utils/nightLights.ts` 的 `buildLights`（城市）、`buildSpots`（距中心 5 米内，按拍摄时间排列）、`lightLabel`，光圈用 `nightRing.ts` 的 `indexSpots`（半径 48 屏幕像素）、`createRingReveal`（鼠标点灯自然落地后展开 280 毫秒）、`spotLit`（光圈触及光点才提亮，选片仍用完整半径）、`ringGroup`（照片编号去重，按张数选地名，缩略图优先选位置接口返回的 isFinal 成片）、`chronological`（按拍摄时间排列）（位置和城市取自 `/api/photos/locations`；日本的区在这里归到所在的市，只用于灯光，不改照片的城市） | `MapGlobe.vue` | 行为：`night-lights.test.ts` |
| 足迹标准和卫星底图的气泡预览：地名、代表缩略图、张数、翻看顺序和从哪张开始，以及何时显示 | `web/src/utils/mapBubblePreview.ts` 的 `sharedPlace`（单张和群组共用，取全组相同的最小一级，城市用 `nightLights.ts` 的 `lightCity`）、`bubbleGroup`（缩略图和张数用夜景的 `buildSpots`、`ringGroup`，不用它按张数选的地名）、`startPhoto`（从哪张开始）、`createBubblePreview`（显示、收起和镜头停下后补判）。翻看顺序用夜景的 `chronological`，预览里的序号和查看器读同一个列表。地名和成片标记按编号从 `/api/photos/locations` 的最新数据取 | `MapGlobe.vue`、`PhotoHoverPreview.vue` | 行为：`map-bubble-preview.test.ts` |
| 画廊日期标签文字（日期 + 地点） | `web/src/utils/dayPlaceLabel.ts` 的 `dayPlaceLabel`、`withPlace` | 日期标签、顶部栏的日期、相册按天排布的标签 | 无 |
| 现在显示日间还是夜间 | `web/src/composables/colorMode.ts`（`useColorMode().value`，样式读 `<html>` 的 `dark` 类）；「跟随系统」的判断在 `web/src/utils/dayNight.ts`（系统深浅色取 `prefers-color-scheme`），首屏脚本由同一函数生成（`web/vite.config.ts` 注入） | 全部页面与组件、地图底图、设置里的说明文字。例外：大图由 `PhotoView.vue` 局部固定夜间外观，配色见 `viewerTools.css`，照片信息里的小地图用 `useMapCommon('night')`。足迹的「夜景」底图始终用夜间光照（`web/src/utils/globeLayers.ts` 的 `lightPresetFor`），顶栏按深色背景处理（`MapGlobe.vue` 的 `onDarkBasemap`），夜景卡片固定深色 | 行为：`day-night.test.ts` |
| 垃圾桶里有哪些照片、先后顺序、各有哪些类型的文件、每张记下要删哪类文件、上次没删成的原因、清单版本 | `server/src/services/trash.ts` 的 `trashState`（顺序按 `addedAt`；文件类型由 `kind` 按 `isRawPath` 和后缀分 `jpg` / `heic` / `raw` / `other`，已配对的实况视频是 `mov`；记下的选项是 `files`，实际会删的类型是 `remove`，由 `doomed` 算；版本 `rev` 是整份清单的哈希）。界面只读 `web/src/stores/trash.ts`，画廊卡片和相册内页的标记（共用 `TrashTag.vue`）、按钮张数、查看器、垃圾桶页都从它取 | 画廊、选片夹、相册内页、查看器、垃圾桶页 | 行为：`trash.test.ts` |
| 一次删除涉及哪些照片、各类文件几个（确认框的张数和文件数、删除按钮能不能点） | 界面：`web/src/utils/trashFiles.ts` 的 `deletion`、`filesText`，单张、选中、全部共用；每张删什么按服务端给的 `remove` 累加，不在网页里另算。只有 JPG 和 RAW 会配成一张，`heic` 和 `other`（PNG 等）只出现在整张删除里；实况视频 `mov` 随照片一起删，不算另一种文件（`isPairItem`）。去向不明的照片不参加删除，桶内有此类照片时强制确认。服务端 `startDelete` 按传来的 `ids` 从当前垃圾桶取每张记下的选项和路径，`rev` 或确认的文件个数 `counts` 不一致就拒绝，所以路径和最终范围只以服务端为准。完成提示用 `deleteOne` 按实际成功的文件累加的各类个数，与确认框共用 `filesText` | 垃圾桶页的三种删除、确认框 | 行为：`trash-web.test.ts`、`trash.test.ts` |
| 放进垃圾桶时用的选项（默认删哪类文件） | `settings.trashFiles`，经 `services/trash.ts` 的 `getDefaultFiles` 读（无效值按 `both`），随垃圾桶状态给出 `defaultFiles`，界面不另存。放入前等选项读取成功，失败则提示并停止，确认和提交共用同一份计划。快捷键怎样切换在 `trashFiles.ts` 的 `switchFiles`。放进去时由 `addToTrash` 记到每张照片上，之后改选项不影响已放进去的 | 查看器和画廊多选的「放进垃圾桶」、设置 → 通用 → 删除照片 | 行为：`trash-web.test.ts` |
| 文件能不能、有没有放进 Windows 回收站，失败原因 | `server/src/services/recycleBin.ts` 的 `openRecycler`（全软件删除原图只走这里）。每批每卷用 `SHQueryRecycleBin` 读取已用空间，`BinSpace` 按容量和本批文件逐个扣减，保留 10% 余量（最多 128 MiB），无容量设置时按卷大小 1% 估算（最多 256 MiB），与组策略 `RecycleBinSize` 指定的卷容量百分比取较小值；删除前的文件核对在 `trash.ts` 的 `deleteOne`（先经 `Entry.Check` 排除云端占位文件和链接，再对照 `filesAtAdd`），回收后按 `PostDeleteItem` 返回的位置核对普通文件和大小，不能确认去向时整批停止，原因文字在 `trash.ts` 的 `FAILURE_TEXT` 和 `stoppedMessage` | 垃圾桶页删除 | 行为：`recycle-bin.test.ts`、`trash.test.ts` |
| 已删除照片的手动数据保留多久、哪个还原文件算原来那张 | `server/src/services/deletedPhotos.ts`：`KEEP_DAYS`、`purgeDeletedPhotos`（到期清除）、`deletedPhotoOf`（路径、大小、修改时间都相等，同次扫描同一编号只认领一次）、`isDeletedPhotoId`（新 id 避开） | 首屏后或监听满 10 秒开始的每日清理、扫描 | 行为：`trash.test.ts` |
| 确认框是否已关掉（「以后不再显示」） | 保存在 `server/src/services/confirmSkip.ts`（`settings.skippedConfirms`，用 `confirmGeneration` 挡住全部恢复或重置前的旧请求）；界面只读 `web/src/composables/confirmSkip.ts`（`isSkipped`、`anySkipped`、`rememberConfirm`、`restoreConfirms`；刚打开、断线、读取失败时一律按未关掉）。图库页的确认框给不给勾选框、记在哪个标识下，由 `web/src/components/library/confirmPolicy.ts`（`libraryConfirmId`、`canSkipGeocode`、`recheckLibraries`）统一判定 | 所有带「以后不再显示」的确认框（清单见 `docs/settings.md`「确认弹窗」）、设置 → 通用 → 确认弹窗 | 行为：`confirm-skip.test.ts` |
| 一次确认发起的后台任务是否全部成功（决定记不记住「以后不再显示」） | `web/src/composables/tasks.ts` 的 `trackConfirmedTasks`（任务 `done` 且 `finishText` 不是警告才算成功，已结束的任务按记下的结果算） | 重新生成、批量操作、删除照片的确认框 | 行为：`task-result-state.test.ts` |
| 操作和任务结果提示（文字、失败与警告是否手动关闭） | 文字：`tasks.ts` 的 `finishText`；显示：`web/src/composables/useNotice.ts` 的 `showResult`、`results`，由 `SettingsCenter.vue` 在窗口底部渲染 | 后台任务结束、图库页各项操作、取消任务、放进垃圾桶 | 行为：`task-result-state.test.ts` |
| 两张脸算不算相近、几张才成一个人物、放开的脸归给谁 | `server/src/services/faceGroup.ts`：`MIN_SIMILARITY`、`MIN_FACES`、`CANDIDATE_SIMILARITY`、`AMBIGUOUS_MARGIN`（和主人分开过的两个人差不多像时不归）。`FacePlacer` 和 `people.ts` 的 `matchReleased` 共用 `FaceIndex.place`，后者只匹配合照里没有冲突的已有人物 | 识别任务、重新分组、「可能遗漏」、移出与取消排除、撤销与重做 | 行为：`people.test.ts` |
| 一个人物里的脸按什么顺序排、哪个人物最像 | `faceGroup.ts` 的 `alikeOrder`（长相相近的连在一起，占多数的在前）、`people.ts` 的 `similarPeople` | 人物窗口的「人脸」、「移到…」和「合并人物」的选择框 | 行为：`people.test.ts` |
| 原图改过或重新识别后，哪张脸是原来整理过的那张 | `faceGroup.ts` 的 `matchMarks`（原图没变看位置，变了只看同模型特征，多个对应留待复核）。`faceResults.ts` 的 `bind` 只在结果生效时接回人工记录 | 识别任务 | 行为：`people.test.ts` |
| 一张脸是谁、人物有几张照片、封面 | 整理过的归属 `face_marks.personId`，没有时用自动的 `faces.personId`，再经 `people.rootId`（合并后的人），由 `server/src/services/people.ts` 的 `listPeople`、`personDetail`、`photoFaces` 给出；张数按照片算，只算图库里还在的 | 人物窗口、查看器 | 行为：`people.test.ts` |
| 有没有未隐藏的人物、隐藏的人物和零散人脸 | `people.ts` 的 `peoplePresence` 按 `listPeople`、`listLoose` 的条件判断是否存在。`faceTask.ts` 的 `peopleStatus` 另查当前模型有没有成功的扫描记录 | `/api/people/status` 返回 `hasPeople`、`hasHidden`、`hasLoose` 和 `hasFaces`，供人物窗口和大图菜单判断显示哪些入口 | 行为：`people.test.ts` |
| 要合并的人物有没有同时出现在一张照片里 | `people.ts` 的 `sharedPhotos`，合并时后端用同一结果拦下 | 人物窗口合并前 | 行为：`people.test.ts` |
| 人物识别开没开、进度（已识别 / 总数）、能不能重新识别 | `ai/index.ts` 的 `peopleProgress` 只合计开启了人物识别的图库，`aiLibrary.state()` 和 `peopleAi.ts` 的 `recognitionStatus` 共用。人物页的识别状态取 `aiState.people`，按 `recognitionStatus` 的 `provider` 区分提示：MyPhotoMap AI 提示刷新，MT Photos AI 显示已处理张数和总数。两者的进度都可在后台任务中查看。MT 的分库张数取 `faceTask.ts` 的 `mtLibraries`。单张照片识别过没有用 `photoRecognition`。关闭图库后已保存的人物仍可读 | 人物页、大图人物面板、识别任务 | 行为：`people.test.ts`、`people-rebuild.test.ts`、`people-ai.test.ts` |
| 刷新人物页时整理新识别的人脸 | `PeopleView.vue` 的 `openPeople` 在整页首次打开或刷新时调用 `peopleAi.ts` 的 `refreshPeople`，包括直接进入人物详情、零散人脸和已隐藏的人物。页内切换和独立小窗不触发。MyPhotoMap AI 刷新时也会继续上次未完成的分组，有待分组的人脸时才在整理完成后发 `people-changed`；MT Photos AI 沿用原有分批整理 | 人物页的整理提示、头像、照片张数和当前详情 | 行为：`people-refresh.test.ts`、`route-notifications.test.ts` |
| 人物服务与生效模型 | 用哪种服务只读 `faceTask.ts` 的 `peopleProvider`，更换走 `peopleAi.ts` 的 `usePeopleProvider`。`people.ts` 的 `getFaceModel` 只指向已生效的结果。MyPhotoMap AI 的模型检查与分区用 `peopleAi.ts` 的 `checkModel` 和 `faceModelKey`。同名 MT 特征不得用于新服务。人物计划的 `ai-changed` 同步通知 `people-changed` | 设置、人物窗口、大图、识别与重新分组 | 行为：`people-ai.test.ts`、`route-notifications.test.ts` |
| MT 识别服务地址是否允许、密钥是否有效、当前模型 | `server/src/services/faceClient.ts`：`normalizeFaceAddress`（只允许本机地址，不跟随重定向）、`checkFaceService`；密钥只在后端，接口只返回有没有 | 设置 → 智能识别 → 兼容连接、识别任务 | 行为：`face-client.test.ts` |
| 大图里脸框和人物面板写什么名字 | `web/src/components/people/useViewerPeople.ts` 的 `faceLabel` | 脸框、人物面板 | — |
| 人物操作是不是正在提交 | `web/src/composables/people.ts`：`peopleBusy`（各处共用，`releasePeople` 读到新状态、连点停下后才放开） | 人物窗口、大图人物面板 | 行为：`people-undo.test.ts` |
| 操作历史里每一条写什么、现在有没有撤销、和哪条撤销或重做对应 | `people.ts` 的 `listHistory`、`historyFaces`；内容由 `describe` 在操作时写定，是否已撤销由 `undoneSql` 按 `people_op_links` 判断 | 人物窗口的「操作历史」 | 行为：`people.test.ts` |
| 能撤几步、下一次撤销和重做的是哪几条、能不能回到某一条之后 | `people.ts`：上限 `KEEP_OPS`，`lastOp`、`nextRedo`、`laterSteps` 只看 `people_steps`。提交时带上看到的最新编号 `historyHead`，期间有变化就拒绝（`assertHead`） | 「操作历史」的按钮、操作后提示里的「撤销」「重做」 | 行为：`people.test.ts`、`people-undo.test.ts` |
| 回到某一条之后会撤掉哪些、涉及几位人物几张照片 | `people.ts` 的 `previewReturn`：照片按每一步操作时记下的合在一起去重，旧记录不确定时不给数字 | 回退前的确认框 | 行为：`people.test.ts` |
| 正在运行的软件版本号 | `server/src/config.ts` 的 `APP.VERSION`（`resolveRuntimeConfig`），经 `/api/version` 给出 | 设置侧栏（`web/src/utils/serverVersion.ts`）、`/health`、推送、命令行帮助（软件没运行时才读 `server/package.json`） | 行为：`packaging-runtime.test.ts`、`server-version.test.ts` |

测试文件都在 `server/test/`。

**核对 RAW 格式用的样片**：自动测试里的 RAW 由代码生成，不放真实文件。要增加后缀、改读取规则时，从 [raw.pixls.us](https://raw.pixls.us/) 下载对应机型的公开样片，核对识别、预览图、方向、时间和机型；下载后只读使用，不提交进仓库，授权以该网站每个文件的标注为准。

### 画廊照片读取范围

`server/src/index.ts` 先监听端口，健康检查无需等待索引。未被升级阻断时，进入画廊先按数据库身份、算法版本和校验值读取压缩索引，未命中才分块重建，画廊请求共用同一个 `photoIndex()`，等整份就绪才返回。准备失败后下次请求重试。索引正文只缓存压缩版，按需解压。

- **索引行**由 `layoutCache.ts` 的 `layoutFields` 和 `photoIndex.ts` 的 `columns` 定义。身份与排版含 `id、dateTaken、tzOffset、width、height、aspectRatio、seqGroupId、seqKind、seqIndex`，标记与文件含 `rating、isFinal、userTags、isLivePhoto、mimeType、originalPhotoId、fileKind、pickVersion`，地址含 `thumbnailUrl、originalUrl、previewUrl、scanRoot`，地点含 `latitude、longitude、manualLat、geoLat、geoLng、placeGroupId、locationName、city、country、placeOriginalName、placeOverride、manualName`。
- **失效**。磁盘缓存由数据库触发器作废，见 [可重算数据](DATA.md#41-可以随时重算的)。内存中收到 `photos-changed` 或 `scan、thumb、preview、heic` 任务结束通知时丢弃内存索引。下次取索引时也检查数据库连接和 `screenPreview.ts` 的 `previewUrlRevision`，单图预览地址写入、清除或淘汰后按新版本重建。已处理照片的 `thumb` 任务完成、失败或取消时，前端照片 store 也重读。`albums-changed.photos` 的星级、标签和成片标记按照片合并，下次请求附上变更，无需重新排序。
- **列表和详情**。`GET /api/photos` 省略 `ids` 时，带 `X-PhotoMap-Layout: 1` 取索引，否则沿用整库详情。显式传入 `ids` 优先按编号取详情，去掉空白和空项后为空就返回空数组。前端 `requestPhotos([])` 不发请求。详情中的 `exif` 字符串由 `web/src/stores/photos.ts` 的 `parsePhotos` 解析。查看器只为当前照片补详情，数据库、编号和选片版本都相同时保留已有详情，切换时取消旧请求并丢弃迟到的结果。

`POST /api/photos/fields` 每批接受 1 到 256 个编号，画廊卡片每批最多 128 个。`photoFields.ts` 按用途补齐指定成员，忽略查询期间已删除的成员。各用途都返回 `id、title`，除 `compare` 外还返回 `miniThumbnailUrl`。

| 用途 | 成员范围 | 其余返回字段 |
|---|---|---|
| `card` | 画廊视口附近卡片、相册画布未移除的格子、首页跑马灯两行 | `thumbnailHash、thumbhash` |
| `filter` | 相册内页成员 | `photoLabels` 的 `focalMm、focalBand、lightSlot、orientation、cameraName、lensName` |
| `track` | 轨迹匹配候选 | `filter` 的字段及 `bodySerial、timePending、timeFromFile、tzInferred、storageKey、timeMayBeFromName、hasExposure` |
| `pick` | 选片夹分组内的照片 | `storageKey` |
| `compare` | 当前对比组、所选类型各组和未核对项，或已忽略列表展示的照片对 | `storageKey、fileSize` 和 `rawLabels` 的 `fileKind、shotWidth、shotHeight` |
| `link` | 查看器当前照片关联的原片或成片 | `software、creatorTool` |

### 还没统一（不要当成来源照抄；按第 1 节开 Issue 安排统一，收好后挪进上表）

- 改完的通知不全：换地图密钥、改相册墙背景参数后不推送事件，其他已打开的窗口要手动刷新才会用上。

上表和本节都不是全量普查的结果；没列到的数据按第 3 节查。

---

## 3. 怎么复查

**先只查不改**：交报告给主人，确认后再开分支改。

1. **圈范围，找会多处出现的数据**。按页面和入口过一遍：画廊、查看器、相册墙、相册内页、图库页（关系图、卡片、批量表）、设置、任务菜单、`photomap` 命令、接口返回。把出现两次以上的张数、大小、进度、状态、名称、日期、「能不能点」逐个记下。第 2 节已收的也抽查，看有没有新的绕过。
2. **追每一处的取法**，一直追到数据库列或原始字段为止，记下文件和函数。搜索时覆盖 `server/src`、`server/cli`、`web/src`：
   - 搜列名和字段名（`rg -n "isEdited|portfolioPick" server/src server/cli web/src`）；
   - 搜页面上的文字（如「差 」「已关闭」），找到拼出它的代码；
   - 搜 `COUNT(`、`SUM(`、`.filter(` 加 `.length`、两数相减、`COALESCE`、`?? ` 兜底链；
   - 搜注释里的「镜像」「同一套」「一致」「两边同步」，这些地方就是手抄的第二份。
3. **分清口径不同和算错**。对每一组不一致，写出两处各自「把哪些照片 / 图库算进去、什么时候更新」。两种定义都说得通、且代码注释或界面文字已说明 → 口径不同；本该是同一个意思，或没有任何说明 → 算错。拿不准就列出来问主人。
4. **实测**。改一个设置或标记（如给一张照片点成片旗标、把一个图库的高像素预览改成「按需」、关掉迷你缩略图），不刷新和刷新后各看一遍所有出现处，是否一起变、数是否相同；`photomap` 和接口也核对。**只在相册库的副本上改，不写真实库**：把主仓库的 `server/data/` 整个复制到 `<临时目录>/data/`（复制时没有别的进程在写库），按 [WORKFLOW.md](WORKFLOW.md) 第 4 节「改了后端」的命令起预览，但 `Set-Location` 换成 `<临时目录>`。数据目录按启动目录找，所以读写的是副本；不要把主仓库的 `.env` 带过去，里面的缓存目录设置可能指回真实文件。副本里不触发扫描、重置、回填。做完删掉副本（里面有 API 密钥）。没有副本就只做只读核对（看页面、查接口和命令行，不改任何设置和标记），并在报告里写明没实测。
5. **写报告**，每个数据一段：
   - 数据名称，出现在哪些地方；
   - 每处的取法（文件和函数）；
   - 结论：一致 / 口径不同 / 算错 / 目前一致但各写各的；
   - 实测做了什么、看到什么；没实测的写明；
   - 建议的唯一来源、要改哪些地方、要配什么测试。
   算错的排前面。

可以直接复制使用的提示词：

```
普查 MyPhotoMap 里「同一个数据不止一个来源」的问题。先读 AGENTS.md 和 AgentDocs/SOURCES.md，
按 SOURCES.md 第 3 节做，范围：<全软件 / 某个页面或功能>。
只查不改：不改代码、不开 PR。实测只在相册库的副本上改设置和标记，不写真实库；没有副本就只做只读核对，并写明没实测。
按第 3 节第 5 步的项目交报告，算错的排前面，拿不准是不是口径不同的单独列出来问我。
```

---

## 4. 自动检查

**什么时候要配**：这条规则在两处以上用到，而且另写一遍不会报错、只会悄悄得出不同结果（判断、优先级、换算、分档、路径比较）。

三种写法，按需组合：

- **行为**：改一个标记或设置，断言每个使用入口（服务函数、接口处理函数）的结果一起变。前端纯函数可以直接在 `server/test/` 里引用。
- **防绕过**：扫描 `server/src`、`server/cli`、`web/src`，限定哪些文件能读原始字段、各几次，多一处就失败，失败信息写明该用什么。新增允许项时在注释里写清为什么它要的是原始值。
- **两端比对**：前后端镜像用同一组输入跑两份函数，结果必须相同。优先这样，不要只比对源码文本。

范例 `server/test/final-rule.test.ts`：前半用四种组合的照片核对相册、散页、查询、分面、统计、图库的结果（行为）；后半的 `allowed` 表限定 `isEdited`、`portfolioPick` 的出现位置和次数（防绕过）。写完要故意在别处直接读一次原始字段，确认测试会失败，再撤掉。

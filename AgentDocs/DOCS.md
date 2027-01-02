# 文档规范

写文档、改文档、核对文档前先读这一页。本页面向 Agent，可以直接写文件路径、组件名和命令。

目录：

1. 两类文档
2. 写文档的规则
3. 文档与代码对照表
4. 合并后核对流程

---

## 1. 两类文档

| | `docs/` | `AgentDocs/` |
|---|---|---|
| 给谁看 | 主人：功能手册 | Agent：开发规范 |
| 内容 | 功能怎么工作、规则和取舍、用户怎么用，按第 2 节的规则写 | 界面规范、工作流、排查 bug、清理规则等，可以写文件路径、组件名、命令 |
| 不写 | 接口路径、函数名、文件清单、列名、界面具体数值 | — |

`docs/` 里不写面向 Agent 的规范，`AgentDocs/` 里不放功能手册。哪份文档讲什么、对应哪块代码，见第 3 节的对照表。

---

## 2. 写文档的规则

有一定体量的改动，写一份功能文档，放在 `docs/<主题>.md`（如 `docs/place-names.md`）。提交信息讲的是"这次改了什么、为什么"，文档讲的是"这个功能现在是怎么工作的"，以后改它时先看文档。

### 什么时候写

**只在该 Issue 功能验收定型、准备结束并合并前，一次性统一编写或更新文档。** 开发和迭代修改期间不写，也不改已有文档：需求一直在变，写一段编一段，最后多半要推翻重来，还会留下与最终实现不一致的内容。

- 没有 Issue 的小改动，以它的 PR 为准，在准备合并前写。
- 拆成多个 PR 的大功能（总入口 Issue），中间的 PR 不写文档，功能验收定型后在最后一个 PR 里统一写。
- 验收时如果又改了需求，先改完再写文档；已经写好的部分按最终结果重写。
- 文档随结束该 Issue 的那个 PR 一起提交，不单独提前合入。
- 提交正文、PR 描述不属于这里说的文档，仍然每个提交、每个 PR 都按规范写。

### 写给谁看

读者是具备一定开发知识的用户或开发者：不在意具体的实现细节，但很看重核心功能的实现逻辑。文档要让读者清楚"这里实现了什么功能，它的逻辑是怎样的"，定位是结合实现逻辑讲解的手册，不是详细的开发文档，也不是开发日志。

- 核心逻辑要写透。比如"怎样判定一张照片是成片"（哪些线索命中一条就算、哪些要命中两条）、"在 PhotoViewer 里修改地名"的整套操作和每种范围的效果。
- 具体用了哪个函数、哪个接口、传了哪些字段不是重点，不写。
- 不必全部改成大白话。假定读者看得懂技术文档，术语和推导（坐标系、XMP、复杂度估算等）可以保留。

### 什么时候要写

满足任意一条就写：

- 新增一个完整功能或子系统（新的数据表、接口、服务或页面）；
- 引入外部服务或 API（要讲清用了哪些服务、各自负责什么、计费方式、限额和 key 的配置）；
- 有不显而易见的规则或取舍，只看代码很难还原（比如自动选择的优先级、分组阈值、为什么不用某个方案）；
- 新增需要手动运行的命令、脚本或环境变量。

不用写：修 bug、调样式、小的体验调整、单纯重构。这类改动的来龙去脉写在提交正文里就够了。

改动的是已有文档覆盖的功能时，**在收尾阶段更新那份文档**，不另开新文件；文档和代码不一致比没有文档更糟，所以收尾时要核对，不要漏掉。

### 写什么

按需取舍，没有内容的部分省略：

1. **为什么**：要解决的问题、原来的做法哪里不行；
2. **整体思路**：一段话加流程，讲清各部分怎么配合；
3. **规则与逻辑**：判别、挑选、分组等核心规则，阈值，先后顺序，以及为什么这样定；保存了哪些信息、各自的用途（用描述，不列表名和列名）；
4. **外部服务**：用了哪些服务、各自负责什么、计费与限额、失败时怎么处理；
5. **用户怎么用**：界面上的入口、操作步骤、每个选项的效果。开发者和使用者的用法不同时分开写（比如密钥写在 `.env` 还是设置面板）；
6. **维护**：命令、脚本参数、环境变量（只写变量名和格式，不写 key 的值）；
7. **已知限制与待定事项**：没解决的问题、以后可能做的改进。

写的是当前的状态，不是开发过程。试过但放弃的方案，只在影响理解时用一两句说明为什么不用。

### 不写什么

- HTTP 接口的路径、方法、请求体和返回字段；
- 代码位置、文件清单、函数名、数据表的列名；
- 外部服务的请求路径和参数名；
- 界面的具体数值：色号、字号、透明度、圆角、层级、像素尺寸；
- 开发日志：哪次迁移跑了多少条、试过哪些方案；
- 会过时的现状数字（比如当前有多少张照片、分成多少组）；
- 真实的账号标签、key 等个人信息，示例里用占位符。

### 文字风格

判断一句话该不该留：删掉它，读者对功能的理解或操作会不会变。不会变就删。本节只约束新写和改到的段落，旧文档不专门返工。

- **一件事只讲一处。** 其他文档要用到时，写一句结论并链接过去。
- **先写结论，再写原因。** 原因写到能解释这条规则为止，不写得出结论的过程。需要数据时，只留支持结论的那几个。
- **规则写具体。** 写清条件、阈值、先后顺序和例外。只写「自动选择合适的来源」不够，要写出什么情况用哪个来源。
- **限制只写影响使用的。** 会让用户误解、丢数据或得到错误结果的限制必须写，并说明后果。数据怎么测的、哪些没有记录，写在 PR 描述里。
  - 留：「软件改了画面却留下旧预览……缩略图就可能显示旧画面。」
  - 删：「记录未注明样本所在硬盘。」
- **标题写主题，不写问句。** 用「HEIC 同时解码的默认值」，不用「HEIC 为什么不固定为四张？」。
- **不写没有信息的句子。** 包括开场铺垫、段末重复总结、「值得注意的是」这类过渡语，以及「更智能、更流畅」这类没有依据的评价。

精简时不能删掉规则、阈值、取舍原因和影响使用的限制。

### 存放

`docs/` 随代码提交，在结束该 Issue 的 PR 里统一更新对应的文档（时机见"什么时候写"）。`docs/` 只放给人看的功能手册，面向 Agent 的规范放在 `AgentDocs/`。

开发计划不放在 `docs/`，也不另存计划文件，直接写在 Issue 里：小功能一条 Issue，正文写定稿方案；大功能开总入口 Issue，正文写验收标准和计划清单，每项一个 PR，做完勾掉（规则见 [WORKFLOW.md](WORKFLOW.md) 第 5 节）。

---

## 3. 文档与代码对照表

每份 `docs/*.md` 和 `AgentDocs/*.md` 对应的代码范围。路径从仓库根算起，写目录表示整个目录。跨多处的功能（图库扫描、成片判定等）列出全部相关范围。同一格里紧跟在带路径的文件后、只写文件名的，与前一个文件在同一目录。

### 3.1 对照表

| 文档（小节） | 代码范围 | 覆盖什么 |
|---|---|---|
| `docs/albums.md` §1–8 | `server/src/services/albums.ts`、`photoFilter.ts`、`photoQuery.ts`、`albumFacets.ts`、`filterDefs.ts`、`folderTree.ts`、`days.ts`、`captureTime.ts`；`server/src/utils/folderPath.ts`、`fileName.ts`；`server/src/routes/albums.ts`、`server/src/routes/photos.ts`、`server/src/routes/libraries.ts`（文件夹树接口）；`web/src/utils/albumFilter.ts`、`albumDays.ts`、`localDay.ts`、`focalRanges.ts` | 相册的成员规则、筛选条件（含文件夹、多段日期、国家、器材组合、焦段与多段焦距、时段、构图）、分面计数、文件夹树、「一天」怎么算、照片查询与统计 |
| `docs/albums.md` §9 | `web/src/pages/AlbumWall.vue`、`AlbumDetail.vue`、`AlbumPreview.vue`；`web/src/components/album/`（建议与预设相关的组件除外，`AlbumFields.vue` 和 `filter/` 两边都算）；`web/src/components/portfolio/FilmReel.vue`；`web/src/utils/albumsApi.ts`、`portfolio.ts`、`thumbhash.ts`、`checkList.ts`、`filterSummary.ts`、`treeSelection.ts`、`placeSelection.ts`、`gearSelection.ts`、`folderSelection.ts`；`web/src/utils/excerptCut.ts`（墙上说明的截断位置）；`web/src/composables/readerFocus.ts`（关上扉页后的焦点）；`web/src/utils/albumDissolve.ts`、`flipMove.ts`、`pendingAlbumDelete.ts`（删除相册的消散与补位动画）、`pendingAlbumCreate.ts`（新建相册的让位与落下动画：登记新建的相册，相册墙取走后播放）、`pendingAlbumUndo.ts`（撤销收入后相册墙上的消失与补位动画）；`server/src/services/autoCovers.ts`（固定封面和相纸）、`albumBackdropTuning.ts`、`albumMoves.ts`、`albumMoveSchema.ts`；`server/src/routes/albumBackdrop.ts`；`server/src/db.ts`（相册移动和移出记录表） | 相册墙（含 `server/src/services/albums.ts` 和 `server/src/routes/albums.ts` 的缩略图批取与背景取样）、说明的扉页、新建相册（「一句话」条件、各维度浮层、实时预览）、相册内页（筛选、排布、占位淡入与迷你缩略图选档）、散页、背景走马灯及其调参、相册菜单、相册设置、删除相册（含销毁动画）、新建相册动画、撤销收入的动画、拆分（含移动记录）、「已移出」面板与按次撤销移动和移出、Esc 逐层退回相册墙 |
| `docs/albums.md` §10 | `web/src/components/album/AlbumPicker.vue`、`AlbumToast.vue`、`AlbumMenu.vue`；`web/src/pages/Gallery.vue`；`web/src/components/gallery/PointAlbumPicker.vue`；`web/src/components/gallery/PhotoViewer.vue`；`web/src/composables/appEvents.ts`；`web/src/stores/photos.ts`、`web/src/utils/photoSync.ts`；`server/src/services/websocket.ts` | 在画廊和查看器里把照片加入 / 移出相册，选相册的弹层，多端实时刷新 |
| `docs/albums.md` §11 | `server/cli/`；`server/src/services/runtime.ts`；`server/src/middleware/auth.ts`；`server/package.json`（`bin`） | 命令行 `photomap`：命令、运行信息文件、令牌与本机访问限制 |
| `docs/albums.md` §12 | `server/src/services/residence.ts`；`server/src/routes/config.ts`（常驻地部分）；`web/src/components/settings/panes/ResidenceSetting.vue` | 常驻地：自动推断、手动设置、「是否在外地」 |
| `docs/albums.md` §13 | `server/src/services/presets.ts`、`presetParams.ts`、`suggestions.ts`；`server/src/db.ts`（相册的来源预设列）；`server/src/routes/presets.ts`、`server/src/routes/suggestions.ts`；`web/src/pages/AlbumWall.vue`（建议入口）、`web/src/components/album/useWallThumbnails.ts`、`SuggestionsDrawer.vue`、`SuggestionConfirm.vue`、`AlbumFields.vue`（与相册设置共用）、`PresetManagerModal.vue`、`PresetParamsFields.vue`；`web/src/utils/suggestionsApi.ts` | 预设与自动建议：识别规则、确认 / 批量收入 / 合并 / 忽略（含收入后建议被抽走并补位、撤销收入后建议滑回）、界面与命令行用法、相册的来源预设 |
| `docs/gallery.md` | `server/src/services/photoIndex.ts`（排版索引）、`layoutCache.ts`（跨启动保存）；`web/src/stores/photos.ts`、`web/src/composables/photoFields.ts`（索引与按需读取）；`web/src/pages/Gallery.vue`；`web/src/components/nav/`（左侧导航、顶部栏、搜索框和搜索历史）；`web/src/components/gallery/`（`galleryRows.ts`（等高行排版）、`useGalleryRows.ts`、`useScrollRows.ts`、`PhotoRows.vue`、`RowPhoto.vue`、`RowHead.vue`、`DayLabel.vue`、`GalleryCard.vue`、`cardWindow.ts`、`seenThumbs.ts`、`GalleryDate.vue`（顶部栏的日期和日期面板）、`YearStats.vue`、`heatLevels.ts`、`heatCells.css`、`HeatLegend.vue`、`GalleryConditions.vue`、`GalleryFilterDialog.vue`、`PhotoMiniMap.vue`、`TimelineNav.vue`、`timeline.ts`、`PhotoHeatmap.vue`、`PointAlbumPicker.vue`、`PhotoViewer.vue`（大图的顶栏、底栏、右侧面板、Esc，照片信息的标题、路径与复制）、`PhotoView.vue`、`useFullView.ts`、`fullView.css`、`viewerTools.css`、`FilmStrip.vue`、`useFilmWindow.ts`、`useToolbarAway.ts`、`useReadingPosition.ts`、`readingPosition.ts`、`groupMetrics.ts`、`SelectionBar.vue`、`SelectionMark.vue`（与垃圾桶页共用的多选操作条和勾选圈）、`PhotoPeek.vue`、`photoPeek.ts`（按空格放大，相册内页、人物的照片和选片夹共用）、`galleryTheme.css`、`galleryPills.css`、`selectedCard.css`、`selectionWidth.css`（画廊与垃圾桶页共用的样式））；`web/src/components/toolbarMenu.css`（相册排布菜单的下拉样式）；`web/src/components/map/MiniMapNoKey.vue`；`web/src/components/album/filter/FilterSentence.vue`（与新建相册共用，画廊里一项一格）、`ChoicePopover.vue`；`server/src/services/gallerySearch.ts`（综合搜索）；`web/src/components/gallery/find/`（搜索结果的分段和返回）；`web/src/components/rating/`（星星、大图和多选打星、星级筛选）；`web/src/components/tags/`（大图里的标签、加标签的小窗口、标签筛选）；`server/src/services/tags.ts`（标签的写法归并、增删与撤销）；`web/src/utils/photoTags.ts`；`web/src/composables/pickerDismiss.ts`（加标签和选相册的小窗口共用的关闭规则）；`server/src/routes/photos.ts`（排版索引、按需读取、打星、改标签和撤销）；`web/src/utils/groupPhotosByDate.ts`、`dayPlaceLabel.ts`、`localDay.ts`、`galleryFilterUrl.ts`、`galleryConditions.ts`、`yearStats.ts`、`galleryZeroAdvice.ts`、`gallerySelection.ts`、`galleryViewer.ts`（大图翻看的先后、只看结果或整个画廊、关掉后回到原处）、`thumbhash.ts`、`copyText.ts`；`server/src/services/albumFacets.ts`（0 张诊断）、`photoQuery.ts`（只取编号）；`web/src/composables/irisTransition.ts`、`useMapWithToken.ts`（小地图何时创建） | 画廊的页面分区、年月日分组与折叠、顶部栏的日期与日期面板、热力图分档、时间轴、等高行排版与照片大小、日期标签里的地点、图片到位前的占位、筛选（筛选窗口、条件行、网址保存、0 张提示、存成相册）、五种搜索与搜索历史、换条件后保留勾选、照片右键菜单、按空格放大（适用页面、翻看、收回、按键接管与初次提示）、打星（大图、多选、筛选、保存和保留）、标签（同一个标签的判定、大图、多选、筛选、保存和保留）、看大图（顶栏和底栏的固定与收起、看照片的操作、右侧面板、Esc、胶片条只放屏幕附近的小图、地点页的大图）、照片信息里的文件名、路径与复制路径 |
| `docs/year-book.md` | `server/src/services/yearBook.ts`、`days.ts`（`minuteOf`）；`server/src/utils/sunset.ts`；`server/src/routes/photos.ts`（年度画册接口）；`web/src/components/yearbook/`；`web/src/utils/yearBook.ts`；`web/src/locales/yearbook.ts`；`web/src/pages/Yearbooks.vue`；`web/src/utils/groupPhotosByDate.ts`、`yearStats.ts`；`web/src/components/gallery/PhotoHeatmap.vue`、`YearStats.vue` | 年度画册：总览页、整年统计口径（归年、成片、垃圾桶、合并连拍、文件时间）、各章出现的条件与打开范围、再访与日落的判定、凌晨 4 点前算前一晚、配图分散到不同日期和场景、宽屏翻章与窄屏滚动、键盘与查看器 |
| `docs/trash.md` | `server/src/services/trash.ts`、`deletedPhotos.ts`、`recycleBin.ts`；`server/src/routes/trash.ts`；`server/src/db.ts`（`trash`、`deleted_photos`、`deleted_files` 表）；`server/src/index.ts`（到期清除）；`server/src/services/scan.ts`（`switchToRaw`、`removePhotoRecord`、还原时认回原 id、扫描前清除到期记录）；`server/src/routes/libraries.ts`、`server/src/routes/reset.ts`（删除进行中拒绝）；`web/src/pages/Trash.vue`；`web/src/components/trash/`；`web/src/stores/trash.ts`；`web/src/utils/trashFiles.ts`；`web/src/components/gallery/PhotoViewer.vue`（右上角垃圾桶、要删的文件、J / W、恢复、撤销）、`GalleryCard.vue`（垃圾桶标记）；`web/src/components/album/AlbumCanvas.vue`（相册内页的垃圾桶标记）；`web/src/pages/Gallery.vue`（顶部栏入口、多选放进垃圾桶）；`web/src/composables/tasks.ts`（删除任务的结果文字） | 软件垃圾桶与 Windows 回收站的区别、放进垃圾桶（查看器、多选、选要删的文件、撤销）、垃圾桶页（分组、单张 / 选中 / 全部、改要删的文件、删除确认）、删除前的核对与失败原因、删除后照片怎样、从回收站还原后 30 天内接回手动记录 |
| `docs/picks.md` | `server/src/services/picks.ts`、`pickWindows.ts`；`server/src/routes/picks.ts`；`server/src/utils/revealFile.ts`；`server/src/db.ts`（`pick_sources`、`pick_links` 表与旧登记升级）；`server/src/services/scan.ts`（记录原片身份、跳过自建链接）、`libraryRelocate.ts`（换位置时改登记）；`server/src/routes/scan.ts`、`libraries.ts`、`reset.ts`（与加入互斥）；`web/src/pages/Picks.vue`；`web/src/components/gallery/PickDirectory.vue`、`PickDialog.vue`、`PickModeControl.vue`、`PickIcon.vue`、`pickShell.css`；`web/src/components/settings/PickFolderRow.vue`、`panes/LibraryPane.vue`（「去设置」入口）；`web/src/composables/picks.ts`、`settingsControl.ts`、`shortcuts.ts`（`viewer.pick`）；`web/src/utils/pickFolders.ts`；`web/src/router.ts`（旧地址）；`web/src/pages/Gallery.vue`（批量加入与「查看」）；`web/src/components/gallery/GalleryCard.vue`（已加入标记、选片夹里的照片）、`PhotoViewer.vue`（加入按钮与 T、选片夹里的大图） | 选片夹：原图旁（新建 `MyPhotoMap_picked`，兼容旧 `picked`）与指定文件夹两种存放位置、格式偏好与回退、批量和单张加入、选片夹页（按存放文件夹分段、父子目录、搜索阈值、窄屏、存于多处、存放位置、看大图与回位）、哪些照片算已加入、硬链接的影响、扫描时跳过自建链接、原图和选片文件夹挪动后的核实与接回（含重选指定文件夹、相册按次撤销的边界）、换位置 / 移除 / 重置后的记录、适用平台与失败原因 |
| `docs/duplicates.md` | `server/src/services/compare.ts`、`compareLibrary.ts`（后台增量分组）、`comparePictures.ts`、`similarPairs.ts`（画面相似）、`fileContent.ts`（文件内容核对）；`server/src/routes/compare.ts`；`server/src/db.ts`（`compare_ignored`、`compare_runs`、`file_digests` 表）；`web/src/pages/Compare.vue`、`web/src/composables/duplicates.ts`；`web/src/components/compare/`；`web/src/utils/compareApi.ts` | 重复与相似：两种分组、按月份浏览、对比两张（含边比边挑、撤销，以及从连拍或选中的照片直接对照）、忽略和找回、什么时候更新 |
| `docs/people.md` | `server/src/services/people.ts`、`faceTask.ts`、`faceResults.ts`（保存识别出的脸）、`faceGroup.ts`、`faceClient.ts`；`server/src/routes/people.ts`；`server/src/db.ts`（`people`、`face_marks`、`face_exclusions`、`face_scans`、`faces` 和 `people_*` 各表，早期版本的升级）；`server/src/index.ts`（启动时补旧记录、接着识别）；`server/src/services/scanTask.ts`（扫描后接着识别）、`scan.ts`（JPG 和 RAW 合成一张时并过来）、`libraries.ts`（移除图库）、`libraryRelocate.ts`（图库开关跟着换位置）、`deletedPhotos.ts`、`reset.ts`、`tasks.ts`（识别任务）；`web/src/pages/People.vue`；`web/src/components/people/`（`PeopleView.vue` 整页和大图里的窗口共用，窗口外壳是 `PeopleWindow.vue`）；`web/src/components/ai/CompatDialog.vue`（MT Photos AI 的连接）；`web/src/components/SettingsCenter.vue`（大图里打开的窗口）；`web/src/components/gallery/PhotoViewer.vue`（「人物」按钮、脸框和面板）；`web/src/composables/people.ts`、`settingsControl.ts`、`tasks.ts`；`web/src/utils/peopleApi.ts`；`web/src/locales/people.ts` | 人物：按图库开启和关闭识别、传出哪些资料、自动分组规则、起名 / 拆分 / 移动 / 移出 / 合并 / 隐藏、零散人脸与可能遗漏、大图里更正、重新识别与人工整理的关系、操作历史（撤销、重做、回到某一步之后、单独撤销合并）、停止与清除 |
| `docs/library.md` §1–4 | `server/src/services/libraries.ts`、`libraryRoot.ts`、`libraryStorage.ts`、`librarySettings.ts`、`cacheRules.ts`、`cacheSkip.ts`、`cacheMigration.ts`、`scan.ts`、`scanErrors.ts`、`libraryRelocate.ts`、`scanTask.ts`、`tasks.ts`、`thumbBackfill.ts`、`thumbTask.ts`、`previewTask.ts`、`previewBackfill.ts`、`thumbhashTask.ts`、`thumbhashBackfill.ts`、`miniThumbTask.ts`、`miniThumbBackfill.ts`、`heicBackfill.ts`、`heicTask.ts`、`screenPreview.ts`、`tiles.ts`、`thumbnail.ts`、`embeddedPreview.ts`、`heicDecoder.ts`、`heic.ts`、`reset.ts`、`captureTime.ts`；`server/src/routes/libraries.ts`、`fs.ts`、`scan.ts`、`tasks.ts`、`thumbs.ts`、`previews.ts`、`thumbhash.ts`、`miniThumbs.ts`、`heic.ts`；`server/src/routes/photos.ts`（预览 `/screen` 与放大瓦片接口）；`server/src/routes/images.ts`（含 `/mini-thumb/*`）；`server/src/services/websocket.ts`（任务事件推送）；`server/src/scripts/backfill-previews.ts`；`server/src/utils/concurrency.ts`、`server/scripts/dev.mjs`、`packaging/launcher/ServerManager.cs`、`server/src/utils/cacheNames.ts`、`scanRoot.ts`、`folderPath.ts`；`server/src/services/libraryCovers.ts`、`autoCovers.ts`（固定封面、重选与撤销）；`web/src/pages/Library.vue`；`web/src/components/library/`（含进行中状态 `cachePending.ts`）；`web/src/components/gallery/PhotoViewer.vue`（预览与瓦片加载顺序）、`useTileLayer.ts`、`usePanZoom.ts`（放大瓦片与滚轮缩放的手感）、`useImagePreload.ts`（前后各一张的预读）；`web/src/components/tasks/`；`web/src/composables/tasks.ts`、`useNotice.ts`（底部结果提示）、`cacheMaint.ts`、`libraryMaintView.ts`、`previews.ts`、`thumbhash.ts`、`miniThumbs.ts`、`libraryStorage.ts`、`duplicates.ts`（核对进度）、`scanThreads.ts`、`appEvents.ts`（任务事件和占用空间事件部分）；`web/src/components/SettingsCenter.vue`（进度环与任务列表）；`web/src/utils/libraryName.ts`、`folderPath.ts`、`fileSize.ts`、`reloadGate.ts` | 图库管理：图库列表与封面的加载顺序、汇总复用与刷新、在线 / 离线、封面（排法、自动挑选、自己选）、列表 / 关系图视图切换、两层关联关系图（高像素预览拆出常驻 / 按需分支、拖线连节点开关、黑白球部分开启、分支个数标签、撤销与失败自动回滚）、空间与维护与联动容量条、后台任务（统一任务列表、排队规则、进度环与任务列表、任务和操作结果在窗口底部的显示与消失规则、取消）、扫描（含路径真实大小写对齐与沿用已有图库写法）、缩略图来源、扫描调度与实测、扫描后自动查询地名、跳过苹果附属文件、超长图缩略图、出错文件明细、选择文件夹（含 `..` 返回上一级）、重新指定位置（图库搬家后保留照片与相册）、批量重新扫描与批量移除图库（全部图库视图底部操作栏）、全类缓存（缩略图 / 迷你缩略图 / 占位图 / HEIC 转换 / 高像素预览）的补齐 / 全部重新生成 / 清理缓存下拉菜单与按图库开关、高像素预览三态（常驻 / 按需 / 已关闭）与单/全图库共用「按需缓存上限」分段进度条设置行、清理自动地名、全部图库范围选择 / 明细表 / 批量表、查看器的加载顺序与放大瓦片、缓存占用统一取数口径（含 HEIC「统计中…」与按需生成节流重算）、以硬盘为准的缓存张数、清理与生成的进行中状态、图库新挑封面时跳过缺缩略图的照片与残留缓存清理、移除、互斥 |
| `docs/library.md` §5 | `server/src/services/editDetection.ts`、`exif.ts`；`server/src/routes/photos.ts`（手动标记）、`server/src/routes/config.ts`（成片文件夹）；`server/src/scripts/recompute-edit-detection.ts`、`backfill-edit-signals.ts`；`web/src/components/gallery/PhotoViewer.vue`（「后期」区块、成片旗标） | 成片判定（强 / 弱线索、原片配对、重算时机、手动标记）、查看器里的「后期」显示、DxO 多软件流程 |
| `docs/place-names.md` | `server/src/services/places.ts`、`placeName.ts`、`placeFill.ts`（填地点、纠偏、撤销）、`placeGroupFilters.ts`（纠偏后相册的地点组条件）、`placeSuggest.ts`（未标地点与推荐）、`favoritePlaces.ts`（常用地点）、`placeSearch.ts`（按名字搜索）、`handNames.ts`（手写地名候选）、`geo.ts`、`geoErrors.ts`、`region.ts`、`hkMacauBoundary.ts`、`apiUsage.ts`、`apiKeys.ts`、`scanTask.ts`（扫描后自动查询地名）；`server/src/utils/gcj02.ts`；`server/src/db.ts`（手动地点各列、有效坐标计算列、`favorite_places` 表）；`server/src/routes/places.ts`、`server/src/routes/photos.ts`（修改地名）；`server/src/middleware/placeDatabase.ts`（保存前核对数据库没有换过）；`server/src/scripts/backfill-places.ts`、`api-usage.ts`；`web/src/pages/Places.vue`；`web/src/components/gallery/PlaceView.vue`（整页和大图里的窗口共用）、`PlaceWindow.vue`、`placeScope.ts`、`web/src/components/gallery/place/`（含地图和照片各占多少的 `curtain.ts`）、`web/src/components/gallery/gpx/`（GPX 轨迹页签）；`web/src/utils/gpx.ts`、`gpxFile.ts`、`gpxWorker.ts`、`gpxPhotos.ts`；`web/src/locales/gpx.ts`；`web/src/components/ListAdd.vue`（与图库列表共用的「添加」行）；`web/src/components/gallery/PhotoViewer.vue`（信息栏「地点」、推荐与确认）；`web/src/composables/shortcuts.ts`（「地点」一组与确认推荐的快捷键）；`web/src/utils/placesApi.ts`、`photoPoint.ts`（有效坐标、未标地点的前端判断）；`web/src/utils/albumFilter.ts`（`placeLabel`、原地名也能匹配）、`albumDays.ts`（按地点排布） | 地点组、照片的有效坐标、地名优先级、高德 / Mapbox / Google 取名与自动挑选、API 用量与限额、扫描时的地名流程、地点页（全部 / 未标地点 / 常用地点三页、勾选与看大图、保存与恢复、撤销）、未标地点的推荐与分段、常用地点与原地名、地图点选与纠偏、同时段拍摄、按名字搜索与坐标换算、GPX 轨迹补位置（列出照片、按拍摄时刻估算、跳过原因、补时区、查看与勾选、确认保存与撤销）、相册里的地名显示、维护命令 |
| `docs/photo-sequences.md` | `server/src/services/sequenceGroups.ts`、`exif.ts`（连拍线索）、`scan.ts`、`libraries.ts`（重新分组的时机）；`server/src/scripts/backfill-sequence-signals.ts`、`recompute-sequence-groups.ts`；`web/src/components/gallery/GalleryCard.vue`、`PhotoViewer.vue`（组内胶片条）；`web/src/utils/groupPhotosByDate.ts`、`sequenceLabels.ts`；`web/src/stores/photos.ts` | 连拍与包围曝光：各品牌怎样判定「同一串」、画廊里合并成一张卡片、查看器里的组内切换、维护命令 |
| `docs/raw-photos.md` | `server/src/utils/rawFile.ts`、`fileName.ts`；`server/src/services/raw.ts`、`scan.ts`（配对、换文件、合并）、`tiles.ts`、`screenPreview.ts`；`server/src/routes/photos.ts`（文件信息、RAW 画面）；`web/src/components/gallery/GalleryCard.vue`（角标）、`PhotoViewer.vue`（JPG / RAW 切换、「文件」一组）、`useTileLayer.ts` | 相机 RAW：支持的后缀、同名 JPG 和 RAW 的配对、自带预览图的几种情况、搜索与筛选、只增删其中一个文件时的处理 |
| `docs/live-photos.md` | `server/src/services/livePhotos.ts`、`scan.ts`（配对和重新核对、图库内移动）、`trash.ts`（删除前的核对、先放视频）、`libraryRelocate.ts`（换位置）；`server/src/routes/photos.ts`（文件信息、播放用的视频）；`web/src/components/gallery/LiveIcon.vue`、`LiveVideo.vue`、`useLivePlay.ts`、`GalleryCard.vue`、`PhotoView.vue`（大图左上角）、`PhotoViewer.vue`（「文件」一组）；`web/src/utils/liveVideo.ts`（播放失败的原因）；`web/src/composables/shortcuts.ts`（`viewer.live`）；`web/src/components/album/AlbumCanvas.vue`、`web/src/pages/Trash.vue`（图标）；`web/src/utils/trashFiles.ts`（文件个数） | iPhone 实况照片：怎样才算一对、图标和「实况」、播放的三种方式与声音、放不了的原因、三种删法各删哪些文件、删除前的核对、重新扫描后的变化 |
| `docs/shooting-info.md` | `server/src/services/exif.ts`；`server/src/scripts/backfill-shooting-info.ts`；`web/src/utils/shootingInfo.ts`；`web/src/components/gallery/PhotoViewer.vue`（「拍摄参数」） | 拍摄参数（曝光补偿、测光、白平衡、对焦距离、防抖等）的入库规则与显示格式 |
| `docs/globe-intro.md` | `web/src/utils/globeIntro.ts`、`copyText.ts`；`web/src/components/map/GlobeIntroDebug.vue`；`web/src/pages/MapGlobe.vue`；`web/src/composables/useMapCommon.ts`；`web/src/main.ts`（IP 定位预热） | 足迹页入场动画：目标位置的回退顺序、定位缓存与 IP 定位、占屏比例、交互规则、调试面板的入场栏 |
| `docs/globe-layers.md` | `web/src/utils/globeLayers.ts`、`nightLights.ts`、`nightRing.ts`、`mapBubblePreview.ts`、`mapPhotoList.ts`、`mapRefresh.ts`；`web/src/components/map/GlobeLayerSwitch.vue`、`GlobeIntroDebug.vue`（地形栏）、`MapNoKeyState.vue`；`web/src/pages/MapGlobe.vue`；`web/src/composables/useMapCommon.ts`（切底图、夜景光照与雾效）、`mapboxToken.ts`、`useMapWithToken.ts`；`web/src/utils/mapMarkerPool.ts`；`web/src/components/PhotoHoverPreview.vue`（气泡和夜景共用的预览）、`MapCluster.vue`（气泡）；`web/src/utils/clustering.ts`（`PhotoMarker` 的夜景字段、`bubbleMarker`）；`server/src/routes/photos.ts`（位置接口返回的国家、城市、地点名和成片结果）；`web/src/stores/photos.ts`（`parsePhotos`，足迹打开查看器时复用）；`web/src/components/gallery/PhotoViewer.vue`（从气泡预览或夜景光圈打开的共享查看器）；`web/src/components/map/MapLangSwitch.vue`（中 / En） | 足迹页的底图（标准 / 卫星 / 夜景）、扫描和查询地名后的自动更新、标准和卫星底图的气泡预览（取名、打开整组、触屏与键盘）、夜景的城市灯、位置光点、光圈选片、预览卡片（成片优先）与打开查看器、键盘与触屏、3D 地形、气泡的地形遮挡淡化、无 Mapbox 密钥时的空状态 |
| `docs/settings.md` | `web/src/components/SettingsCenter.vue`；`web/src/components/settings/`；`web/src/components/ResetModal.vue`；`web/src/composables/colorMode.ts`、`motion.ts`、`nightSky.ts`、`viewerExit.ts`、`focusMark.ts`（对焦点记号的开关与显示时机，记号画在 `web/src/components/gallery/PhotoView.vue`）、`shortcuts.ts`、`mapboxToken.ts`、`useMapWithToken.ts`、`settingsControl.ts`、`scanThreads.ts`、`uiText.ts`、`dialogKeys.ts`、`web/src/locales/`、`web/src/components/library/SliderRow.vue`、`ScanThreadSlider.vue`、`server/src/services/librarySettings.ts`；`web/src/utils/serverVersion.ts`、`dayNight.ts`；`web/vite.config.ts`（首屏日夜脚本）；`server/src/config.ts`（版本号取值）；`server/src/routes/config.ts`、`server/src/routes/reset.ts`；`server/src/services/apiKeys.ts`、`apiUsage.ts`、`reset.ts`、`confirmSkip.ts`；`server/src/index.ts`（只监听本机）；`web/src/composables/confirmSkip.ts`；`web/src/components/album/ConfirmDialog.vue`、`DialogShell.vue`；`web/src/components/library/confirmPolicy.ts`、`web/src/pages/Library.vue`（`requestConfirm`）；`web/src/components/tasks/TaskCancelConfirm.vue` | 设置中心：各分类（通用、外观、快捷键、图库、智能识别、接口与额度）、界面语言（选项、记忆、翻译范围与例外）、显示对焦点记号、设置叠在其他对话框上时 Esc 逐层关闭、确认弹窗（哪些能勾选「以后不再显示」、例外、保存与全部恢复）、日夜模式、快捷键页的用户侧行为、成片文件夹、缓存上限、扫描线程、HEIC 同时解码、重置、API 额度与密钥（含前端地图运行时读取 Mapbox 密钥与无密钥跳转）、本机访问与安全（任务进度环和任务列表见 `library.md`「后台任务」） |
| `docs/local-ai.md` | `server/src/services/ai/`；`server/src/routes/ai.ts`；`server/src/routes/findPhotos.ts`、`ocr.ts`、`scenes.ts`；`server/src/services/ocr/`、`scenes/`、`peopleAi.ts`；`web/src/composables/ai.ts`；`web/src/components/ai/`；`web/src/components/library/RecognitionPanel.vue`、`RecognitionCard.vue`、`aiWires.ts`；`web/src/components/settings/panes/AiPane.vue`；`web/src/components/nav/searchBlocked.ts`；`web/src/components/gallery/find/`、`web/src/components/ocr/`、`web/src/components/scenes/`；`web/src/components/SettingsCenter.vue`（识别的进度、暂停）；`web/src/utils/aiApi.ts`；`web/src/locales/ai.ts`、`findPhotos.ts`、`ocr.ts`、`scenes.ts` | 智能识别：入口、MyPhotoMap AI 的安装前提与自动连接、按图库开启和关闭的规则、识别的先后与暂停、给扫描等任务让路、同时处理的张数与实测依据、失败和断开后怎样继续、模型的选择、下载与更换、以文搜图、以图搜图和找相似、场景与物品、照片文字的搜索、提取与订正、清除识别结果、没有连接时能用什么、MT Photos AI 与 Immich 兼容连接、常见提示、传出哪些资料、已知限制 |
| `docs/ai-pipeline.md` | `server/src/services/ai/`；`server/src/services/tasks.ts`、`scan.ts`、`scanTask.ts`、`embeddedPreview.ts`、`raw.ts`、`screenPreview.ts`、`faceTask.ts`、`peopleAi.ts`、`compareLibrary.ts`、`comparePictures.ts`、`similarPairs.ts`、`fileContent.ts`；`server/src/utils/concurrency.ts`；MyPhotoMap-AI 仓库的 `mpm_ai/scheduler.py`、`worker.py`、`runtime.py`、`config.py`、`pipeline.py`、`mpm_ai/adapters/` | 从扫描入库到三项识别和相似分组的全过程：架构、两个图库的时间线、并行与先后、取消、插队和恢复、模型的加载、驻留与批处理能力、各格式读取路径、各层数据的寿命、新图库与已有图库、向量分块、瓶颈与调度取舍。开发分支和设想单独注明，合并或放弃后要改 |
| `docs/ai-pipeline-benchmarks.md` | 无对应代码（记录开发实验，结论用在 `docs/ai-pipeline.md`） | 相似分组、三款模型同时驻留、同时准备多张、文件查重的实测条件、数字、推算和未测范围 |
| `docs/performance.md` | `server/src/index.ts`、`db.ts`；`server/src/services/startup.ts`、`layoutCache.ts`、`photoIndex.ts`、`readRevision.ts`、`scan.ts`、`scanMatching.ts`、`placePending.ts`、`cacheFiles.ts`、`librarySettingKeys.ts`、`ocr/gallery.ts`、`people.ts`、`ai/findPhotos.ts`、`compareLibrary.ts`、`compare.ts`、`placeSuggest.ts`、`locationData.ts`、`albums.ts`、`albumWorkers.ts`、`albumRead.ts`、`albumMembers.ts`、`suggestions.ts`、`autoCovers.ts`、`libraryCovers.ts`、`reset.ts`、`trash.ts`；`server/test/album-workers.test.ts`、`page-reading.test.ts`、`place-pending.test.ts`、`reuse.test.ts`；`web/src/composables/firstPage.ts`、`web/src/components/gallery/ApertureIntro.vue`、`web/src/utils/albumViewport.ts`、`web/src/components/album/AlbumCanvas.vue` | 大图库的启动、排版数据保存、扫描收尾、页面按需读取、统计复用、大相册绘制、封面固定、地点整理、清理和移除的规则与限制 |
| `docs/performance-benchmarks.md` | `server/scripts/perf/`、`server/scripts/HowToUse.md`（大图库响应时间） | 大图库的测试条件、启动和切页耗时、请求等待、传输量、大相册绘制、扫描收尾、页面操作、清理和移除、内存、索引成本和未测范围 |
| `docs/ai-model-benchmarks.md` | 无对应代码（记录独立实验和识别服务联调的实测；软件里的用法见 `docs/local-ai.md`） | 本机 AI 模型实测记录：搜图、以图搜图、OCR、人脸、场景分类的样本、版本、口径、准确率、速度、显存，CPU / CUDA / DirectML 对照，本机识别服务联调与 OCR 杂字门槛，未测范围与缺失数据；`docs/ai-model-benchmarks/` 下按日期归档的完整实验报告（可公开版本） |
| `docs/install.md` | `packaging/`；`server/src/config.ts`（打包模式的端口与数据目录）；`server/src/services/staticWeb.ts`、`captureTimeUpgrade.ts`；`server/src/middleware/upgradeBlocked.ts`；`server/src/index.ts`（版本、关闭服务） | Windows 安装版：安装位置与数据位置、控制面板各项、更新包与完整安装包、拍摄时间的升级与备份、卸载、发布新版本的步骤 |
| `AgentDocs/UI.md` | `web/src/composables/shortcuts.ts`；`web/src/directives/tooltip.ts`；`web/src/styles.css`（`.app-tooltip`、`.tip-host`、字体变量）；`web/src/components/settings/panes/ShortcutsPane.vue`、`web/src/components/settings/settings.css`、`web/src/components/settings/HelpTip.vue`；`web/src/components/page/`（四个整页共用的框架和字号）、`web/src/components/nav/`；`web/src/components/gallery/PhotoViewer.vue`（快捷键处理的参考写法）；`web/src/components/album/ConfirmDialog.vue`、`web/src/composables/confirmSkip.ts`、`web/src/components/library/confirmPolicy.ts`（确认框与「以后不再显示」的接入） | 界面规范：图标与文字按钮、悬浮提示、快捷键登记、无障碍、分组与层级、字体、整页的框架与字号、滚动与展开、同一个数只算一次、界面稳定、同类控件、确认框 |
| `AgentDocs/COPY.md` | 无对应代码（约束全站界面文案与 `docs/` 术语） | 界面文案规范：选词原则（日常常用词且不说口语安抚）、选填标记与报错格式、禁用词对照、全应用术语表、按钮与提示长度规则、自查方法 |
| `AgentDocs/DATA.md` | `server/src/db.ts`；`server/src/services/scan.ts`、`scanMatching.ts`、`readRevision.ts`、`libraries.ts`、`libraryCovers.ts`、`libraryRoot.ts`、`librarySettings.ts`、`libraryStorage.ts`、`libraryRelocate.ts`、`cacheMigration.ts`、`albums.ts`、`albumMoves.ts`、`albumMoveSchema.ts`、`photoFilter.ts`、`editDetection.ts`、`sequenceGroups.ts`、`places.ts`、`screenPreview.ts`、`reset.ts`、`trash.ts`、`deletedPhotos.ts`、`picks.ts`、`*Backfill.ts`；`server/src/utils/cacheNames.ts`、`keys.ts`、`folderPath.ts`、`scanRoot.ts`；`server/src/scripts/` | 数据依赖：照片 id 与路径怎么来、按照片 id / 路径引用的表和字段、缓存文件命名、路径比较规则、派生数据与用户数据、改动前检查清单、全项目数据读写、缓存与增量刷新的设计和验收原则 |
| `AgentDocs/SOURCES.md` | 来源清单（第 2 节）里列出的文件和测试 | 同一个数据只有一个来源：规则、来源清单、普查办法与提示词、自动检查 |
| `AgentDocs/WORKFLOW.md` | `.github/`（`ISSUE_TEMPLATE/`、`pull_request_template.md`）；`server/package.json`、`web/package.json`（预览用的启动命令） | Issue、分支、提交、PR、合并、看板、Milestone、Release 的流程与约定，本地预览的做法 |
| `AgentDocs/DEBUGGING.md` | 无对应代码 | 排查主人反馈 bug 的做法：先列方向、细问主人、做小实验，再查；卡住就停下再问 |
| `AgentDocs/CLEANUP.md` | 无对应代码 | 任务收尾清理临时文件的规则 |
| `AgentDocs/DOCS.md` | 无对应代码 | 本页：写文档的规则、对照表、核对流程 |
| `AGENTS.md` | 无对应代码 | 给 Agent 的规则索引：什么时候读哪份规范，以及几条通用规则 |

`web/src/components/gallery/PhotoView.vue` 是从 `PhotoViewer.vue` 拆出来的看图主体，照片查看器和地点页的看大图共用。表里写到 `PhotoViewer.vue` 的看图功能（预览与瓦片、胶片条、JPG / RAW 切换等），代码可能在 `PhotoView.vue` 里，按同一行对应。

### 3.2 不对应任何文档的代码

下面这些代码目前没有对应的文档。PR 只改了它们时，核对流程不报「对照表缺这块代码」。

- `web/src/pages/Home.vue` 和 `web/src/components/home/`（隐藏主页）；
- `web/src/utils/clustering.ts`、`screenCluster.ts`（足迹页按屏幕距离把照片聚合成气泡的算法）。例外：`clustering.ts` 里为夜景加的字段与 `bubbleMarker` 归 3.1 的 `docs/globe-layers.md`；
- 大图库测量脚本 `server/scripts/perf/` 的运行说明在 `server/scripts/HowToUse.md`；
- `server/scripts/`、`server/src/scripts/`里的一次性脚本（`dump-photos.ts`、`reset-db.ts`、`scan-once.ts`、`update-aspect-ratio.ts`、`backfill-focus-point.ts`）；
- `server/test/`（后端的自动测试，`pnpm test` 运行，各测试对应的功能见各自的文档）；
- 构建与依赖配置：`package.json`、`pnpm-lock.yaml`、`tsconfig.json`、`vite.config.ts`（其中首屏日夜脚本见 3.1 的 `docs/settings.md`）等。

以上之外、又不在 3.1 里的代码，就是对照表缺的。

### 3.3 维护这张表

- 新增一份 `docs/*.md` 或 `AgentDocs/*.md`，同一个 PR 里在 3.1 加一行。
- 某块代码改由另一份文档覆盖（功能拆分、合并、挪位置），同一个 PR 里更新两份文档对应的行。
- 新增或重命名的文件落在表里某个目录范围内时不用改表；落在范围之外、而且属于已有文档讲的功能时，把它加进对应那行。
- 新增的代码不属于任何文档讲的功能、也不需要文档（按第 2 节「什么时候要写」判断）时，把它加进 3.2。

---

## 4. 合并后核对流程

「文档维护」Bot 和任何做文档核对的 Agent 都按这一节做。目的是找出合并之后和代码对不上的文档行，只报告，不修改。

对每个已合并的 PR 依次做：

### 4.1 看它是不是结束 Issue 的那个 PR

PR 描述里写了 `Closes #n` 的才是。

- **是**：它该带上文档（见第 2 节「什么时候写」「什么时候要写」）。
- **不是**（只完成总入口 Issue 其中一项的中间 PR、没有 Issue 的小改动）：按规则本来就不写文档，所以**不报「文档没更新」**。但仍然要核对它有没有让现有文档变得**错误**。

### 4.2 按对照表找文档

- 取 PR 改动的文件路径，到 3.1 里找对应的文档，只读这些文档里相关的小节，不必通读全部手册。
- 改动的路径不在 3.1，也不在 3.2：报告「对照表缺这块代码」，附上路径。
- 只改了 3.2 里的代码、或只改了文档本身（`docs:` 提交）：不需要核对代码对应的文档，记「已核对，无问题」。

### 4.3 判断要报什么

**要报：**

- 文档里的说法和合并后的行为相反或已经过时：规则、阈值的含义、操作步骤、入口位置、默认行为；
- 结束 Issue 的 PR 新增了一个满足第 2 节「什么时候要写」条件的功能，却没有文档；
- `AgentDocs` 里的规则和代码对不上，例如 UI.md 说快捷键都在 `shortcuts.ts` 登记，代码却另起了一套。

**不报：**

- `docs/` 里本来就不写的内容：接口路径、函数名、文件清单、具体数值；
- 纯措辞偏好（违反第 2 节「文字风格」的除外）；
- 修 bug、调样式、小的体验调整、单纯重构这类按规则不用写文档的改动（前提是没有让现有文档的说法变错）。

### 4.4 报告格式

每个问题一行：

```
`文档文件:行号` → 现在写的是什么、哪里不对 → 由哪个 PR 引起（PR 标题和链接，带功能名称） → 建议怎么改（一句话）
```

例如：

```
`docs/gallery.md:44` → 写「热力图分五档」，合并后改为六档 → 由 PR #<编号>「feat(gallery): <功能名称>」引起（链接） → 把五档改成六档，并更新各档的张数
```

上面的内容只是示意。没有问题的 PR 合成一行，如「PR #<编号>「fix(album): <功能名称>」已核对，无问题」。引用 Issue 或 PR 时按 AGENTS.md 规则带上功能名称，不能只写编号。

### 4.5 后续

- 报告只给主人看：不直接改文档，也不在 PR 或 Issue 上评论。
- 主人看过后，把确认要改的行交给「开发」，开一个只改文档的 PR（走 [WORKFLOW.md](WORKFLOW.md) 的分支、提交、PR 流程）。

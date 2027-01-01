# MyPhotoMap

**本地优先的个人照片画廊与三维足迹地图。**  

[![Release](https://img.shields.io/github/v/release/NEAL3K/MyPhotoMap)](https://github.com/NEAL3K/MyPhotoMap/releases/latest)
![Platform](https://img.shields.io/badge/platform-Windows%2064--bit-0078D6)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

*目前处于活跃开发期，欢迎反馈问题与建议。*

![三维足迹地球：照片按拍摄位置落在地球上](docs/images/globe.webp)

---

## 核心特性

### 时间轴画廊与多维筛选

按年、月、日排开全部照片，照片保持原比例，一行左右撑满，大小有三档。点顶部的日期打开年度拍摄热力图，或用右侧时间轴，快速跳转到任意一天。

- **连拍与包围曝光叠放**：自动将连续拍下的一串照片合为一叠，点开再逐张挑选（目前已支持索尼、iPhone 及佳能部分模式，更多品牌持续适配中）。
- **选片夹**：在画廊批量勾选或在大图里按 T，把选中的照片放进原图旁的 `MyPhotoMap_picked` 或同一磁盘的指定文件夹，默认优先 RAW。用硬链接，不多占空间，再按存放目录集中核对，见 [docs/picks.md](docs/picks.md)。
- **打星**：看大图时按 1～5 打星，也可以在画廊里选中多张一次打，再按星级筛选或存成相册。星级只存在软件里，不改原图，见 [docs/gallery.md](docs/gallery.md)。
- **标签**：给照片加上「要冲印」「发给朋友」这类自己写的标签，大图里一张张加，画廊里选中多张一次加，再按标签筛选或存成相册。标签同样只存在软件里，见 [docs/gallery.md](docs/gallery.md)。
- **重复与相似**：在后台把不同文件夹里完全相同的文件、裁切或调色过的相近照片分好组，按月份翻看，两张并排或用滑块对比；连拍和勾选的照片也能直接对照，边比边打星、放进垃圾桶，见 [docs/duplicates.md](docs/duplicates.md)。
- **先标记、后删除**：挑片时把废片放进软件的垃圾桶，当场选好删 JPG、RAW 还是两者，文件不动、随时可恢复；核对后再放进 Windows 回收站。
- **一个搜索框**：按文件名、文件夹名和照片里的文字一起找；连接本机识别服务后，还能用一句话描述画面，或拿一张图片找相似的。
- **年度画册**：每年一本，把这一年的拍摄时间、地点、器材和成片编成可以翻看的小册子，见 [docs/year-book.md](docs/year-book.md)。
- **摄影级条件筛选**：按日期、地点、文件夹、相机、镜头、焦段、早晚时段、横竖构图、成片状态、星级、标签、有没有 RAW 组合筛选，结果可直接存为相册。

![画廊：年度拍摄热力图，照片按年、月、日排开，连拍叠成一叠](docs/images/gallery.webp)

### 按经历整理相册

为一次旅行、一场活动或一个主题建册；同一张照片可归入多本相册，不复制原图。

- **自动发现旅行与活动**：结合拍摄时间与地点，自动识别「多日旅行」「展会活动」等经历并生成建册建议，确认后创建。
- **规则收录 + 手动调整**：设好筛选条件后新增照片自动归入，也支持随时手动增删；册内可按天、时段、地点、镜头或焦段排布，未归册的成片汇总在「散页」。

<p>
  <img src="docs/images/albums.webp" alt="相册墙" width="49%">
  <img src="docs/images/album-detail.webp" alt="旅行相册内页，按天排布" width="49%">
</p>

### 成片识别与大图查看

- **自动识别后期作品**：根据照片修图信息自动认出成片，也可将指定文件夹（默认 `outputs`）整体标记为「成片」，识别有误可手动修正。
- **原片一键对照**：原片同在图库中时，在大图查看器里可直接在成片与原片间切换；右侧显示完整拍摄参数（相机、镜头、光圈、快门、焦距等），支持修改地名与加入相册。

<p>
  <img src="docs/images/viewer.webp" alt="大图查看器：基本信息与拍摄参数" width="49%">
  <img src="docs/images/viewer-original.webp" alt="大图查看器：拍摄位置、后期信息和查看原片" width="49%">
</p>

### 按人物查看（可选）

连接本机的 [MyPhotoMap AI](https://github.com/NEAL3K/MyPhotoMap-AI/releases/latest) 后，软件会找出照片里的人脸并自动聚成人物，打开就能看，不必逐个起名。两个人混在一起时可以一次拆开，每次整理都留有操作历史，可以撤销和重做。每个图库可以单独关闭识别，见 [docs/people.md](docs/people.md)。

### 高像素也流畅

- **大图翻看**：先显示适合屏幕的预览图，放大时只加载看得见的那一块，不必载入整张原图。索尼 A7R VI 的 6600 万像素 JPG 也能流畅翻看和缩放。
- **连贯的动画**：相册里几百张照片铺在同一张画布上，拖动、缩放、切换排布都有过渡动画；也可以切换到低动效。

### 三维足迹

带定位的照片按拍摄位置显示在三维地球上。左下角可切换标准、卫星和夜景三种底图，也可单独开启 3D 地形。

标准和卫星底图用气泡显示照片。鼠标移到气泡上即可预览，点击预览查看整组照片，或从选中的一张开始翻看。

夜景用城市灯光显示照片分布。放大后，用跟随鼠标的光圈选中附近的拍摄地点，点击即可按时间翻看圈内照片。

没有定位的照片可以参考同一天前后带定位的照片一键补上地点，也能按名字搜索或在地图上点选；定位不准的照片可在地图上纠正。常去的地方可以设为「家」这样的常用地点，范围内的新旧照片都用这个名字，原地名照样能搜到。手动补的位置只记在软件里，不改原图，见 [docs/place-names.md](docs/place-names.md)。

![足迹：卫星影像与立体地形上的照片](docs/images/footprint-3d.webp)

### 零侵入本地图库

- **原图留在原地**：一个文件夹即一个图库，浏览、扫描和整理时只读原图，不修改、不搬动。加入选片夹只给原图新建硬链接，不改动已有文件。只有在垃圾桶页主动执行删除，才会把文件放进 Windows 回收站，放不进回收站时不会改为彻底删除，见 [docs/trash.md](docs/trash.md)。
- **离线可逛，搬家可重连**：外接硬盘断开后仍可浏览缩略图和相册；硬盘换盘符或文件夹移动后重新指定位置即可，相册、封面与手动改过的地名和地点全部保留。
- **相机 RAW**：显示 RAW 里相机自带的预览图（不解码 RAW）；同名的 JPG 和 RAW 合成一张照片，看大图时可以切换。支持的后缀见 [docs/raw-photos.md](docs/raw-photos.md)。
- **iPhone 实况照片**：照片和它的视频算一张照片，鼠标停上去或在大图里就能播放；删除时一起放进 Windows 回收站；核对苹果写在文件里的编号，不会错删同名的其他视频，见 [docs/live-photos.md](docs/live-photos.md)。
- **格式与外观**：支持 JPEG、PNG、WebP、GIF、BMP、HEIC / HEIF，以及佳能、尼康、索尼、富士等相机的 RAW；内置日间 / 夜间两套配色（默认跟随系统）、自定义快捷键与低动效模式。

---

## 快速开始（Windows）

目前提供 64 位 Windows 安装包，无需额外安装运行环境。

1. **下载安装包**：前往 [发布页](https://github.com/NEAL3K/MyPhotoMap/releases/latest) 下载最新的 `MyPhotoMap-Setup-<版本号>.exe`。
2. **完成安装**：软件仅安装给当前用户，无需管理员权限。安装向导会让你分别选择**程序位置**与**数据存放位置**（保存索引、缩略图与设置，**不复制原图**；C 盘紧张可选到其他盘）。
3. **导入照片**：打开 MyPhotoMap 控制面板，点击 **「打开 MyPhotoMap」** 进入主界面；首次进入点击 **「添加图库」** 选择照片文件夹，扫描完成即可浏览。
4. **（可选）识别人物、搜图和照片文字**：从 [MyPhotoMap AI 发布页](https://github.com/NEAL3K/MyPhotoMap-AI/releases/latest) 下载 `MyPhotoMap-AI-<版本号>-windows-x64.zip`，解压后运行 `Setup.exe`，选好模型再点「启动」，MyPhotoMap 会自动连接，见 [docs/local-ai.md](docs/local-ai.md#2-准备-myphotomap-ai)。

<details>
<summary>安装与日常使用说明（SmartScreen 提示、托盘驻留、更新与卸载）</summary>

- **Windows「未知发布者」提示**：安装包暂未购买数字签名，首次运行如弹出「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。
- **窗口与托盘**：默认以无地址栏独立窗口打开（可在控制面板改为默认浏览器）。关闭窗口时程序收进系统托盘，不中断后台扫描；彻底退出请在控制面板或右键托盘图标选择 **「退出」**。
- **手动更新**：在控制面板点击 **「检查更新」**，软件不会在后台静默更新。
- **卸载**：卸载前先退出软件，再在 Windows「设置 → 应用」中卸载。卸载默认保留数据文件夹，重装后记录仍在；不需要可手动删除。

</details>

---

## 配置地图与地名服务（推荐）

**建议完成配置，以体验完整的 MyPhotoMap。** 三维足迹、查看器小地图、画廊与相册的自动城市/景点识别，以及基于地点的旅行相册建议，都依赖地图与地名接口。三家服务商均提供免费额度，个人日常使用通常够用。（如果想先试用画廊和相册，也可以暂时跳过，随时在设置中补填。）

| 服务商 | 用途 | 推荐场景 | 申请入口 |
|---|---|---|---|
| **Mapbox** | 显示三维足迹、地点页的地图和查看器中的小地图；查询中国大陆以外的城市与区域名 | 核心推荐 | [mapbox.com](https://www.mapbox.com) |
| **高德地图** | 查询中国大陆的城市、街道和景点名（申请类型选「Web 服务」） | 国内拍照推荐 | [lbs.amap.com](https://lbs.amap.com) |
| **Google Places** | 补全中国大陆以外的具体景点名（需开启 `Places API (New)`） | 海外拍照可选 | [console.cloud.google.com](https://console.cloud.google.com) |

- **配置入口**：点击界面左下角 **设置 → 接口与额度**，填入密钥并点击 **「保存」**（保存时会自动测试连通性）。
- **额度保护**：软件会在本机统计接口调用次数并在达到上限后自动停查；为彻底避免超额计费，建议同时在各服务商后台设置用量上限（免费额度与计费规则以官网为准）。

---

## 数据与隐私

**你的照片不会上传。** 原照片、缩略图、相册和所有整理记录全部保存在本机；服务端仅监听 `127.0.0.1` 并校验本机 `Host` / `Origin`，不对局域网开放。

软件仅在以下场景发起网络请求：

| 场景 | 发出的信息 | 触发条件 |
|---|---|---|
| **查询地名** | 照片的拍摄位置坐标（不发送画面或文件名） | 配置对应密钥后，扫描新照片或手动查询地名时（发往高德 / Mapbox / Google） |
| **地图显示** | 地图底图与地形数据请求 | 配置 Mapbox 密钥后，打开足迹或小地图时 |
| **地球初始视角** | 本机网络出口 IP（请求 `get.geojs.io`，结果缓存 6 小时） | 打开页面时用于将地球默认转到所在城市附近；无缓存进入足迹页时浏览器可能询问定位，拒绝不影响使用 |
| **界面字体** | 字体文件请求（jsDelivr / Google Fonts） | 打开界面时加载中英文字体，断网自动回退为系统字体 |
| **检查更新** | 最新版本查询（GitHub Releases） | 仅在控制面板手动点击「检查更新」时触发 |

人物识别、搜图和文本识别都在本机进行。安装 [MyPhotoMap AI](https://github.com/NEAL3K/MyPhotoMap-AI/releases/latest) 并下载模型后默认开启，每个图库可以单独关闭。缩小的照片画面只发给这台电脑上的识别服务，软件不接受其他电脑或网络上的地址，见 [docs/local-ai.md](docs/local-ai.md#13-传给识别服务的资料)。

> 填写的地图密钥保存在本机数据文件夹中，排查问题或分享文件时请勿将整个数据文件夹发给他人。

---

## 路线图

*以下规划会根据开发节奏与社区反馈动态调整，欢迎通过 [Issue](https://github.com/NEAL3K/MyPhotoMap/issues) 提出想法。*

### 近期计划

- [x] 无 GPS 照片手动补全地点（[#7](https://github.com/NEAL3K/MyPhotoMap/issues/7)）
- [x] 按 GPX 轨迹估算无 GPS 照片的位置，勾选并确认后写入图库
- [ ] 适配更多相机品牌的连拍与包围曝光识别（尼康、富士、佳能更多机型等）
- [x] 重复与相似照片识别，辅助跨目录去重与连拍挑片（[docs/duplicates.md](docs/duplicates.md)）
- [x] 给照片打星，按星级筛选
- [x] 给照片加自定义标签，按标签筛选

### 中期探索

- [x] 本地用一句话搜图与以图搜图（[docs/local-ai.md](docs/local-ai.md)）
- [x] 本地人脸识别，按人物查看照片（[docs/people.md](docs/people.md)）
- [ ] 按人物筛选照片，建人物相册
- [x] 本地照片文字识别（OCR）（[docs/local-ai.md](docs/local-ai.md)）
- [ ] 3D 地球旅行轨迹连线与足迹回放
- [ ] 年度拍摄统计与报告（城市足迹、常用机身/镜头/焦段、成片比例等）

### 远期愿景

- [x] iPhone 实况照片（Live Photo）：显示、播放和删除（[docs/live-photos.md](docs/live-photos.md)）
- [ ] 普通视频支持
- [ ] macOS / Linux 跨平台支持
- [ ] 多语言支持（完善英文界面）

---

## 本地开发

环境要求：[Node.js](https://nodejs.org) 24（`photomap` CLI 兼容 Node 22+）、[pnpm](https://pnpm.io)（具体版本见 [package.json](package.json) 的 `packageManager` 字段）。

```sh
git clone https://github.com/NEAL3K/MyPhotoMap.git
cd MyPhotoMap
pnpm install

# 分别在两个终端启动后端（默认 5175）与前端（默认 5173）
pnpm dev:server
pnpm dev:web
```

启动后访问 <http://localhost:5173>（并行开发可通过 `PORT`、`WEB_PORT`、`API_PORT` 调整端口）。开发模式下数据与缓存在 `server/data/`；如需通过文件配置环境变量或密钥，可将 [server/.env.example](server/.env.example) 复制为 `server/.env`（界面保存的密钥按服务商覆盖 `.env`，Windows 安装版不读取 `.env`）。

```sh
# 运行后端测试
pnpm --filter myphotomap-server test

# 构建后端与前端
pnpm build
```

### 项目结构

```text
MyPhotoMap/
├── web/          Vue 3 + TypeScript + Vite + Pinia + Vue Router + Tailwind CSS + Mapbox GL JS + GSAP
├── server/       Express + TypeScript + better-sqlite3 + sharp + exiftool-vendored + heic-decode + thumbhash + ws
│   └── cli/      零依赖命令行工具 photomap（photomap.mjs）
├── packaging/    Windows 控制面板（.NET Framework 4.8 WinForms）、Inno Setup 6 安装脚本与打包脚本
├── docs/         各子系统功能手册（规则、取舍与维护命令）
└── AgentDocs/    面向 AI 编码助手的仓库开发与文案规范
```

写操作接口除本机 `Host` / `Origin` 校验外，还要求携带每次启动时随机生成、仅当前用户可读的运行令牌。

### 命令行工具（`photomap`）

`photomap` 通过 HTTP 与正在运行的 MyPhotoMap 通信，与界面共用筛选和规则，改动会实时同步到已打开的界面；支持查询统计、管理相册、预设与自动建议（刻意不开放修改/删除照片原图等操作）。

```sh
# 无需全局安装直接运行
node server/cli/photomap.mjs help

# 或在 server/ 目录下全局链接后使用 photomap 命令
cd server && pnpm add -g link:.
```

完整命令说明见 [docs/albums.md](docs/albums.md)。

<details>
<summary>子系统文档与打包发布指南</summary>

- [docs/gallery.md](docs/gallery.md) — 画廊：年月日分组、日期面板与热力图、等高行排版、筛选、搜索与搜索历史、打星和标签、看大图
- [docs/year-book.md](docs/year-book.md) — 年度画册：每年一行的总览、整年统计的口径、各章出现的条件、配图怎么选、翻页与看大图
- [docs/duplicates.md](docs/duplicates.md) — 重复与相似：两种分组、按月份浏览、对比两张和边比边挑、撤销、忽略和找回
- [docs/picks.md](docs/picks.md) — 选片夹：存放位置、格式偏好、批量和单张加入、按存放目录核对、硬链接的影响与适用范围
- [docs/trash.md](docs/trash.md) — 垃圾桶与删除照片：放进垃圾桶、恢复、删除到 Windows 回收站、删不了的情况与 30 天内找回
- [docs/albums.md](docs/albums.md) — 相册：成员规则、筛选条件、相册墙、自动建议、常驻地与 `photomap` 命令行
- [docs/people.md](docs/people.md) — 人物：开启和关闭识别、自动分组、拆分与合并、大图里更正、操作历史与清除
- [docs/library.md](docs/library.md) — 图库管理：封面、扫描、移动配对、重新指定位置、缓存与高像素预览、放大瓦片、成片判定
- [docs/place-names.md](docs/place-names.md) — 地点命名：地点组、高德 / Mapbox / Google 数据源、API 限额、地点页、无 GPS 照片补地点、常用地点、地图纠偏与回填命令
- [docs/photo-sequences.md](docs/photo-sequences.md) — 连拍与包围曝光：各相机品牌判定规则与查看器内切换
- [docs/raw-photos.md](docs/raw-photos.md) — 相机 RAW：支持的格式、同名 JPG 和 RAW 的配对、预览图的显示与搜索
- [docs/live-photos.md](docs/live-photos.md) — 实况照片：怎样认出一对照片和视频、显示与播放、放不了时怎么办、删除时各删哪些文件
- [docs/shooting-info.md](docs/shooting-info.md) — 拍摄参数：EXIF / MakerNote 提取与展示规则
- [docs/globe-intro.md](docs/globe-intro.md) / [docs/globe-layers.md](docs/globe-layers.md) — 足迹页入场动画、底图（含气泡预览、夜景灯光与光圈选片）与 3D 地形
- [docs/settings.md](docs/settings.md) — 设置中心：通用（含确认弹窗）、外观、快捷键、图库配置、智能识别、API 密钥与额度
- [docs/local-ai.md](docs/local-ai.md) — 本机照片搜索与识别：连接 MyPhotoMap AI、按图库开启和关闭、模型、以文搜图和以图搜图、场景与物品、照片文字、兼容连接
- [docs/ai-model-benchmarks.md](docs/ai-model-benchmarks.md) — 本机 AI 模型实测记录：搜图、以图搜图、文字识别和人脸模型的准确率、速度与 CUDA / DirectML 对照
- [docs/install.md](docs/install.md) — Windows 安装版：控制面板、增量更新、升级备份与发布流程
- [packaging/README.md](packaging/README.md) — 打包脚本参数与控制面板启动参数

</details>

---

## 参与贡献

欢迎提交 [Issue](https://github.com/NEAL3K/MyPhotoMap/issues) 和 [Pull Request](https://github.com/NEAL3K/MyPhotoMap/pulls)。

- 分支命名、Conventional Commits 提交格式与合并约定见 [AgentDocs/WORKFLOW.md](AgentDocs/WORKFLOW.md)。
- 提交 PR 前请确保 `pnpm --filter myphotomap-server test` 与 `pnpm build` 通过。
- 反馈问题时，请勿附带含个人隐私的照片、数据库文件（`app.sqlite3`、`api-usage.sqlite3`）或真实密钥。

## 许可证

本项目自身代码按 [MIT 许可证](LICENSE) 发布，© 2025-2026 NEAL3K。

- 香港、澳门行政区界数据（`server/src/services/hkMacauBoundary.ts`）来自 [OpenStreetMap](https://www.openstreetmap.org/copyright)，按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 授权，**不适用 MIT 许可证**。
- 其余第三方依赖（如 `mapbox-gl`、`gsap`）及 Windows 安装包附带组件（ExifTool、libheif、sharp / libvips、Node.js 运行时等）的许可信息详见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

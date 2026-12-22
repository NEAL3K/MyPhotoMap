# MyPhotoMap

在自己电脑上翻看和整理照片的软件。

MyPhotoMap 读取你指定的照片文件夹，按拍摄时间排成画廊，把一趟旅行或一场活动收进相册，再把带拍摄位置的照片放到三维地球上。**原照片留在原来的文件夹里，软件不修改、不搬动、不删除原图。**

> **注意：目前处于早期开发阶段。** 主要在 Windows 上开发和使用，功能和保存方式还会继续调整，可能存在未发现的问题。虽然软件不会改动原图，**重要照片请务必自行另做备份。**

---

## 你能用它做什么

### 按时间翻找旧照片（画廊）

在画廊里，照片按年、月、日排开，配年度拍摄热力图和侧边时间轴，可以快速跳到某一年或某一天。

- **连拍叠成一张**：已支持机型（索尼、iPhone 及佳能部分连续拍摄模式）连续拍下的一串照片会合并成一张，点开再逐张查看。
- **想找哪张，按条件筛**：按日期、地点、文件夹、相机和镜头、焦段、早晚时段、横竖构图、是否修过或文件名组合筛选，结果可以直接存成相册。
- **查看大图与参数**：点开可以放大看细节，在右侧看拍摄参数（相机、镜头、光圈、快门、焦距等），也可以修改地名、标成「成片」或加入相册。

### 按经历整理回忆（相册与自动建议）

按一次旅行、一场活动或一个主题建立相册。同一张照片可以同时放进多本相册，不会复制原图。

- **自动收录 + 手动调整**：给相册设好条件（例如某段时间在某座城市拍的），以后新增的符合照片会自动归入；也可以手动加入或移出。
- **自动给出相册建议**：软件按拍摄时间和地点找出「多日旅行」「展会活动」这类经历，列成建议，确认后才创建相册。
- **多种排布方式**：相册内的照片可以按天、时段、地点、镜头或焦段分组排开，也可以只看成片。不属于任何相册的成片会留在「散页」里。

### 认出修过的作品（成片）

软件根据照片里的修图信息自动认出修过的作品，也可以把指定文件夹（默认 `outputs`）里的照片一律算成「成片」；认错了可以手动改。原片也在图库里时，看成片可以直接切回原片。

### 在地球上看走过的地方（足迹与星图）

手机和带定位的相机拍下的照片，会按拍摄位置落在三维地球上。

- **足迹**：在三维地球上查看去过的地点，支持切换标准地图、卫星影像和立体地形。
- **星图**：把所有拍摄地点显示为星点，框选一片即可预览附近的照片。

> 足迹、星图和自动查地名需要填写地图密钥（见下方「地图密钥」）；不填也能照常使用画廊和相册。

### 图库与使用体验

- **按文件夹管理**：一个文件夹就是一个图库；外接硬盘断开后，仍可浏览缩略图和相册。
- **文件夹搬家可重连**：硬盘换盘符或文件夹移动后，重新指定新位置即可，相册、封面和手动改过的地名都会保留。
- **支持格式**：JPEG、PNG、WebP、GIF、BMP、HEIC / HEIF。暂不支持相机 RAW。
- **外观与操作**：提供日间和夜间两套配色（默认跟随系统），支持自定义常用快捷键和低动效模式。

---

## 长什么样

（截图待补）

<!-- 截图占位 1：画廊
建议放画面：画廊主界面，展示按年/月/日排列的照片、日期旁的地点标签、年度拍摄热力图或筛选栏（可配日间或夜间其中一种配色）。 -->

<!-- 截图占位 2：相册墙与相册内页
建议放画面：相册墙上叠放成摞的相册卡片，或点进某本旅行相册后的按天分团画布（可体现「只看成片」或排布切换）。 -->

<!-- 截图占位 3：照片查看器
建议放画面：大图查看界面，右侧展开照片信息栏（显示拍摄参数、地名、后期/原片跳转），有连拍时可展示底部展开的连拍胶片条。 -->

<!-- 截图占位 4：足迹（三维地球）
建议放画面：三维地球上的照片气泡，卫星底图或开启立体地形的视角，体现地图与照片的结合。 -->

---

## 安装与上手（Windows）

目前提供 64 位 Windows 安装包，不需要另外安装运行环境。

1. **下载安装包**  
   打开 [发布页](https://github.com/NEAL3K/MyPhotoMap/releases/latest)，下载最新的 `MyPhotoMap-Setup-<版本号>.exe`。

2. **如果 Windows 弹出「未知发布者」提示**  
   安装包目前没有购买数字签名，双击后 Windows 可能会弹出「Windows 已保护你的电脑」并提示未知发布者。点弹窗里的 **「更多信息」**，再点下面出现的 **「仍要运行」** 即可继续。

3. **完成安装**  
   软件只装给当前用户，不需要管理员权限。安装向导会让你确认两个位置：
   - **程序位置**：软件本身装在这里，以后更新时会自动替换。
   - **数据存放位置**：保存照片记录、缩略图、预览图和设置（**不复制原照片**）；C 盘空间紧可以选到其他盘。

4. **打开软件**  
   安装完成后会打开 MyPhotoMap 控制面板，点 **「打开 MyPhotoMap」** 进入主界面。默认以无地址栏的独立窗口打开，可在控制面板里改为默认浏览器打开。

5. **添加第一个照片文件夹**  
   首次进入画廊时点 **「添加图库」**，选择放照片的文件夹，扫描完成后即可浏览。

**日常使用小提示：**
- 关闭窗口时程序收进系统托盘，不中断后台扫描；彻底关闭请在控制面板或右键托盘图标选 **「退出」**。
- 更新在控制面板点 **「检查更新」**，不会自动后台更新。
- 卸载前先退出软件，再到 Windows「设置 → 应用」卸载。卸载保留数据文件夹，重装后记录仍在；不需要时可手动删除。

---

## 地图密钥（选填）

**不填密钥也能正常使用。** 添加文件夹、画廊、筛选、相册和成片均不受影响；只是地图页为空，照片不会自动查出城市和景点名。

需要看地图或自动查地名时，再到对应官网注册账号并领取通行码（密钥）：

| 服务商 | 用来做什么 | 去哪里申请 |
|---|---|---|
| **Mapbox** | 显示足迹、星图和侧边小地图；查中国大陆以外的城市和区域名 | [mapbox.com](https://www.mapbox.com) |
| **高德地图** | 查中国大陆的城市、街道和景点名（申请时类型选「Web 服务」） | [lbs.amap.com](https://lbs.amap.com) |
| **Google Places** | 查中国大陆以外的具体景点名（在控制台开启「Places API (New)」这项地点查询服务后生成密钥） | [console.cloud.google.com](https://console.cloud.google.com) |

**填在哪里：** 点软件左下角**齿轮图标 → 设置 → 接口与额度**，填入对应栏并点 **「保存」**。保存时会试连一次并显示是否可用。

**关于费用：** 三家服务商各有免费额度，**超出额度或规则调整时可能收费**，以官网说明为准。软件会在本机统计查询次数，达到上限后自动停查；这只是本地提醒，想彻底避免扣费请同时在服务商后台设好用量上限。

---

## 隐私与联网说明

**你的照片不会上传。** 原照片、缩略图、相册和所有整理记录都只保存在你自己这台电脑上。软件也只在本机运行，同一网络下的手机或其他电脑打不开它。

不过，软件在以下几种情况下会联网，发出去的内容如下：

1. **查询地名**（仅在你填写了对应密钥后发生）：扫描完新照片，或你手动查地名、查远处景点时，软件会把照片里的**拍摄位置坐标**发给高德（中国大陆）或 Mapbox 与 Google（中国大陆以外，含港澳台），用来换回城市和景点名字。不会发送照片画面或文件名。
2. **显示地图**（仅在你填写了 Mapbox 密钥后发生）：打开足迹、星图或含小地图的页面时，会向 Mapbox 请求地图画面和地形数据。
3. **确定地球初始视角**：打开软件页面时，浏览器会向公共地址查询服务 `get.geojs.io` 发一次请求，用来按你的网络地址（IP）估算大概所在的城市，让足迹页打开时地球直接转到你附近。对方能看到你的网络出口地址；结果会在本机保留 6 小时，期间不再重复请求（目前没有单独关闭这项的开关）。如果还没有缓存就直接打开足迹页，浏览器也可能询问是否允许获取位置，拒绝不影响使用。
4. **加载界面字体**：打开界面时，浏览器会从 jsDelivr（`cdn.jsdelivr.net`）和 Google Fonts（`fonts.googleapis.com` / `fonts.gstatic.com`）加载界面的中英文字体。断网时会自动改用电脑自带字体，不影响使用。
5. **检查更新**：只有在控制面板主动点击「检查更新」时，才会连网查询 GitHub 是否有新版本。软件不会自动在后台检查或下载更新。

> **安全提醒**：你在设置里填写的地图密钥直接保存在本机的数据文件夹里，请不要把整个数据文件夹发给别人。

---

## 以下内容面向开发者

> 普通用户看到这里就可以停下了。下面的内容供想从源码运行、二次开发、使用命令行工具或参与贡献的开发者参考。

### 从源码运行

环境要求：
- [Node.js](https://nodejs.org) 24（CI 与开发均使用 Node 24；命令行工具 `photomap` 本身兼容 Node 22+）
- [pnpm](https://pnpm.io)（具体版本见 [package.json](package.json) 的 `packageManager` 字段）

安装依赖：

```sh
git clone https://github.com/NEAL3K/MyPhotoMap.git
cd MyPhotoMap
pnpm install
```

在两个终端里分别启动后端与前端开发服务器：

```sh
pnpm dev:server
```

```sh
pnpm dev:web
```

启动后在浏览器访问 <http://localhost:5173>（Vite 默认端口 `5173`，代理至后端默认端口 `5175`；并行开发时可通过 `PORT`、`WEB_PORT`、`API_PORT` 调整端口）。

- **数据与缓存**：开发模式下主数据库（`app.sqlite3`）、用量与密钥数据库（`api-usage.sqlite3`）以及缩略图、预览图缓存位于 `server/data/`（按服务端启动目录解析）。
- **环境变量**：需要修改端口、配置本地测试目录，或通过文件配置地图密钥和限额时，将 [server/.env.example](server/.env.example) 复制为 `server/.env` 后修改。在界面里保存的密钥会按服务商整体覆盖 `.env`；Windows 安装版不读取 `.env`。

### 测试、构建与打包

运行后端测试（Node 内置测试运行器 + `tsx`）：

```sh
pnpm --filter myphotomap-server test
```

本机内存紧张时，可以在 `server/` 目录下限制并发运行：

```sh
pnpm exec tsx --test --test-concurrency=5 test/*.test.ts
```

构建后端（TypeScript 类型检查与编译）和前端（Vite 构建）：

```sh
pnpm build
```

打包 Windows 安装包与增量更新包（编译安装向导需安装 Inno Setup 6，打包前内置 [packaging/secret-guard.mjs](packaging/secret-guard.mjs) 防止密钥打入产物）：

```powershell
node packaging/build-package.mjs --compile-installer --notes "更新说明1|更新说明2"
```

更多打包参数、更新测试与发布流程见 [packaging/README.md](packaging/README.md) 和 [docs/install.md](docs/install.md) 第 7 节。

### 项目结构与主要技术

```text
MyPhotoMap/
├── web/          Vue 3 + TypeScript + Vite + Pinia + Vue Router + Tailwind CSS + Mapbox GL JS + GSAP
├── server/       Express + TypeScript + better-sqlite3 + sharp + exiftool-vendored + heic-decode + thumbhash + ws
│   └── cli/      零依赖命令行工具 photomap（photomap.mjs）
├── packaging/    Windows 控制面板（.NET Framework 4.8 WinForms）、Inno Setup 6 安装脚本与打包脚本
├── docs/         各子系统功能手册（规则、取舍与维护命令）
└── AgentDocs/    面向 AI 编程助手的仓库开发与文案规范
```

安全模型：后端仅监听 `127.0.0.1` 并校验本机 `Host` / `Origin`，不对局域网开放；修改相册等写操作需要携带每次启动时随机生成、仅当前用户可读的运行令牌。

### 命令行工具（`photomap`）

`photomap` 通过 HTTP 与正在运行的 MyPhotoMap 通信，与界面共用同一套筛选、成员和「一天」规则，改动会实时同步到已打开的界面。它可用于查询/统计照片、管理相册、管理预设和自动建议，刻意不开放修改/删除照片文件、改地名或改扫描设置。

在 `server/` 目录下执行一次全局链接后即可在任意目录使用 `photomap`：

```sh
cd server
pnpm add -g link:.
```

也可以直接运行，无需全局安装：

```sh
node server/cli/photomap.mjs help
node server/cli/photomap.mjs help --json
```

完整命令清单与参数说明见 [docs/albums.md](docs/albums.md)。

### 文档入口

各子系统的详细规则、设计取舍和维护脚本说明都在 [`docs/`](docs/) 下：

- [docs/gallery.md](docs/gallery.md) — 画廊：年月日分组、小日期并排、瀑布流、筛选与搜索
- [docs/albums.md](docs/albums.md) — 相册：成员规则、筛选条件、相册墙、自动建议、常驻地与 `photomap` 命令行
- [docs/library.md](docs/library.md) — 图库管理：扫描、移动配对、重新指定位置、缓存与高像素预览、放大瓦片、成片判定
- [docs/place-names.md](docs/place-names.md) — 地点命名：地点组、高德 / Mapbox / Google 数据源、API 限额与回填命令
- [docs/photo-sequences.md](docs/photo-sequences.md) — 连拍与包围曝光：各相机品牌判定规则与查看器内切换
- [docs/shooting-info.md](docs/shooting-info.md) — 拍摄参数：EXIF / MakerNote 提取与展示规则
- [docs/globe-intro.md](docs/globe-intro.md) / [docs/globe-layers.md](docs/globe-layers.md) — 足迹页入场动画、底图与 3D 地形
- [docs/settings.md](docs/settings.md) — 设置中心：外观、快捷键、图库配置、API 密钥与额度
- [docs/install.md](docs/install.md) — Windows 安装版：控制面板、增量更新、升级备份与发布流程
- [packaging/README.md](packaging/README.md) — 打包脚本参数与控制面板启动参数

### 参与贡献

欢迎提交 [Issue](https://github.com/NEAL3K/MyPhotoMap/issues) 和 [Pull Request](https://github.com/NEAL3K/MyPhotoMap/pulls)。

- 仓库内置了 Bug / Feature / Task Issue 模板和 PR 模板；分支命名、Conventional Commits 提交格式与合并约定见 [AgentDocs/WORKFLOW.md](AgentDocs/WORKFLOW.md)。
- 提 PR 前请确保 `pnpm --filter myphotomap-server test` 与 `pnpm build` 通过。
- 反馈问题时，**请勿附带含个人信息的照片、数据库文件（`app.sqlite3`、`api-usage.sqlite3`）或任何真实密钥**。

### 许可证

本项目自身代码按 [MIT 许可证](LICENSE) 发布，© 2025-2026 NEAL3K。

**例外与第三方组件：**
- 香港、澳门行政区界数据（`server/src/services/hkMacauBoundary.ts`）来自 [OpenStreetMap](https://www.openstreetmap.org/copyright)，按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 授权，**不适用 MIT 许可证**。
- 部分依赖（如 `mapbox-gl`、`gsap`）不是开源许可；Windows 安装包另包含 ExifTool、libheif、sharp / libvips 预编译库及 Node.js 运行环境等组件。

详情见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

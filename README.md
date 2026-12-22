# MyPhotoMap

在自己电脑上浏览、整理和回顾照片的软件。它读取你指定的文件夹，按时间排成画廊，按经历收成相册，再把有位置信息的照片放到地球上。照片留在原来的文件夹里，软件不改动、不搬动原照片。

界面在浏览器里打开，服务只监听本机，手机和其他电脑访问不到。

> **目前是早期版本。** 主要在 Windows 上开发和使用，功能和数据格式还会变化，可能有没发现的问题。重要的照片请自己另做备份。

## 截图

（截图待补）

<!-- 截图由项目作者挑选后放在这里：画廊、相册墙、足迹。 -->

## 主要功能

**画廊**
- 按年、月、日分组的瀑布流；连拍和包围曝光合并成一张卡片。
- 按日期、地点、文件夹、器材、焦段、时段、构图和文件名筛选，结果可以直接存成相册。
- 查看器里可以放大看细节，查看拍摄参数，修改地名。

**相册**
- 按筛选条件自动收录，也可以手动加入和移出；一张照片可以在多本相册里。
- 按拍摄记录给出相册建议（例如一次多日旅行），确认后才创建。

**成片**
- 根据照片里的修图信息和文件夹名自动认出修过的作品，认错了可以手动改。

**足迹与星图**
- 有位置信息的照片显示在三维地球上，可切换卫星影像和立体地形。

**地名**
- 按拍摄位置查出城市和地点名称：中国大陆用高德，其他地区用 Mapbox 和 Google。

**图库管理**
- 一个文件夹就是一个图库。硬盘换盘符、文件夹搬家后可以重新指定位置，相册保留。
- 缩略图和预览图按图库生成和清理。

**其他**
- 支持 JPEG、PNG、WebP、GIF、BMP、HEIC / HEIF。不支持 RAW。
- 日间和夜间两套配色，可跟随系统。
- 命令行 `photomap` 可以查询照片和管理相册，见 [docs/albums.md](docs/albums.md)。

各项功能的详细规则见 [`docs/`](docs/)。

## 安装（Windows）

1. 到 [发布页](https://github.com/NEAL3K/MyPhotoMap/releases/latest) 下载 `MyPhotoMap-Setup-<版本>.exe`。
2. 运行安装程序。只装给当前用户，支持 64 位 Windows，不需要另外安装运行环境。
3. 安装包没有数字签名，Windows 提示「未知发布者」时，点「更多信息」→「仍要运行」。
4. 打开后按画廊里的引导添加照片文件夹。

安装、更新和卸载的说明见 [docs/install.md](docs/install.md)。

## 从源码运行

需要 [Node.js](https://nodejs.org) 24 和 [pnpm](https://pnpm.io)（版本见 `package.json` 的 `packageManager`）。

```sh
git clone https://github.com/NEAL3K/MyPhotoMap.git
cd MyPhotoMap
pnpm install
```

在两个终端里分别启动后端和网页：

```sh
pnpm dev:server
```

```sh
pnpm dev:web
```

然后打开 <http://localhost:5173>。数据库和缓存放在 `server/data/`。

需要改端口或把密钥写进文件时，把 `server/.env.example` 复制为 `server/.env` 再修改。

测试和构建：

```sh
pnpm --filter myphotomap-server test
pnpm build
```

打包 Windows 安装包见 [packaging/README.md](packaging/README.md)。

## 地图密钥

不填任何密钥也能扫描照片、用画廊和相册。地图和地名需要自己到服务商那里申请密钥，在「设置 → 接口与额度」里填写。

| 服务 | 用来做什么 | 申请 |
|---|---|---|
| Mapbox | 足迹、星图、小地图；中国大陆以外的区域名 | [mapbox.com](https://www.mapbox.com) |
| 高德（Web 服务） | 中国大陆的地名 | [lbs.amap.com](https://lbs.amap.com) |
| Google Places | 中国大陆以外的景点名 | [console.cloud.google.com](https://console.cloud.google.com) |

各家有自己的免费额度和计费规则，超出可能收费，以服务商的说明为准。软件会统计用量，达到设定的上限后停止查询，见 [docs/place-names.md](docs/place-names.md)。

## 哪些内容会发到网上

照片文件不会上传。以下情况会联网：

- 查地名时，把拍摄位置的坐标发给高德、Mapbox 或 Google。
- 显示地图时，向 Mapbox 请求地图。
- 打开足迹页时，可能用浏览器定位或按 IP 查大致位置（get.geojs.io）来决定初始视角。
- 网页字体从 Google Fonts 加载。
- 安装版点「检查更新」时查询发布页。

## 参与

欢迎提 [Issue](https://github.com/NEAL3K/MyPhotoMap/issues) 和 Pull Request。提问题时请不要附带含个人信息的照片、数据库或日志。

## 许可证

代码按 [MIT 许可证](LICENSE) 发布，© 2025-2026 NEAL3K。

例外：香港、澳门行政区界数据来自 OpenStreetMap，仍按 ODbL 1.0 授权。部分依赖（如 mapbox-gl、gsap）不是开源许可。详见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。

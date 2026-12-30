# 第三方组件与数据

MyPhotoMap 自己的代码按 [MIT 许可证](LICENSE) 发布。下面这些内容不属于 MyPhotoMap，按各自的许可证使用。

## 仓库里带的数据和文件

| 内容 | 位置 | 许可 |
|---|---|---|
| 香港、澳门的行政区界 | `server/src/services/hkMacauBoundary.ts` | 数据来自 [OpenStreetMap](https://www.openstreetmap.org/copyright)，© OpenStreetMap contributors，[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)。**这份数据不按 MIT 授权** |
| 安装程序的简体中文语言文件 | `packaging/installer/ChineseSimplified.isl` | 供 [Inno Setup](https://jrsoftware.org/isinfo.php) 使用，条目沿用它的语言文件格式（[Inno Setup License](https://jrsoftware.org/files/is/license.txt)）。译文的出处未能确认 |

## 需要单独注意许可的依赖

依赖不随源码提供，由 `pnpm install` 下载。完整清单见 `pnpm-lock.yaml`，多数是 MIT、ISC、BSD 或 Apache-2.0。下面几项不同：

| 组件 | 用途 | 许可 | 要注意什么 |
|---|---|---|---|
| [opencc-js](https://github.com/nk2028/opencc-js) | 照片文字检索时繁体转简体 | 程序 MIT，[opencc-data](https://github.com/nk2028/opencc-data) 词典 Apache-2.0 | 保留依赖包中的 LICENSE、LICENSES 和 THIRD_PARTY_LICENSES.md |
| [mapbox-gl](https://github.com/mapbox/mapbox-gl-js) | 地图 | [Mapbox 专有许可](https://github.com/mapbox/mapbox-gl-js/blob/main/LICENSE.txt) | 不是开源许可。使用时需要自己的 Mapbox 账号和密钥，并遵守 Mapbox 的服务条款 |
| [gsap](https://gsap.com) | 动画 | [GSAP Standard License](https://gsap.com/standard-license) | 可免费使用，但不是开源许可，对用途有限制 |
| [ExifTool](https://exiftool.org)（经 exiftool-vendored 引入，Windows 版自带 Perl） | 读取照片信息 | 与 Perl 相同：GPL 或 Artistic License 二选一 | 安装包里带有它 |
| [libheif-js](https://github.com/catdad-experiments/libheif-js)（libheif） | 解码 HEIC | LGPL-3.0 | 安装包里带有它 |
| [sharp](https://sharp.pixelplumbing.com) 的预编译库（libvips 及其依赖） | 处理图片 | sharp 为 Apache-2.0；预编译库里的 libvips 等为 LGPL，各组件清单见 [sharp-libvips](https://github.com/lovell/sharp-libvips) | 安装包里带有它 |

## Windows 安装包另外带的内容

安装包在上述依赖之外还带有 [Node.js](https://github.com/nodejs/node/blob/main/LICENSE) 运行环境（MIT，含它自己引用的第三方组件）。网页构建产物里包含 mapbox-gl、gsap、Vue 等前端依赖。

各组件的许可文本随安装包分发：网页依赖的在 `app/licenses`，其余在安装目录的 `licenses` 和各依赖自己的文件夹里。

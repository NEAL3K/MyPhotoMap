# 打包时补进安装包的许可文本

`packaging/licenses.mjs` 打包时自动收集各依赖自带的许可文件，包里没有许可文件时用 README 里的许可全文。这里只放两者都没有的部分，原样取自官方来源（取用日期 2026-12-23）。

依赖升级后，来源版本或许可变了要跟着换。

| 文件 | 来源 |
|---|---|
| `npm/thumbhash/LICENSE.md` | https://github.com/evanw/thumbhash/blob/main/LICENSE.md |
| `npm/@mapbox__jsonlint-lines-primitives/README.md` | https://github.com/mapbox/jsonlint/blob/master/README.md （许可全文在末尾） |
| `npm/gsap/LICENSE.txt` | https://gsap.com/standard-license （从网页提取正文） |
| `npm/heic-decode/LICENSE-ISC.txt` | SPDX 的 ISC 标准文本，见同目录 `NOTICE.txt` |
| `common/LGPL-3.0.txt`、`common/GPL-3.0.txt` | SPDX 许可清单 https://github.com/spdx/license-list-data （LGPL 3.0 以 GPL 3.0 为基础，两份都要带） |
| `common/sharp-libvips-THIRD-PARTY-NOTICES.md` | https://github.com/lovell/sharp-libvips/blob/v1.2.4/THIRD-PARTY-NOTICES.md |

# 拍摄参数

查看器右侧「拍摄参数」除了相机、镜头、焦距、光圈、快门、ISO，还显示曝光补偿、曝光模式、测光模式、白平衡、闪光灯、对焦距离、防抖、创意外观和快门计数。读不到的项不显示。

## 为什么

这些信息在 exiftool 里散落在标准 EXIF 和各厂商的 MakerNote 里，同一件事各家的标签名、取值写法都不一样（Sony 的 `FocusDistance2`、Canon 只给景深近 / 远界、Nikon 的 `PictureControlName`……）。入库时统一成与厂商无关的形状，界面只面对一套值。

## 入库时怎么取

扫描时和对焦点一样，存进照片的 exif JSON，不占单独的列。文字类保留 exiftool 的英文原文（界面再翻译，认不出的保留原文），数值类统一单位。

| 项 | 规则 |
|---|---|
| 曝光补偿 | 数值（EV）。iPhone 会给 −0.705 这类值，取两位小数；界面按 0.1 档显示（三分之一档 0.33 / 0.67 显示为 0.3 / 0.7）。 |
| 曝光模式 | 取 ExposureProgram（手动、光圈优先、快门优先、程序自动、智能自动、场景程序等）；没有时才用 ExposureMode 的 Manual / Auto。 |
| 测光模式 | Sony 优先取 MakerNote 里的测光模式，它比标准值多出点测光的大小与高光重点；其他机型用标准值。“Other” 不记。 |
| 白平衡 | exiftool 对 Sony 返回的就是 MakerNote 值（Auto / Daylight / Color Temperature/Color Filter 等）。 |
| 色温 | 只收 1500–20000K 的数值。Sony 自动白平衡时这个字段是文字 “Auto”，因此没有色温；Canon、Panasonic、iPhone 自动白平衡时也有数值，一并显示。 |
| 闪光灯 | 保留原文，界面据此判断“有没有闪”并带出相机设置：关闭 / 未闪光 / 已闪光，自动、强制时写成“自动 · 未闪光”“强制 · 已闪光”。“无闪光功能”不记。 |
| 对焦距离 | 单位米。依次尝试 Nikon 的 FocusDistance、Sony 的 FocusDistance2、Canon、通用 SubjectDistance。超过 100 米一律记为无穷远（Sony 远景时会给几十到几百米的估计值，没有意义）。 |
| 防抖 | 开 / 关。文字里出现 On 即开（含 “Sensor-shift; On”“On, Body-only”“Dual2 IS”），只有 Off 即关。依次看 ImageStabilization、VibrationReduction、ShakeReduction、SteadyShot。 |
| 创意外观 | 相机风格名：Sony CreativeStyle（新机型直接写 ST / VV2 / FL / IN / SH 这样的缩写）、Canon PictureStyle、Nikon PictureControlName、Fuji FilmMode、Panasonic PhotoStyle，取第一个有值的。 |
| 快门计数 | 不在 exif JSON 里，是照片的单独一列（连拍识别用的同一个值），这里只是显示。 |

### Canon 的对焦距离

Canon 只写景深的近界与远界，不写对焦距离本身。按光学关系，对焦距离 s 满足 2/s = 1/近 + 1/远（近、远界是以 s 为中心的景深两端），所以取近、远界的调和平均；远界是无穷远（655.35 或超过 600 米）时取近界的两倍。

## 界面怎么显示

- 曝光补偿：`+0.7 EV`、`0 EV`、`−1.3 EV`。
- 白平衡：`自动`；有色温时 `自动 · 5200K`；Fuji / Sony 手动色温显示 `色温 · 5000K`。
- 对焦距离：`1.25 m`、`13 m`、`∞`。
- 创意外观：原样显示相机写的风格名，不翻译，如 Sony 的 `ST`、`VV2`，或 `Standard`、`Classic Chrome`；只去掉 Fuji 的 `F2/` 编号前缀。风格关闭（Off）不显示。
- 快门计数：千分位分隔，如 `21,014`。

## 维护

新扫描的照片会自动带上这些字段。已入库的照片要补一次：

```
cd server
pnpm run backfill-shooting-info
```

脚本重新读取每张照片的文件，只把这几项合并进 exif JSON，不动其他字段；图库所在磁盘没连接时，该盘照片会被跳过。可重复运行。

## 已知限制

- Sony 经 Lightroom 等导出的 JPG 没有 MakerNote，但可能带编辑软件写入的色温，会显示成“自动 · 5650K”这类值，它是编辑时的色温而不是相机测得的。
- Nikon 在手动曝光下记录的曝光补偿可能仍是补偿拨盘上的值（例如 −5 EV），并不真正参与曝光。
- 防抖只反映机身 / 镜头的开关，不区分模式（标准、主动等）。

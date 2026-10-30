cd server
npm run update-aspect-ratio

## 重新生成所有缩略图（不重新扫描、不触发地理编码）

缩略图尺寸/质量调整后，用此脚本就地重生成并更新数据库中的 thumbnailUrl（带 ?v= 版本）与 thumbnailHash：

```
cd server
npm run regen-thumbs
```

## 补全“编辑痕迹”线索字段（software / creatorTool / xmpHistory 等）

为已扫描的照片重新读取并写入这些原始线索列，可重复运行（每次覆盖）；新扫描的照片会自动填充，旧数据库启动时会自动补列：

```
cd server
npm run backfill-edit-signals
```

## 重新判定“修过的作品”（isEdited / editReasons / originalPhotoId）

纯数据库计算（不读文件），根据已有的编辑线索列和“成片文件夹”设置重算；每次扫描结束与修改成片文件夹设置时也会自动执行：

```
cd server
npm run recompute-edit-detection
```

## 补全照片颜色（palette / accentColor）

从已有缩略图文件提取调色板和特征色（不解码原图），供按天的颜色汇总使用；可重复运行（每次覆盖），新扫描的照片会自动填充：

```
cd server
npm run backfill-colors
```

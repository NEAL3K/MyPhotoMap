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

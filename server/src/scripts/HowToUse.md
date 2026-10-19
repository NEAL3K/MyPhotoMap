cd server
npm run update-aspect-ratio

## 重新生成所有缩略图（不重新扫描、不触发地理编码）

缩略图尺寸/质量调整后，用此脚本就地重生成并更新数据库中的 thumbnailUrl（带 ?v= 版本）与 thumbnailHash：

```
cd server
npm run regen-thumbs
```

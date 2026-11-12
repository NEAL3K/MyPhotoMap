# 地点命名（Place Names）

照片的地名（作品集标题、PhotoViewer 信息栏的「地点」、地图悬浮卡的城市等）由本功能统一生成和管理。

- **服务端**：`server/src/services/geo.ts`、`server/src/services/places.ts`、`server/src/services/apiUsage.ts`、`server/src/utils/gcj02.ts`、`server/src/routes/places.ts`、`server/src/routes/photos.ts`、`server/src/services/scan.ts`、`server/src/scripts/backfill-places.ts`、`server/src/scripts/api-usage.ts`
- **前端**：`web/src/stores/photos.ts`、`web/src/components/gallery/PhotoViewer.vue`、`web/src/pages/Portfolio.vue`
- **分支**：`feat/photographer-ui`

---

## 1. 为什么要改

旧逻辑在扫描时对**每张照片**单独调用 Mapbox v5 逆地理编码，取"最精确的一层"作为地名：

| 地区 | 最精确的一层 | 结果 |
|---|---|---|
| 中国大陆 | 邮编（Mapbox 在国内没有门牌、街区、POI 数据） | 「510335」「423000」 |
| 日本 | 街区或门牌 | 「富戸」「大阪城3番」「清水1丁目」 |
| 澳大利亚、新加坡 | 街道 | 「Cahill Expressway」「Citylink」 |

问题：国内全是邮编；海外粒度忽粗忽细；连拍几十张就请求几十次。

## 2. 整体思路

1. **地点组**：相邻拍摄的照片归成一组，每组只请求一次，整组共用候选和结果。
2. **按地区选数据源**：
   - **中国大陆** → 高德（区域名 + AOI/POI）；
   - **其他地区（含港澳台）** → Mapbox v6（中文区域名）+ **Google Places API (New)**（景点，按人气排序）。
3. **保存全部候选和原始响应**，自动挑一个「所在地」作为默认名；以后调整规则或用新字段，不必重新请求。
4. **远处的知名景点按需获取**：在 PhotoViewer 里点了才请求，结果存在组上，全组共用。
5. **手动修改**：仅这张 / 整组 / 任选组内若干张。手动结果优先于自动结果，重新扫描或重新请求都不会覆盖。
6. **API 用量计数与限额**：按账号、按计费项目（SKU）、按周期计数，用完就停，不会产生费用。
7. **作品集只读**：只展示最终结果。

最终地名的取值顺序：

```
单张手动（photos.placeOverride）
  → 整组手动（place_groups.overrideName）
    → 自动结果（place_groups.autoName）
      → 城市名（place_groups.city）
```

结果写回 `photos.locationName`，`photos.city` / `photos.country` 取自组。原来读这三列的页面（作品集、Home2、地图悬浮卡、PhotoViewer）不用改读取逻辑。

## 3. 地点组

### 分组规则（`services/places.ts`）

- 只处理有 GPS 的照片，按拍摄时间排序。
- 照片并入某组需同时满足：
  - 与组的**锚点**（建组时第一张照片的坐标）距离 ≤ **200 米**；
  - 拍摄时间在组时间范围前后 **6 小时**内 **或**
  - 缺时间的照片只与同样缺时间的合并。**照片和组都有时间**：照片的拍摄时间落在组的时间范围前后 6 小时内，才能并入。**照片没有时间**：只有在这个组也没有时间（组里全是无时间照片）时才并入，否则不并入。**组没有时间**，照片有时间：同样不并入。
- 用锚点而非"上一张"判断距离，是为了避免沿街连拍时一路链下去，把整条街并成一组。
- 已入组照片离组中心超过 **400 米**（如 GPS 被修改。400 米是个宽松的阈值，只有真的跑远了才会触发。）会被移出重新分组。此时有两种去向：
  1. **并入一个已有的组。** 新坐标在某个现有组的锚点 200 米内（时间条件也满足）时，照片取离得最近的那个组，直接用这个组已有的地名，不会发新请求。**最坏情况是首次扫描 N 张照片全部待分组，G 接近 N，总量是 O(N²/2)。N 到 10 万时约 50 亿次距离计算，大概是几十秒到几分钟。你的相册规模（几百到几千张）离这个量级还很远。**
  2. **新建一个组。** 附近没有合适的组，就以这张照片的坐标为锚点建新组，等后台请求高德或 Google/Mapbox 拿地名。在请求完成前，这张照片没有自动地名。我说的"旧缓存不会搬过来"指的是这种情况：旧组的候选和原始响应属于旧位置，对新位置没用。
  - 单张手动地名（placeOverride）保留，不会因为换组而丢失。整组手动地名（overrideName）跟着组走：照片被移出后，就不再用旧组的整组名。新组的地名要等后台重新请求地理编码，旧缓存不会搬过来。如果你直接在数据库里改坐标，而不是通过扫描，同样会在下次扫描时被检查。
- 组中心是组内坐标的平均值，地理编码用这个中心点。空组会被删除（连同其原始响应）。

现状：603 张带 GPS 的照片分成 221 组（国内 132、海外 89）；作品集 138 张带 GPS 的照片落在 25 组里。

### 数据表

**`place_groups`**

| 列 | 说明 |
|---|---|
| `lat` / `lng` | 组中心（WGS-84） |
| `anchorLat` / `anchorLng` | 锚点 |
| `startTime` / `endTime` | 组内最早、最晚拍摄时间 |
| `countryCode` | ISO 国家码（`CN`、`JP`、`HK`……） |
| `provider` | `amap`（国内）或 `google`（海外） |
| `country` / `city` / `district` | 区域名（中文） |
| `candidates` | 全部候选（JSON），含远处候选 |
| `autoName` / `autoSource` | 自动结果及来源，如 `amap-aoi:140200`、`google:top`、`google:parent`、`area` |
| `overrideName` | 整组手动地名 |
| `geocodedAt` / `geocodeError` | 完成时间；错误或警告。`geocodedAt` 为空表示待请求或待重试 |
| `farFetchedAt` | 远处候选的获取时间；为空表示还没查过 |
| `rulesVersion` | 挑选规则版本（当前为 2） |

**`photos`** 新增：`placeGroupId`（所属组）、`placeOverride`（单张手动地名）。

**`place_raw`**：每组每个数据源的最新原始响应，主键为（组, 数据源, near/far）。`request` 列只存请求参数（不含 key），`response` 列原样存响应文本。高德逆地理编码、高德周边搜索、Mapbox、Google 近处和远处都会保存。

**`api_usage`**：API 用量计数，见第 7 节。它不在主库里，而是存放在独立的 `data/api-usage.sqlite3`，重置数据库不会清掉。

### 候选格式

```ts
{
  name: string
  source: 'amap-aoi' | 'amap-poi' | 'amap-far' | 'google' | 'google-far' | 'area'
  kind?: string      // 高德类型码，或 Google primaryType
  label?: string     // 中文类别，如「展览馆」「佛教寺庙」「城市公园」
  distance?: number  // 米
  area?: number      // 高德 AOI 面积，排序用
  placeId?: string   // Google 地点 ID（可永久保存）
  rank?: number      // Google 人气排名，0 为最高
  parentId?: string  // Google containingPlaces[0]：这个地点属于哪个更大的地点
}
```

## 4. 国内：高德

- **判断是否在国内**：用 `@rapideditor/country-coder` 按真实国界离线判断，`CN` 才走高德。网上常见的 `outOfChina()` 只是经纬度矩形，会把大阪、首尔、越南都算进国内。港澳台（`HK` / `MO` / `TW`）走海外流程。
- **坐标转换**：照片是 WGS-84，高德用 GCJ-02，请求前转换（`utils/gcj02.ts`），数据库里始终存原始坐标。
- **请求**：`/v3/geocode/regeo`，`extensions=all`，`radius=300`，一次拿到区县、街道、AOI、POI。
- **候选**：全部 AOI、前 15 个 POI、区县和城市名。

### 自动挑选

只看 50 米内的 AOI，先排除：住宿（`10` 开头）、交通设施和停车（`15` 开头）、单栋楼（名字以「X座 / X栋 / X号楼」结尾）、展会（名字带「第N届」）。剩下的按优先级：

1. 科教文化（`14`）：博物馆、展览馆、会展中心……
2. 风景名胜（`1102`）
3. 公园广场（`1101`）
4. 其他：购物、商务楼宇、住宅区……（如楚雄的「轻纺城」）
5. 泛风景名胜（`1100`）：如「琶洲岛」这类大片区域

同级取最近，再取面积最小。没有就取 100 米内最近的风景名胜 POI，再没有就用区县名。

| 地方 | 自动地名 | 原来 |
|---|---|---|
| 保利漫展 | 保利世贸博览馆 / 保利世界贸易中心（见第 12 节） | 510335 |
| 高椅岭 | 高椅岭旅游区 | 423000 |
| 韶关东站 | 韶关东站站前广场 | 512000 |
| 楚雄 | 轻纺城 | 675000 |

## 5. 海外：Mapbox + Google Places

### 区域名：Mapbox Geocoding v6

`reverse` 接口，`types=neighborhood,locality,place,region,country`，避免返回门牌和邮编。`city` 取 place（没有则取 region），`district` 取 locality 或 neighborhood。

### 景点：Google Places API (New) Nearby Search

- `POST places:searchNearby`，`languageCode=zh-CN`，`rankPreference=POPULARITY`，`maxResultCount=20`。
- **近处**：半径 300 米，每组 1 次，回填和扫描时自动请求。
- **远处**：半径 3000 米，**只在 PhotoViewer 里点「查找远处的知名景点」时请求**（第 6 节）。
- `includedTypes` 限定为景点和自然类，共 41 种，均已对照官方 Table A 核实：tourist_attraction、park、museum、buddhist_temple、shinto_shrine、historical_landmark、art_gallery、art_museum、history_museum、amusement_park、aquarium、zoo、wildlife_park、national_park、state_park、city_park、botanical_garden、garden、observation_deck、monument、cultural_landmark、historical_place、castle、fountain、sculpture、opera_house、church、hindu_temple、mosque、synagogue、beach、hiking_area、plaza、scenic_spot、nature_preserve、island、lake、mountain_peak、ferris_wheel、planetarium、visitor_center。不含餐厅、商店、酒店。
- **字段掩码逐个列出，全部是 Pro 档**：

  ```
  places.id, displayName, primaryType, primaryTypeDisplayName, googleMapsTypeLabel,
  types, containingPlaces, location, viewport, formattedAddress, shortFormattedAddress,
  plusCode, googleMapsUri, timeZone, utcOffsetMinutes, businessStatus, iconBackgroundColor
  ```

  - Nearby Search 最低就是 Pro 档（每月 5000 次免费，超出每千次 32 美元）。在 Pro 档内多要字段不加钱，但只要带上 `rating`、`userRatingCount` 等任何一个 Enterprise 字段，整个请求就按 Enterprise 计费（每月只有 1000 次免费）。**字段掩码绝不能写成 `*` 或 `places.*`。**
  - 不要的字段：`photos`（占响应体积 67%，照片资源名会过期，取图还要另外计费）、`addressDescriptor`（实验性）、`googleMapsLinks`、`addressComponents`（占 42%；请求中文也返回罗马字，信息和 `formattedAddress` 重复）。
  - 每次近处请求约 23 KB，海外 89 组合计约 2 MB。
  - 以后可能有用的字段：`timeZone` 可以给没有时区信息的照片补时区（注意 `utcOffsetMinutes` 是请求时的偏移，夏令时地区要按拍摄日期换算）；`googleMapsUri` 可以做「在 Google 地图中打开」；`location` / `viewport` 可以在地图上标出景点。

### 自动挑选（规则版本 2）

1. 取近处结果中**人气第一**的地点。
2. 如果它的 `containingPlaces`（所属地点）也在这次结果里，就改用所属地点，最多往上找 3 层。例：人气第一是三重塔，它属于清水寺，结果就是「清水寺」（`google:parent`）。
3. 没有任何结果时用城市名（`area`）。

`viewport` 不能用来判断"拍摄点在不在这个景点里"：它是地图显示范围，几乎每个结果的范围框都会包含拍摄点。

实际结果（作品集）：大阪城公园、清水寺、大石公园、浅草寺、立石公园、悉尼歌剧院、当代艺术博物馆、Kings Domain……

### 失败时

- **Mapbox 失败**：整组失败，`geocodedAt` 留空，下次重试。
- **Google 失败或额度用完**：先用 Mapbox 的城市名作为地名，`geocodedAt` 留空待重试，`geocodeError` 记 `google failed: …` 或 `quota exceeded: …`。
- 重试最多 3 次（每次都计入用量）；HTTP 400 / 403 不重试。

## 6. 远处的知名景点（按需）

- PhotoViewer 编辑区的「远处知名」一栏，点「查找远处的知名景点」才发请求：
  - **海外**：Google Nearby 3 公里，按人气排序；
  - **国内**：高德周边搜索 `/v3/place/around` 3 公里，按权重排序。高德会放宽类型过滤，混进公司、培训机构等，所以服务端只保留风景名胜（`11`）和博物馆 / 展览馆 / 会展中心 / 美术馆（`1401`～`1404`）。
- 结果追加到组的候选里，写 `farFetchedAt`。**同一组只请求一次**，组里任何一张照片打开编辑区都直接显示已存的结果。
- 去重：和近处候选同一地点（同 `placeId` 或同名）的去掉；远处结果里同名的（比如一串同名的小湖）只留最近的那个。**字符串匹配规则**：名字必须完全一致。"明石海峡大桥"和"明石海峡大桥 (Akashi Kaikyo Bridge)"这样的写法差异不会被合并。名字相同但确实是不同地点（比如不同城市都叫"人民公园"）会被当成一个，只留最近的。因为远处候选只供手动挑选，而且是 3 公里范围内，这个误合并很少见。。
- 远处候选**不参与自动挑选**，只供手动选择。用于"人在这里、拍的是远处"的情况，比如在舞子公园拍明石海峡大桥。
- 「重新获取候选」只刷新近处的部分，远处候选和 `farFetchedAt` 保留不动。

## 7. API 用量与限额（`services/apiUsage.ts`）

### 配置（设置里保存，或 `server/.env`）

密钥可以在设置面板的「接口与额度」里保存（界面保存的优先于 `.env`，规则和接口见 `settings.md` 第 6 节），也可以写在 `server/.env`：

```
GOOGLE_MAPS_KEYS=account-a:AIza…,另一个账号:AIza…
AMAP_KEY=…
MAPBOX_TOKEN=…
```

读取密钥一律经过 `services/apiKeys.ts`，不要直接读 `config.ts` 里的常量。下面说的「账号」「按配置顺序」，在界面保存的情况下按保存时间排序。

- `GOOGLE_MAPS_KEYS` 用逗号分隔，每项是「账号标签:key」，按第一个冒号拆分；没有冒号的项，账号记为 `default`。末尾多一个逗号没关系。
- **额度按账号算，不是按 key 算**。Google 的免费额度是给计费账号的，同一个账号下的多个 key 共用一份额度，所以它们要写同一个标签。只有不同计费账号的 key 才各有独立额度。
- 注意：Google 的条款不允许通过开多个账号来叠加免费额度。自用风险很小，但存在被封号的可能。

### 默认限额（可用环境变量覆盖）

| 服务 | 计费项 | 周期 | 默认限额 | 覆盖变量 |
|---|---|---|---|---|
| Google | `nearby_pro` | 每月（太平洋时间） | 4800 | `GOOGLE_NEARBY_PRO_LIMIT` |
| 高德 | `regeo` | 每天（北京时间） | 4500 | `AMAP_REGEO_DAILY_LIMIT` |
| 高德 | `place_around` | 每天（北京时间） | 4500 | `AMAP_AROUND_DAILY_LIMIT` |
| Mapbox | `geocode` | 每月（UTC） | 95000 | `MAPBOX_GEOCODE_LIMIT` |

限额比官方免费额度略低，留出余量：本地计数看不到你在控制台的测试或其他程序对同一个 key 的使用。

### 计数方式

- `reserveApiCall(服务, 计费项)` 在一个数据库事务里检查额度、计数加一，然后返回要用的 key。按配置顺序找第一个还有余量的账号。
- **每一次实际发出的请求都先计数**，包括失败的和重试的每一次。宁可多算不能少算。
- 额度用完时抛出 `QuotaExceededError`，请求不会发出。回填和后台自动补全遇到它都会立即停止本轮，不再尝试剩下的组。
- 用量表 `api_usage` 存放在独立的 `data/api-usage.sqlite3`（不在主库 `app.sqlite3`），重置数据库不会清掉计数；首次打开时若它为空，会一次性从旧主库复制已有用量。表里只存 key 的**指纹**（SHA-256 前 8 位 + key 末 4 位），不存 key 原文，日志里也不打印 key。
- 本地计数是"软"限制。要彻底避免扣费，还应该在 Google Cloud 控制台给 Places API (New) 设置每日配额上限。

### 查看用量

```bash
npm run api-usage
```

按账号汇总，再列出每个 key：周期、已用、限额、剩余。回填脚本结束时也会打印一次。

## 8. 扫描流程

- 扫描单张照片时**不再请求**地理编码，也不再改写 `country` / `city` / `locationName`。
- 扫描结束后：
  1. `assignPlaceGroups()`：给新照片分组（纯数据库操作）；
  2. `resolvePhotos()`：写回地名，并入已完成的组的新照片立即得到名字；
  3. `schedulePlaceGeocoding()`：在**后台**请求未完成的组，不阻塞扫描结果，每完成一组就写回。一整轮全部失败或额度用完时停止，不空转。

## 9. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/places/groups/:id` | 组详情：区域名、自动结果、整组修改、`farFetchedAt`、照片数、**组内照片列表**（id、缩略图、拍摄时间、当前地名、单张修改）、全部候选 |
| PUT | `/api/photos/:id/place` | 修改地名，见下 |
| POST | `/api/places/groups/:id/regeocode` | 立即重新请求这一组（只刷新近处），返回组详情；失败返回 502 |
| POST | `/api/places/groups/:id/far` | 获取远处候选；已获取过就直接返回。失败返回 502，额度用完返回 429 |

`PUT /api/photos/:id/place` 的 body：

```ts
{ scope: 'photo',  name }                 // 只改这张（写 placeOverride）
{ scope: 'group',  name }                 // 改整组（写 overrideName）；单独改过的照片不受影响
{ scope: 'photos', name, photoIds: [...] } // 改勾选的这些照片（各自写 placeOverride），必须都和 :id 同组
```

`name: null` 表示恢复自动。名字会去掉首尾空格，空字符串视为恢复自动，最长 100 个字符。返回受影响照片的 `{ id, locationName, placeOverride }` 和组详情。

## 10. 在 PhotoViewer 里修改地名

打开照片的信息侧栏，「地点」一行有三样东西：

- 来源标签：**自动** / **整组** / **单张**。「整组」要在打开过一次编辑区后才能识别，之前可能显示为「自动」；
- 地名；
- 铅笔按钮。没有 GPS 的照片不显示。

点铅笔，在这一行下面展开编辑区，从上到下依次是：

1. **输入框**：预填当前地名，自动聚焦，可以输入任何名字。
2. **候选列表**，分四段：
   - **所在地**：50 米内的；
   - **附近**：其他近处结果。Google 的按人气排序，和自动结果相同的那一项带一个小「自动」标记；
   - **远处知名**：还没查过时显示「查找远处的知名景点」按钮，请求中显示「查找中…」，失败显示红字并可以重试；查过但没有结果时显示「附近 3 公里内没有找到」；
   - **区域**：区县、城市。

   每项右侧显示中文类别和距离，点一下就填入输入框。
3. **修改范围**：
   - **仅这张**；
   - **整组（N 张）**；
   - **选择照片…**：展开组内照片的缩略图网格（56 像素的方块，自动换行，超过 220 像素高度可滚动）。每张右上角有勾选框，**默认只勾当前这张**；上方有「全选 / 全不选」，下方显示「已选 N 张」。鼠标悬停显示这张的当前地名，单独改过的照片左上角有一个橙色小圆点。

   默认范围：照片已经单独改过时是「仅这张」，否则是「整组」。
4. **按钮**：
   - **保存**；
   - **恢复自动**：清除所选范围的手动修改，选「选择照片…」时只作用于勾选的照片；
   - **取消**。

   「选择照片…」下一张都没勾选时，保存和恢复自动不可用。
5. **底部**：这一组的自动结果，以及「重新获取候选」。

**键盘**：编辑区里的按键不会传给查看器，输入时方向键、F、空格都不会切换照片。Enter 只在输入框里生效（保存），Esc 只收起编辑区。切换到其他照片时编辑区自动收起，还没返回的请求结果会被丢弃。

### 典型用法

- **整组都认错了**：打开任意一张，选「整组」，改名后保存。
- **组里某一张是别的地方**：打开那张，选「仅这张」，改名后保存。
- **组里有几张拍的是远处的景点**：打开其中一张，点「查找远处的知名景点」，选中那个景点（比如明石海峡大桥），范围选「选择照片…」，勾上那几张，保存。这次请求的结果存在组上，之后打开同组的其他照片也能直接选用。

## 11. 作品集

只展示，不提供修改入口：

- **标题**：`locationName`，没有则用城市名，再没有显示「无题」（没有 GPS 的照片）；
- **副标题**：城市 · 日期。城市名和标题相同时不重复显示。

## 12. 维护命令（在 `server/` 下运行）

```bash
npm run backfill-places
```

分组，请求未完成的组（包括只拿到城市名、等待重试的组），写回所有地名。

```bash
npm run backfill-places -- --overseas
```

只对海外的组强制重新请求，国内的组不动。从 OSM 版切换到 Google 时用过一次：89 组全部成功，Google 用了 89 次。

```bash
npm run backfill-places -- --force
```

所有组重新请求。手动修改不受影响。

```bash
npm run backfill-places -- --recompute
```

只用已保存的候选按当前规则重新挑选，不发请求。调整挑选规则后用这个。

```bash
npm run api-usage
```

查看本周期的 API 用量。

### 环境变量（`server/.env`）

密钥类变量（`MAPBOX_TOKEN`、`GOOGLE_MAPS_KEYS`、`AMAP_KEY`、`AMAP_SECRET`）也可以在设置面板里保存，界面保存的按服务商整体覆盖 `.env`，见 `settings.md` 第 6 节。限额类变量只能在 `.env` 里设置。

| 变量 | 必需 | 说明 |
|---|---|---|
| `MAPBOX_TOKEN` | 海外 | Mapbox 访问令牌 |
| `GOOGLE_MAPS_KEYS` | 海外景点 | `账号标签:key,…`。key 的「API 限制」里要允许 **Places API (New)**，否则报 `API_KEY_SERVICE_BLOCKED` |
| `AMAP_KEY` | 国内 | 高德「**Web服务**」类型的 key。「Web端（JS API）」类型会报 `USERKEY_PLAT_NOMATCH` |
| `AMAP_SECRET` | 否 | 只有在高德控制台开启了数字签名时才需要，否则报 `INVALID_USER_SIGNATURE` |
| `GOOGLE_NEARBY_PRO_LIMIT` 等 | 否 | 覆盖默认限额，见第 7 节 |

## 13. 已知限制与待定事项

- **保利漫展被分成了 6 组**：保利世贸片区宽度超过 200 米，按锚点距离分组时被切开了。中心点离博览馆 50 米以内的组叫「保利世贸博览馆」，其余叫「保利世界贸易中心」。目前只能对每一组分别做整组修改。可选的改进：加大分组距离，或者支持跨组的批量修改。
- **部分海外地点只有英文名**：Google 没有中文名的地点（如 Hyogo Prefectural Maiko Park、Mt. Omuro Summit、Kings Domain）会返回英文。可以手动改名。
- **拍摄位置不等于拍摄对象**：GPS 记录的是相机的位置。远处候选只覆盖 3 公里内，更远的（比如在湖对岸拍富士山）只能手动输入。
- **对焦距离、朝向暂未使用**：只有部分机型记录这些信息，Lightroom 导出时还会丢掉索尼的对焦距离。目前的做法是把远处景点作为候选，由你自己挑。
- **数据存储条款**：Google 只允许长期保存 `place_id`；Mapbox 免费的临时地理编码、高德的服务条款也有类似限制。个人自用问题不大，但需要知道。
- **同一个地方、不同的天会分成多个组**，整组修改需要对每一组分别做。

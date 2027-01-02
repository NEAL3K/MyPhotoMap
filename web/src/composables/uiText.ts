import { computed, ref, watch } from 'vue'
import { aiText } from '../locales/ai'
import { libText } from '../locales/lib'
import { trashText } from '../locales/trash'
import { settingsText } from '../locales/settings'
import { albumsText } from '../locales/albums'
import { filterText } from '../locales/filter'
import { compareText } from '../locales/compare'
import { sceneText } from '../locales/scenes'
import { peopleText } from '../locales/people'
import { ocrText } from '../locales/ocr'
import { yearbookText } from '../locales/yearbook'
import { gpxText } from '../locales/gpx'
import { findPhotosText } from '../locales/findPhotos'

type UiLanguage = 'zh' | 'en'
export type LanguageSetting = UiLanguage | 'system'
const languageKey = 'ui-language'
const choice = ref<LanguageSetting | null>(null)
const current = ref<UiLanguage>('zh')
export const isEnglish = computed(() => current.value === 'en')
export const languageSetting = computed(() => choice.value ?? current.value)

function isSetting(value: unknown): value is LanguageSetting {
  return value === 'system' || value === 'zh' || value === 'en'
}

function supportedLanguage(tag: string) {
  try {
    const language = new Intl.Locale(tag).language
    if (language === 'en' || language === 'zh') return language
  } catch { /* 跳过无效的语言标签 */ }
  return null
}

function systemLanguage() {
  for (const tag of window.navigator.languages ?? []) {
    const language = supportedLanguage(tag)
    if (language) return language
  }
  return supportedLanguage(window.navigator.language) ?? 'zh'
}

export function setLanguageSetting(value: LanguageSetting) {
  if (!isSetting(value)) return
  choice.value = value
  try { window.localStorage.setItem(languageKey, value) } catch { /* 本次打开仍生效 */ }
}

// 未选过时沿用页面原有语言。明确选择后同步根标签，供读屏和 :lang 样式使用。
// 足迹页的中 / En 仍单独控制地图标注。
export function observeLanguage(root: HTMLElement) {
  const view = typeof window === 'undefined' ? undefined : window
  let saved: string | null | undefined
  try { saved = view?.localStorage.getItem(languageKey) } catch { /* 无法读取时沿用页面语言 */ }
  choice.value = isSetting(saved) ? saved : null
  const sync = () => {
    if (!choice.value) {
      current.value = supportedLanguage(root.lang) ?? 'zh'
      return
    }
    current.value = choice.value === 'system' ? systemLanguage() : choice.value
    const tag = isEnglish.value ? 'en' : 'zh-CN'
    if (root.lang !== tag) root.lang = tag
  }
  const stop = watch(choice, sync, { immediate: true, flush: 'sync' })
  const observer = new MutationObserver(sync)
  observer.observe(root, { attributeFilter: ['lang'] })
  const onChange = () => { if (choice.value === 'system') sync() }
  view?.addEventListener('languagechange', onChange)
  return () => {
    stop()
    observer.disconnect()
    view?.removeEventListener('languagechange', onChange)
  }
}

// 只接收明确的界面文案。照片标题、地名、相册名等原样插入，不能按内容替换。
export const translations = {
  '恢复确认弹窗失败': 'Could not restore confirmation dialogs',
  '保存确认弹窗设置失败': 'Could not save confirmation settings',
  '作品胶片': 'Portfolio filmstrip',
  '向下滚动查看画廊': 'Scroll down to view the gallery',
  '加载照片中...': 'Loading photos...',
  ...aiText,
  ...libText,
  ...trashText,
  ...ocrText,
  ...yearbookText,
  ...findPhotosText,
  ...settingsText,
  ...albumsText,
  ...filterText,
  ...compareText,
  ...sceneText,
  ...peopleText,
  ...gpxText,
  '主导航': 'Main navigation',
  '画廊': 'Gallery',
  '相册': 'Albums',
  '足迹': 'Map',
  '垃圾桶': 'Trash',
  '设置与图库': 'Settings and libraries',
  '设置': 'Settings',
  '图库': 'Libraries',
  '地点': 'Places',
  '后台任务': 'Background tasks',
  '任务失败': 'Task failed',
  '全部关闭': 'Dismiss all',
  '前面的宇宙还没开放': 'The map is not available yet',
  '需要 Mapbox 密钥才能探索。': 'A Mapbox access token is required.',
  '去填写密钥': 'Enter token',
  '还没有密钥？免费申请一个': 'Get a free Mapbox token',
  '没有 Mapbox 密钥，地图不显示': 'A Mapbox token is required to show the map',
  '去设置': 'Open settings',
  '照片': 'Photos',
  '照片群组，{0}': 'Photo group, {0}',
  '查看第 {0} 张照片': 'View photo {0}',
  '照片群组': 'Photo group',
  '照片加载失败，请重试': 'Could not load photos. Try again.',
  '照片位置加载失败': 'Could not load photo locations',
  '图层': 'Map layers',
  '底图': 'Base map',
  '叠加层': 'Overlays',
  '3D 地形': '3D terrain',
  '标准': 'Standard',
  '卫星': 'Satellite',
  '夜景': 'Night',
  '调试': 'Debug',
  '地图调试': 'Map debugging',
  '调试栏目': 'Debug panels',
  '收起调试面板': 'Close debug panel',
  '入场': 'Intro',
  '地形': 'Terrain',
  '开': 'On',
  '关': 'Off',
  '高程倍率': 'Height scale',
  '山体起伏的放大倍数，开启 3D 地形后拖动实时生效': 'Adjust terrain height while 3D terrain is on',
  '高程倍率：山体起伏的放大倍数': 'Terrain height scale',
  '3D 地形已关闭，开启后倍率才会生效': 'Turn on 3D terrain to apply the height scale',
  '重播入场': 'Replay intro',
  '恢复默认参数': 'Reset to defaults',
  '恢复默认': 'Reset',
  '复制参数': 'Copy settings',
  '低动效模式：已直接定位，不播放动画': 'Skipped animation for reduced motion',
  '已重播入场': 'Intro replayed',
  '已恢复默认倍率': 'Height scale reset',
  '已恢复默认': 'Defaults restored',
  '已复制参数': 'Settings copied',
  '复制失败，请手动选取': 'Copy failed. Select the text manually.',
  '照片范围': 'Photo scope',
  '关闭': 'Close',
  '关闭面板': 'Close panel',
  '地名或城市': 'Place or city',
  '搜索照片组': 'Search photo groups',
  '仅看手动修改过的照片': 'Manual edits only',
  '照片组': 'Photo groups',
  '选择照片组': 'Select a photo group',
  '仅看有推荐的照片': 'Suggestions only',
  '没有地点的照片': 'Photos without a location',
  '常用地点': 'Favorites',
  '移除': 'Remove',
  '添加常用地点': 'Add favorite',
  '新地点': 'New place',
  '有未保存的修改': 'Unsaved changes',
  '放弃后，这些修改将丢失。': 'Discarding will lose your changes.',
  '继续编辑': 'Keep editing',
  '放弃修改': 'Discard changes',
  '全部': 'All',
  '未标地点': 'No location',
  '未标地点列表已更新': 'The list of photos without a location has been updated.',
  '未命名': 'Unnamed',
  '读取中…': 'Loading…',
  '没有符合条件的照片': 'No matching photos',
  '没有带地点的照片': 'No photos with a location',
  '没有未标地点的照片': 'No photos without a location',
  '已恢复': 'Restored',
  '已保存': 'Saved',
  '撤销': 'Undo',
  '大图和对照以外，仅在提示中有「撤销」时可用': 'Outside the viewer and comparison, available only when a message offers Undo',
  '已撤销': 'Undone',
  '已清除': 'Cleared',
  '已设为常用地点': 'Added to favorites',
  '查此处附近地点': 'Search nearby',
  '查找中…': 'Searching…',
  '不上地图': 'Name only',
  '重新获取候选': 'Refresh places',
  '恢复自动': 'Restore automatic name',
  '先选择地点': 'Select a place first',
  '先勾选照片': 'Select photos first',
  '地名没有变化': 'Place name unchanged',
  '附近 3 公里内没有找到知名景点': 'No landmarks found within 3 km',
  '收起远处景点': 'Collapse distant landmarks',
  '收起': 'Show less',
  '更多': 'Show more',
  '远处景点': 'Distant landmarks',
  '获取中…': 'Loading…',
  '查找失败': 'Search failed',
  '附近没有找到地点': 'No places found nearby',
  '查询失败': 'Search failed',
  '名字': 'Name',
  '原地名': 'Original names',
  '加回': 'Include',
  '移出': 'Exclude',
  '范围半径': 'Radius',
  '先填写名字': 'Enter a name first',
  '没有修改': 'No changes',
  '读取照片失败': 'Could not load photos',
  '显示照片': 'Show photos',
  '地图占满中间': 'Map only',
  '照片区高度': 'Photo area height',
  '取消全选': 'Deselect all',
  '全选': 'Select all',
  '看大图': 'View photo',
  '手动命名': 'Custom names',
  '关闭大图': 'Close photo',
  '选择当前照片': 'Select current photo',
  '取消选择': 'Deselect',
  '选择此照片': 'Select photo',
  '中心': 'Center',
  '搜索服务': 'Search provider',
  '地名或坐标': 'Place or coordinates',
  '搜索或输入地名': 'Search or enter a place',
  '搜索地名': 'Search places',
  '中心坐标或地名': 'Center coordinates or place',
  '搜索': 'Search',
  '地名': 'Place names',
  '自动': 'Auto',
  '打开常用地点': 'Open favorite',
  '设为常用地点': 'Add to favorites',
  '搜索中…': 'Searching…',
  '没有找到': 'No results',
  '高德': 'Amap',
  '放回原来的中心': 'Restore original center',
  '取消移动图钉': 'Undo pin move',
  '图钉，可以拖动': 'Draggable pin',
  '图钉': 'Pin',
  '同时段拍摄': 'Taken around this time',
  '地图点选': 'Selected on map',
  '推荐': 'Suggestions',
  '附近地点': 'Nearby places',
  '相册地点': 'Album places',
  '搜索结果': 'Search results',
  '当前地点': 'Current place',
  '保存方式': 'Save options',
  '保存': 'Save',
  '仅更新地名': 'Update name only',
  '更新地名，地图采用新坐标': 'Update name and coordinates',
  '仅在软件内生效，不会改动原图文件': 'Only affects this app. Original files stay unchanged.',
  '未知日期': 'Unknown date',
  '保存失败': 'Save failed',
  '读取失败': 'Could not load data',
  '撤销失败': 'Undo failed',
  '确认失败': 'Confirmation failed',
  '移除失败': 'Remove failed',
  '设置失败': 'Could not add favorite',
  '获取失败': 'Could not refresh places',
  '搜索失败': 'Search failed',
  '上一张': 'Previous photo',
  '下一张': 'Next photo',
  '图片加载中…': 'Loading photo…',
  '原图无法显示，当前为缩略图': 'Original unavailable. Showing thumbnail.',
  '还原': 'Reset zoom',
  '显示的文件': 'Displayed file',
  '实况': 'Live',
  '实况照片': 'Live Photo',
  '播放实况': 'Play Live Photo',
  '停止播放': 'Stop',
  '打开声音': 'Turn sound on',
  '关闭声音': 'Turn sound off',
  '播放失败：{0}': 'Playback failed: {0}',
  '无法读取视频': 'Could not read the video',
  '视频无法解码': 'The video could not be decoded',
  '当前浏览器不支持 HEVC 视频': 'This browser does not support HEVC video',
  '翻看范围': 'Viewing range',
  '筛选结果': 'Filtered results',
  '整个画廊': 'Entire gallery',
  '当前照片不符合条件，已回到切换前的照片': 'This photo is outside the filter. Returned to the photo you started from.',
  '已回到上次查看的筛选结果': 'Returned to the last result you viewed.',
  '已回到相邻的筛选结果': 'Returned to the nearest matching photo.',
  '放大到对焦点': 'Zoom to focus point',
  '没有自带预览图': 'No embedded preview',
  '相机自带预览图': 'Embedded preview',
  '预览较小': 'Small preview',
  'RAW 读取失败': 'Could not read RAW file',
  '长图': 'Tall',
  '连拍': 'Burst',
  '曝光包围': 'Exposure bracket',
  '对焦包围': 'Focus bracket',
  '还没有图库': 'No libraries',
  '这面墙在等第一张照片': 'Your gallery is empty',
  '添加一个放照片的文件夹，就能开始。': 'Add a folder of photos to get started.',
  '添加图库': 'Add library',
  '筛选': 'Filter',
  '选片夹': 'Picks folder',
  '加入选片夹': 'Add to picks folder',
  '已加入选片夹': 'Added to picks folder',
  '{0} 张已加入选片夹': '{0} {0:photo|photos} added to picks folder',
  '已选中路径，请手动复制': 'Path selected. Copy it manually.',
  '{0}存于多处': '{0} in multiple folders',
  '目录': 'Folders',
  '存放目录': 'Folders',
  '查看存放位置': 'Show location',
  '选片夹设置': 'Picks folder settings',
  '存放位置': 'Save to',
  '选片夹须和原图在同一个磁盘。': 'The picks folder must be on the same drive as the originals.',
  '仅有一种格式时，加入现有格式。': 'If only one format is available, that file is added.',
  '示例': 'Example',
  '暂时无法核实已加入的照片': 'Could not verify the photos added to this folder',
  '选片夹是空的': 'The picks folder is empty',
  '在画廊选择照片或打开大图，加入选片夹。': 'Select photos in the gallery or open a photo to add it here.',
  '核实选片失败': 'Could not verify picks',
  '格式偏好': 'Preferred format',
  '优先 RAW': 'Prefer RAW',
  '优先 JPEG': 'Prefer JPEG',
  '两种都要': 'Both',
  '加入': 'Add',
  '加入中…': 'Adding…',
  '加入失败': 'Could not add',
  '加入失败：{0}': 'Could not add: {0}',
  '已加入 {0} 张，{1} 张失败': '{0} added, {1} failed',
  '放入 {0}，按原文件夹的层级分开存放。': 'Adds to {0}, keeping the original folder structure.',
  '放入每张原图所在文件夹下的 MyPhotoMap_picked。': 'Adds to a folder named MyPhotoMap_picked next to each original.',
  '用硬链接加入，不多占空间。原图和选片夹里是同一份内容，直接改写任一处，另一处也会改变。': 'Uses hard links, so no extra space is needed. The original and the file in the picks folder share the same content. Overwriting either one changes both.',
  '原图旁': 'Next to original',
  '指定文件夹': 'Chosen folder',
  '原图旁：放入每张原图所在文件夹下的 MyPhotoMap_picked': 'Next to original: a folder named MyPhotoMap_picked beside each original',
  '指定文件夹：须和原图在同一个磁盘，按原文件夹的层级分开存放': 'Chosen folder: must be on the same drive as the originals. The original folder structure is kept',
  '只影响以后加入的照片，已加入的留在原处': 'Applies to photos added from now on. Photos already added stay where they are',
  '选片': 'picks',
  '硬链接': 'hard link',
  '更改': 'Change',
  '选择选片夹': 'Choose picks folder',
  '选片夹：': 'Picks folder: ',
  '进入要用作选片夹的文件夹': 'Open the folder to use',
  '选择': 'Select',
  '退出选择': 'Exit selection',
  '时间正序': 'Oldest first',
  '照片大小': 'Photo size',
  '小': 'S',
  '中': 'M',
  '大': 'L',
  '时间轴': 'Timeline',
  '跳到某一天': 'Jump to a day',
  '跳到某一天，现在是{0}': 'Jump to a day, now at {0}',
  '年份': 'Year',
  '全部 {0} 张': '{0} {0:photo|photos}',
  '{0} 年拍摄热力图': 'Photo heatmap for {0}',
  '展开 / 收起拍摄热力图': 'Show / hide photo heatmap',
  '放大鼠标所在的照片 / 收回': 'Enlarge / dismiss the photo under the pointer',
  '相册内页、人物的照片和选片夹也可用': 'Also available in albums, a person’s photos and the picks folder',
  '放大后翻看照片': 'Browse enlarged photos',
  '按{0}放大': 'Press {0} to enlarge',
  '时间倒序': 'Newest first',
  '加载中…': 'Loading…',
  '刷新': 'Refresh',
  '返回画廊': 'Back to gallery',
  '垃圾桶是空的': 'Trash is empty',
  '照片查看': 'Photo viewer',
  '取消成片': 'Unmark as edited',
  '标为成片': 'Mark as edited',
  '照片信息': 'Photo info',
  '快捷键': 'Shortcuts',
  '恢复': 'Restore',
  '放进垃圾桶': 'Move to trash',
  '把这张照片放进垃圾桶？': 'Move this photo to trash?',
  '基本信息': 'Details',
  '手动填': 'Manual',
  '确认推荐的地点': 'Confirm suggested location',
  '复制路径': 'Copy path',
  '复制哪个文件的路径': 'Choose a file path to copy',
  '已复制': 'Copied',
  '文件': 'Files',
  '拍摄参数': 'Camera settings',
  '拍摄位置': 'Location',
  '后期': 'Editing',
  '软件': 'Software',
  '导出时间': 'Exported',
  '路径': 'Path',
  '文件名': 'File name',
  '文件大小': 'File size',
  '分辨率': 'Dimensions',
  '像素': 'Resolution',
  '拍摄时间': 'Taken',
  '时区': 'Time zone',
  '（推断）': ' (estimated)',
  '色彩空间': 'Color space',
  '国家': 'Country',
  '城市': 'City',
  '手动坐标': 'Manual coordinates',
  '坐标': 'Coordinates',
  '自带预览图': 'Embedded preview',
  '复制路径失败': 'Could not copy path',
  '修改地点': 'Edit location',
  '已确认': 'Confirmed',
  '相机': 'Camera',
  '镜头': 'Lens',
  '焦距': 'Focal length',
  '光圈': 'Aperture',
  '快门': 'Shutter speed',
  '曝光补偿': 'Exposure bias',
  '曝光模式': 'Exposure mode',
  '测光模式': 'Metering',
  '白平衡': 'White balance',
  '闪光灯': 'Flash',
  '对焦距离': 'Focus distance',
  '防抖': 'Stabilization',
  '创意外观': 'Creative style',
  '快门计数': 'Shutter count',
  '成片文件夹': 'Edited folder',
  'Camera Raw 设置': 'Camera Raw settings',
  '编辑历史': 'Edit history',
  '找到原片': 'Original found',
  '修改时间晚于拍摄': 'Modified after capture',
  '文件名后缀': 'File name suffix',
  '尺寸与机型原生不同': 'Non-native dimensions',
  '修图软件': 'Editing software',
  '查看成片': 'View edit',
  '查看原片': 'View original',
  'DxO 中间文件': 'DxO intermediate file',
  '点击两侧箭头': 'Click side arrows',
  '上一张 / 下一张': 'Previous / next photo',
  '放大到对焦点 / 还原': 'Zoom to focus point / reset',
  '仅限有对焦点的照片': 'Requires a focus point',
  '标为 / 取消成片': 'Toggle edited status',
  '显示 / 隐藏照片信息': 'Show / hide photo info',
  '仅限有推荐地点的照片': 'Requires a suggestion',
  '切换 JPG / RAW': 'Switch JPG / RAW',
  '切换筛选结果 / 整个画廊': 'Switch between filtered results and the entire gallery',
  '仅限从画廊筛选结果打开时': 'Only when opened from filtered gallery results',
  '仅限两个文件都有的照片': 'Requires both files',
  '播放 / 停止实况': 'Play / stop Live Photo',
  '仅限实况照片': 'Requires a Live Photo',
  '按住图片': 'Press and hold',
  '播放实况，松开停止': 'Play Live Photo. Release to stop.',
  '关闭 / 返回': 'Close / back',
  '依次关闭菜单、快捷键面板、图中文字或人物，还原缩放，最后关闭大图': 'Close menus, shortcuts, then the text or people panel. Reset zoom, then close the viewer.',
  '照片标题': 'Photo title',
  '换成 RAW': 'Switch to RAW',
  '换回 JPG': 'Switch back to JPG',
  '已在垃圾桶里，再点图标恢复': 'In Trash. Click the icon again to restore.',
  '固定 / 收起顶栏和底栏': 'Pin / hide top and bottom bars',
  '固定顶栏和底栏': 'Pin top and bottom bars',
  '点击空白处': 'Click empty space',
  '滚轮': 'Scroll',
  '以指针为中心放大 / 缩小': 'Zoom at pointer',
  '拖动': 'Drag',
  '放大后平移查看': 'Pan while zoomed in',
  '双击图片': 'Double-click',
  '放大到 100%（原图像素）/ 还原': 'Zoom to 100% / reset',
  '胶片条上滚轮': 'Scroll on filmstrip',
  '横向滚动胶片，点缩略图切换': 'Scroll horizontally. Click a thumbnail to view it.',
  '以后不再显示': 'Do not show again',
  '确定': 'OK',
  '取消': 'Cancel',
  '处理中…': 'Working…',
  '折叠': 'Collapse',
  '展开': 'Expand',
  '月': 'Month',
  '未知': 'Unknown',
  '筛选失败': 'Filter failed',
  '正在筛选': 'Filtering…',
  '读取照片失败，请刷新画廊': 'Could not load photos. Refresh the gallery.',
  '重试': 'Retry',
  '未能更新照片，暂时只能浏览': 'Could not refresh photos. Browsing only.',
  '未能更新筛选结果，暂时只能浏览': 'Could not refresh results. Browsing only.',
  '更新筛选结果失败，请重试': 'Could not update filtered results. Try again.',
  '读取可选条件失败': 'Could not load filter options',
}

// 只在固定文案里解析占位符，替换后的用户文字不再参与匹配。
// {0} 为原值，{0:month} 为月份，{0:day|days} 只按数量选择单复数。
export function ui(key: keyof typeof translations, ...values: (string | number)[]) {
  const text = isEnglish.value ? translations[key] : key
  if (!values.length) return text
  return text.replace(/\{(\d+)(?::([^|}]+)(?:\|([^}]*))?)?\}/g, (_, index, format, plural) => {
    const value = values[Number(index)]
    if (format === 'month') return monthName(String(value))
    if (plural !== undefined) return Number(value) === 1 ? format : plural
    return String(value)
  })
}

export function photoCountText(n: number, zhUnit = '张') {
  return isEnglish.value ? `${n.toLocaleString('en-US')} ${n === 1 ? 'photo' : 'photos'}` : `${n.toLocaleString()} ${zhUnit}`
}

// 只用于应用内定义的固定标签（如快捷键清单），未收录的标签保留原文。
export function englishLabel(label: string) {
  return Object.prototype.hasOwnProperty.call(translations, label) ? translations[label as keyof typeof translations] : label
}

export function uiLabel(label: string) {
  return isEnglish.value ? englishLabel(label) : label
}

export function filterLabel(n: number) {
  if (!n) return ui('筛选')
  return isEnglish.value ? `Filter, ${n} active` : `筛选，已设 ${n} 项条件`
}

/** 中文和地名的「恢复自动」同字，英文要说明恢复的是封面 */
export function coverResetLabel() {
  return isEnglish.value ? ui('恢复自动封面') : ui('恢复自动')
}

// 同一句中文，人物选择是待执行的动作，相册记录是已经完成的移动。
export function albumMoveTitle(target: string) {
  return isEnglish.value ? ui('已移到「{0}」', target) : ui('移到「{0}」', target)
}

export function trashLabel(n: number) {
  if (!n) return ui('垃圾桶')
  return isEnglish.value ? `Trash, ${photoCountText(n)}` : `垃圾桶，${n} 张`
}

const shortMonths = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })

export function monthName(month: string) {
  return shortMonths.format(Date.UTC(2000, Number(month) - 1))
}

export function dayNumber(day: string) {
  return isEnglish.value ? day === '0' ? ui('未知') : day : `${day}日`
}

export function photoUnit(n: number | null | undefined) {
  return isEnglish.value ? n === 1 ? 'photo' : 'photos' : '张'
}

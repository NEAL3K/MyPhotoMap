// 设置分类注册表：侧栏分类 + 可搜索的设置项
export type CategoryId = 'general' | 'appearance' | 'shortcuts' | 'library' | 'ai' | 'api'

export interface SettingsItem {
  title: string
  keywords: string[]
}

export interface SettingsCategory {
  id: CategoryId
  label: string
  /** 侧栏分组小标题；相邻且同名的分类归在同一组下 */
  group: string
  items: SettingsItem[]
}

export const categories: SettingsCategory[] = [
  {
    id: 'general',
    label: '通用',
    group: '偏好',
    items: [
      { title: '界面语言', keywords: ['跟随系统', '中文', '英文', 'language'] },
      { title: '退出看图', keywords: ['查看器', '看图', '退出', '定位当前', '保持原位', '画廊', '相册', '位置'] },
      { title: '显示对焦点记号', keywords: ['看图', '放大', '对焦框', 'focus'] },
      { title: '删除照片', keywords: ['垃圾桶', '回收站', '删 JPG', '删 RAW', '同名'] },
      { title: '确认弹窗', keywords: ['全部恢复', '以后不再显示', '提示', '弹窗'] },
    ],
  },
  {
    id: 'appearance',
    label: '外观',
    group: '偏好',
    items: [
      { title: '日夜模式', keywords: ['外观', '跟随系统', '日间', '夜间', '深色', '浅色', '主题', 'dark', 'light'] },
      { title: '动效', keywords: ['动画', '性能', '过渡', 'motion'] },
      { title: '夜空', keywords: ['星云', '银河', '背景', '垃圾桶'] },
    ],
  },
  {
    id: 'shortcuts',
    label: '快捷键',
    group: '偏好',
    items: [
      { title: '快捷键', keywords: ['按键', '键盘', '改键', '热键', '空格', '放大鼠标所在的照片 / 收回', 'shortcut', 'hotkey'] },
      { title: '照片查看器', keywords: ['上一张', '下一张', '对焦点', '成片', '照片信息', '放大', '看图', '垃圾桶', '删除', '选片夹'] },
      { title: '自动建议', keywords: ['忽略', '恢复', '相册', '建议'] },
      { title: '足迹入场调参', keywords: ['入场', '重播', '恢复默认', '复制参数', '地图', '调试'] },
    ],
  },
  {
    id: 'library',
    label: '图库',
    group: '数据与服务',
    items: [
      { title: '图库', keywords: ['重置', '清空', '数据库'] },
      { title: '成片文件夹', keywords: ['成片', '识别', '文件夹', '修图', '作品'] },
      { title: '选片夹', keywords: ['选片', '硬链接', 'picked', '文件夹', '格式偏好', 'RAW', 'JPEG'] },
      { title: '预览缓存上限', keywords: ['缓存', '预览', '上限', '按需', '常驻', '空间'] },
      { title: '画面相似 · 向量缓存上限', keywords: ['画面相似', '向量', '缓存', '内存', '相似', 'AI'] },
      { title: '扫描线程', keywords: ['扫描', '线程', '并发', '速度', 'CPU'] },
      { title: 'HEIC 同时解码', keywords: ['HEIC', '解码', '内存', '扫描', '速度'] },
      { title: '常驻地', keywords: ['常驻', '城市', '外地', '旅行', '相册', '家'] },
    ],
  },
  {
    id: 'ai',
    label: '智能识别',
    group: '数据与服务',
    items: [
      { title: '识别服务', keywords: ['MyPhotoMap AI', '重新检测', 'AI'] },
      { title: '模型', keywords: ['人物识别', '人脸', 'buffalo_l', 'face', '搜图', 'EmbeddingGemma', 'SigLIP2', 'Chinese-CLIP', '文本识别', 'OCR', '下载', '高性能', '轻量'] },
      { title: '批量识别', keywords: ['节省显存', '加速识别', '显存', '显卡', 'GPU', 'VRAM'] },
      { title: '同时处理', keywords: ['识别', '张数', '内存', '速度', '并发', 'parallel', 'batch size'] },
      { title: '兼容连接', keywords: ['MT Photos AI', 'Immich', '密钥', '地址', '测试连接'] },
    ],
  },
  {
    id: 'api',
    label: '接口与额度',
    group: '数据与服务',
    items: [
      { title: '接口与额度', keywords: ['API', 'api', '密钥', 'key', '额度', '用量', '配额', '地名', 'google', '高德', 'mapbox', 'token', '签名', 'secret'] },
    ],
  },
]

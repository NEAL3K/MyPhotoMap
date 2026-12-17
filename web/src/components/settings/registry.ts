// 设置分类注册表：侧栏分类 + 可搜索的设置项
export type CategoryId = 'appearance' | 'library' | 'api'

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
    id: 'appearance',
    label: '外观',
    group: '偏好',
    items: [
      { title: '日夜模式', keywords: ['外观', '日间', '夜间', '深色', '浅色', '主题', 'dark', 'light'] },
      { title: '动效', keywords: ['动画', '性能', '过渡', 'motion'] },
      { title: '夜空', keywords: ['星云', '银河', '背景', '画廊'] },
      { title: '导航', keywords: ['标尺', '胶片', '经典', '菜单'] },
      { title: '画廊退出看图', keywords: ['查看器', '看图', '退出', '定位', '画廊', '位置'] },
      { title: '相册退出看图', keywords: ['查看器', '看图', '退出', '定位', '相册', '位置'] },
    ],
  },
  {
    id: 'library',
    label: '图库',
    group: '数据与服务',
    items: [
      { title: '图库', keywords: ['重置', '清空', '数据库'] },
      { title: '成片文件夹', keywords: ['成片', '识别', '文件夹', '修图', '作品'] },
      { title: '常驻地', keywords: ['常驻', '城市', '外地', '旅行', '相册', '家'] },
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

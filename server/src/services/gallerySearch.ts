import { galleryText } from './ocr/gallery'
import { validateFilter } from './photoFilter'
import { queryPhotoIds } from './photoQuery'

/**
 * 画廊的综合搜索：文件名和文件夹、照片里识别出来的字各找一遍，只返回编号。
 * 都只读数据库里已有的内容，不连接识别服务，也不看 AI 分析有没有开启。
 * 两段分别就是单独选「文件名和文件夹」「文本识别内容」的结果，规则不另写；画廊的筛选条件由界面套用
 */
export function searchPhotos(query: string): { names: string[]; texts: string[] } {
  return {
    names: queryPhotoIds(validateFilter({ pathNames: [query] })).ids,
    texts: galleryText({ query }, true).items.map((item) => item.photoId),
  }
}

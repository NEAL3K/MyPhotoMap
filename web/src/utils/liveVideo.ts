import { displayError } from '../locales/errors'
import { ui } from '../composables/uiText'

/** 实况照片的视频。只按照片编号取，文件由服务端按配对结果找 */
export const liveVideoUrl = (id: string) => `/api/photos/${encodeURIComponent(id)}/live`

const HEVC = 'video/mp4; codecs="hvc1.1.6.L120.90"'

/** 播放失败后查原因：文件取不到时用服务端的说法，取得到就是解码的问题 */
export async function liveVideoError(id: string): Promise<string> {
  try {
    const res = await fetch(liveVideoUrl(id), { headers: { Range: 'bytes=0-0' } })
    if (!res.ok) return displayError(((await res.json()) as { error: string }).error)
    await res.body?.cancel()
  } catch {
    return ui('无法读取视频')
  }
  return document.createElement('video').canPlayType(HEVC) ? ui('视频无法解码') : ui('当前浏览器不支持 HEVC 视频')
}

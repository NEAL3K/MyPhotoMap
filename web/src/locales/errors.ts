import { isEnglish, ui } from '../composables/uiText'

// 与接口错误原文精确对应，只在呈现错误时调用。未知响应原样显示，不改服务端判断。
const messages = new Map([
  ['无法确认是普通文件', 'Could not verify this is a regular file'],
  ['不能删除文件夹', 'Folders cannot be deleted'],
  ['不能删除符号链接', 'Symbolic links cannot be deleted'],
  ['图库在目录联接下，请重新指定到真实位置', 'The library uses a directory junction. Select the actual folder.'],
  ['文件只在云端，请先下载到本机', 'Cloud-only file. Download it to this device first.'],
  ['文件配对有变化，请先恢复照片，再放进垃圾桶', 'File pairing changed. Restore the photo, then move it to trash again.'],
  ['无法确认文件是否已放入 Windows 回收站', 'Could not confirm whether the file reached the Windows Recycle Bin'],
  ['Windows 回收站空间不足', 'Not enough space in the Windows Recycle Bin'],
  ['文件路径太长', 'File path too long'],
  ['文件名或文件夹名以点或空格结尾', 'File or folder name ends with a dot or space'],
  ['找不到要保留的文件', 'The file to keep was not found'],
  ['要保留的文件有变化', 'The file to keep has changed'],
  ['无法读取要保留的文件', 'Could not read the file to keep'],
  ['文件有变化，请恢复照片并重新扫描', 'File changed. Restore the photo and scan again.'],
  ['所在位置不支持 Windows 回收站', 'This location does not support the Windows Recycle Bin'],
  ['找不到文件', 'File not found'],
  ['文件正在被其他软件使用', 'File in use by another app'],
  ['没有删除权限', 'No permission to delete'],
  ['放入 Windows 回收站失败', 'Could not move file to the Windows Recycle Bin'],
  ['照片不存在', 'Photo not found'],
  ['正在删除这张照片，请等删除结束后再恢复', 'Deletion in progress. Wait until it finishes before restoring.'],
  ['垃圾桶里的照片有变化，请重新确认', 'Trash contents changed. Confirm again.'],
  ['文件类型无效', 'Invalid file type'],
  ['没有可删除的文件', 'No files to delete'],
  ['正在删除', 'Deletion in progress'],
  ['相册不存在', 'Album not found'],
  ['相册名称不能为空', 'Enter an album name'],
  ['已有同名预设', 'A preset with this name already exists'],
  ['预设不存在', 'Preset not found'],
  ['未找到相册', 'Album not found'],
  ['未知错误', 'Unknown error'],
])

export function displayError(text: string): string {
  if (!isEnglish.value || !text) return text
  const known = messages.get(text)
  if (known) return known
  const warning = /^(?:删除已停止，已放入回收站 (\d+) 个文件。)?无法确认「(.+)」是否已放入 Windows 回收站。请先查看回收站，再重新扫描图库。(后续文件未删除。)?$/u.exec(text)
  if (warning) {
    const prefix = warning[1] ? ui('删除已停止，已放入回收站 {0} 个文件。', warning[1]) : ''
    const detail = ui('无法确认「{0}」是否已放入 Windows 回收站。请先查看回收站，再重新扫描图库。', warning[2])
    return prefix + detail + (warning[3] ? ' Remaining files were not deleted.' : '')
  }
  return text.replace(/^相册名称不能超过 (\d+) 个字符$/, 'Album name cannot exceed $1 characters')
    .replace(/^说明不能超过 (\d+) 个字符$/, 'Description cannot exceed $1 characters')
    .replace(/^一次最多 (\d+) 张$/, 'Select at most $1 photos')
    .replace(/^请求失败（(\d+)）$/, 'Request failed ($1)')
}

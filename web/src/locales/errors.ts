import { aiText } from './ai'
import { isEnglish, ui } from '../composables/uiText'

// 与接口错误原文精确对应，只在呈现错误时调用。未知响应原样显示，不改服务端判断。
const messages = new Map([
  ['当前设备尚未验证场景分类', 'Scene tagging has not been verified on this device.'],
  ['当前搜图模型尚未验证场景分类', 'Scene tagging has not been verified for this search model.'],
  ['场景标签已变更', 'Scene tags have changed.'],
  ['场景标签无效', 'Invalid scene tag.'],
  ['订正文字无效', 'Invalid correction'],
  ['文字识别操作失败', 'Text recognition failed'],
  ['识别结果已变化，请重新打开照片后订正', 'Recognition changed. Reopen the photo before correcting the text.'],
  ['识别结果已变化，请重新确认', 'Recognition changed. Confirm again.'],
  ['照片不存在或已移入垃圾桶', 'Photo missing or in the trash'],
  ['搜索文字过长或格式不正确', 'Search text is too long or invalid'],
  ['请确认保存这张照片的文字', 'Confirm saving text for this photo'],
  ['无法连接识别服务', 'Cannot connect to the recognition service'],
  ['识别服务密钥无效', 'Invalid recognition service key'],
  ['识别服务返回的数据无效', 'Invalid response from the recognition service'],
  ['所选模型不可用或已变更', 'The selected model has changed or is unavailable'],
  ['识别服务响应超时', 'Recognition timed out'],
  ['无法读取照片', 'Cannot read the photo'],
  ['识别已停止', 'Recognition stopped'],
  ['无法保存识别结果', 'Cannot save recognition results'],
  ['模型不存在', 'Model not found'],
  ['请先接受模型许可协议', 'Accept the model license first'],
  ['离线模式下无法下载模型', 'Model downloads are unavailable in offline mode'],
  ['模型正在使用，请稍后重试', 'Model in use. Try again later.'],
  ['模型操作失败', 'Model operation failed'],
  ['请选择识别范围，最多 100 项', 'Select up to 100 albums or libraries'],
  ['切换模型前，请选择范围并预先建立索引', 'Select the scope and analyze it before switching models'],
  ['请先选择识别方式', 'Choose an analysis mode first'],
  ['无法切换到自动连接', 'Cannot switch to automatic connection'],
  ['识别操作失败', 'Recognition failed'],
  ['无效的移出记录', 'Invalid removal record'],
  ['移出记录已更改', 'Removal record changed'],
  ['目标相册已删除', 'Destination album deleted'],
  ['相册收纳条件已更改', 'Album criteria changed'],
  ['相册里保存的筛选条件已损坏', 'The saved album criteria are corrupted.'],
  ['照片与收纳条件的匹配结果已变化', 'Match with album criteria changed'],
  ['照片已更改或移出图库', 'Photo changed or removed from the library'],
  ['相册收录已更改', 'Album membership changed'],
  ['照片有不同的变更', 'Photos changed in different ways'],
  ['移动记录不完整', 'Incomplete move record'],
  ['无效的移动记录', 'Invalid move record'],
  ['图库不存在', 'Library not found'],
  ['数据库已更换或正在重置，请重新选择图库', 'The database has changed or is being reset. Select the library again.'],
  ['找不到新位置的文件夹', 'Folder not found at the new location'],
  ['这就是现在的位置，请选别的文件夹', 'This is the current location. Choose a different folder.'],
  ['有扫描等任务在进行，结束后才能重新指定位置', 'Wait for background tasks to finish before changing location.'],
  ['这个文件夹里没有这个图库的照片', 'This folder contains no photos from this library.'],
  ['文件夹当前无法访问', 'Folder unavailable'],
  ['列表里没有这个文件', 'File not listed'],
  ['文件已不在原位置', 'File no longer in its original location'],
  ['路径格式错误', 'Invalid path format'],
  ['指定的路径不是一个文件夹，请提供有效的文件夹路径', 'The path is not a folder. Enter a valid folder path.'],
  ['指定的路徑不是一個文件夾，請提供有效的文件夾路徑', 'The path is not a folder. Enter a valid folder path.'],
  ['請在掃描時輸入要掃描的文件夾完整路徑', 'Enter the full path to the folder to scan.'],
  ['这个文件夹已经在扫描了，可以在设置按钮里查看进度', 'This folder is already being scanned. Check progress in the settings menu.'],
  ['这个图库的地名任务已在进行', 'Place lookup already in progress for this library'],
  ['正在删除照片，请等结束后再移除图库', 'Wait for photo deletion to finish before removing the library.'],
  ['正在扫描，请等扫描结束后再移除', 'Wait for the scan to finish before removing the library.'],
  ['正在更新地名，请等结束后再移除', 'Wait for place names to update before removing the library.'],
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
  ['请先选择文件夹', 'Select a folder first'],
  ['正在查找，请等结束后再试', 'A search is already running. Try again when it finishes.'],
  ['文件已更改或无法读取，请重新查找', 'A file changed or could not be read. Search again.'],
  ['这一对已不在已忽略里', 'This pair is no longer dismissed'],
  ['网址中的地点组收录范围无效。请打开完整网址或清空条件。', 'This URL has an invalid place group filter. Open the full URL or clear the filters.'],
  ['地点组的收录范围无效', 'Invalid place group filter'],
  ['地点组的照片编号无效', 'Invalid photo IDs in the place group filter'],
  ['正在删除这张照片，请等删除结束后再恢复', 'Deletion in progress. Wait until it finishes before restoring.'],
  ['垃圾桶里的照片有变化，请重新确认', 'Trash contents changed. Confirm again.'],
  ['文件类型无效', 'Invalid file type'],
  ['没有可删除的文件', 'No files to delete'],
  ['正在删除', 'Deletion in progress'],
  ['相册不存在', 'Album not found'],
  ['相册名称不能为空', 'Enter an album name'],
  ['预设名称不能为空', 'Enter a preset name'],
  ['已有同名预设', 'A preset with this name already exists'],
  ['预设不存在', 'Preset not found'],
  ['未找到相册', 'Album not found'],
  ['未知错误', 'Unknown error'],
  ['人物不存在', 'Person not found'],
  ['请填写名字', 'Enter a name'],
  ['名字最多 40 个字', 'Names can have up to 40 characters'],
  ['之后又有改动，无法撤销这一步', 'Later changes prevent undoing this step'],
  ['这一步已不能撤销', 'This step can no longer be undone'],
  ['这一步已不能重做', 'This step can no longer be redone'],
  ['操作历史已有变化，请重新查看', 'The activity history has changed. Please review it again.'],
  ['无法回到这一步，只能查看', 'This step is view-only. You can’t return to it.'],
  ['之后没有可撤销的操作', 'Nothing after this step to undo'],
  ['请先选择人脸', 'Select faces first'],
  ['人脸已更新，请重新选择', 'Faces were updated. Select them again.'],
  ['同一张照片里的两张脸不能是同一个人', 'Two faces in the same photo cannot be the same person'],
  ['请选择另一个人物', 'Select a different person'],
  ['请先选择人物', 'Select people first'],
  ['有照片里同时出现了要合并的人物，请先核对这些照片', 'Some photos contain more than one of these people. Review those photos first.'],
  ['同一张照片里已经有这个人的脸', 'This person already has a face in the same photo'],
  ['合并记录不存在', 'Merge record not found'],
  ['记录不存在', 'Record not found'],
  ['头像不存在', 'Face image not found'],
  ['请先开启按需识别', 'Enable on-demand recognition first'],
  ['请先切换到 MT Photos AI', 'Switch to MT Photos AI first'],
  ['更改地址后请重新输入密钥', 'Enter the key again after changing the address'],
  ['切换服务前，请选中所有已用 MT Photos AI 识别的照片', 'Before switching, include all photos processed by MT Photos AI'],
  ['切换识别服务前，请先选择范围并完成识别', 'Choose a scope and finish processing it before switching services'],
  ['请在 MyPhotoMap AI 中选择识别范围', 'Choose the scope in MyPhotoMap AI'],
  ['重新识别失败，已保留原有结果', 'Recognition failed. Previous results were kept.'],
  ['无法连接识别服务', 'Could not connect to the recognition service'],
  ['识别服务密钥无效', 'Invalid recognition service key'],
  ['识别服务返回的数据无效', 'Invalid response from the recognition service'],
  ['所选模型不可用或已变更', 'Selected model unavailable or changed'],
  ['识别服务响应超时', 'Recognition service timed out'],
  ['无法读取照片', 'Could not read the photo'],
  ['无法保存识别结果', 'Could not save recognition results'],
  ['识别已停止', 'Recognition stopped'],
  ['识别服务换了模型，请重新开始', 'The recognition service changed its model. Start again.'],
  ['请先在设置里连接识别服务', 'Connect a recognition service in settings first'],
  ['请选择要识别的文件夹', 'Choose folders to process'],
  ['正在识别人物，请先暂停', 'Recognition in progress. Pause it first.'],
  ['地址格式不正确', 'Invalid address'],
  ['只能连接本机的识别服务，地址如 http://127.0.0.1:8060', 'Only a service on this device is allowed, such as http://127.0.0.1:8060'],
  ['地址只写到端口，如 http://127.0.0.1:8060', 'End the address with the port, such as http://127.0.0.1:8060'],
  ['密钥格式不正确', 'Invalid key'],
  ['连接不上识别服务', 'Could not connect to the recognition service'],
  ['识别服务要跳转到别的地址，已停止连接', 'The recognition service tried to redirect. Connection stopped.'],
  ['识别服务返回的内容不对', 'Unexpected response from the recognition service'],
  ['识别服务的密钥不正确', 'Incorrect recognition service key'],
  ['这个地址不是人脸识别服务', 'No face recognition service at this address'],
])

export function displayError(text: string): string {
  if (!isEnglish.value || !text) return text
  if (Object.prototype.hasOwnProperty.call(aiText, text)) return aiText[text as keyof typeof aiText]
  const known = messages.get(text)
  if (known) return known
  const warning = /^(?:删除已停止，已放入回收站 (\d+) 个文件。)?无法确认「(.+)」是否已放入 Windows 回收站。请先查看回收站，再重新扫描图库。(后续文件未删除。)?$/u.exec(text)
  if (warning) {
    const prefix = warning[1] ? ui('删除已停止，已放入回收站 {0} 个文件。', warning[1]) : ''
    const detail = ui('无法确认「{0}」是否已放入 Windows 回收站。请先查看回收站，再重新扫描图库。', warning[2])
    return prefix + detail + (warning[3] ? ' Remaining files were not deleted.' : '')
  }
  if (text.endsWith('，无法撤销这次移动')) return displayError(text.slice(0, -'，无法撤销这次移动'.length)) + '. Cannot undo this move.'
  const path = /^(?:请提供完整的绝对路径（例如：|請提供完整的絕對路徑（例如：)(.+)）$/u.exec(text)
  if (path) return 'Enter a full path, such as ' + path[1].replace(' 或 ', ' or ')
  return text.replace(/^相册名称不能超过 (\d+) 个字符$/, 'Album name cannot exceed $1 characters')
    .replace(/^和图库「(.+)」重叠，请选别的文件夹$/u, 'Overlaps with library “$1”. Choose another folder.')
    .replace(/^找不到指定的(?:文件夹|文件夾)：(.+)$/u, 'Folder not found: $1')
    .replace(/^(?:无法访问文件夹|无法读取文件夹|無法訪問文件夾)：(.+)，(?:请检查文件夹权限|請檢查文件夾權限)$/u, 'Check access permissions for folder: $1')
    .replace(/^读取文件夹列表失败：(.+)$/u, 'Could not list folders: $1')
    .replace(/^预设名称不能超过 (\d+) 个字符$/, 'Preset name cannot exceed $1 characters')
    .replace(/^预设不存在：(.+)$/u, 'Preset not found: $1')
    .replace(/^封面照片不存在：(.+)$/u, 'Cover photo not found: $1')
    .replace(/^说明不能超过 (\d+) 个字符$/, 'Description cannot exceed $1 characters')
    .replace(/^一次最多 (\d+) 张$/, 'Select at most $1 photos')
    .replace(/^已经有「(.+)」，请直接选择$/u, '“$1” already exists. Select it instead.')
    .replace(/^同一张照片里的另一张脸已经是「(.+)」$/u, 'Another face in this photo is already “$1”')
    .replace(/^这张照片里已经有「(.+)」$/u, '“$1” is already in this photo')
    .replace(/^识别服务出错（(\d+)）$/u, 'Recognition service error ($1)')
    .replace(/^请求失败（(\d+)）$/, 'Request failed ($1)')
}

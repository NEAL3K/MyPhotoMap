import { ui } from '../../composables/uiText'
import { showResult } from '../../composables/useNotice'
import { useTrashStore } from '../../stores/trash'
import type { TrashFiles } from '../../utils/trashFiles'

/** 换放进垃圾桶时用的选项。和「设置 → 通用 → 删除照片」是同一份，一直沿用到下次再改 */
export async function chooseFiles(files: TrashFiles) {
  try {
    await useTrashStore().setDefault(files)
  } catch (e) {
    showResult(ui('保存失败：{0}', (e as Error).message), true)
  }
}

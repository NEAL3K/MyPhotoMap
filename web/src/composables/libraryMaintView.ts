import { ref } from 'vue'

export type LibraryMaintView = 'list' | 'graph'

const STORAGE_KEY = 'library-maint-view'

function readSaved(): LibraryMaintView {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'graph' ? 'graph' : 'list'
  } catch {
    return 'list'
  }
}

const maintView = ref<LibraryMaintView>(readSaved())

/** 图库「空间与维护」的调试视图开关：默认 list（A 方案），开启后切换为 graph（C 关系图），记住选择 */
export function useLibraryMaintView() {
  function setView(v: LibraryMaintView) {
    maintView.value = v
    try {
      if (v === 'list') localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, v)
    } catch {
      /* 存储不可用时忽略 */
    }
  }
  function toggleGraph() {
    setView(maintView.value === 'graph' ? 'list' : 'graph')
  }
  return { maintView, setView, toggleGraph }
}

import { ref, onMounted, watch } from 'vue'

const mode = ref<'light' | 'dark'>('light')

function apply(modeVal: 'light' | 'dark') {
  const root = document.documentElement
  if (modeVal === 'dark') root.classList.add('dark')
  else root.classList.remove('dark')
}

export function useColorMode() {
  onMounted(() => {
    // 不读取本地存储或系统偏好，由调用方（如 DayNightToggle）决定初始模式
    apply(mode.value)
  })
  watch(mode, (v) => { apply(v) })
  return {
    value: mode,
    toggle: () => (mode.value = mode.value === 'dark' ? 'light' : 'dark'),
  }
}

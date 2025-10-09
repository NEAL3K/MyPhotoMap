import { ref, onMounted, watch } from 'vue'

const mode = ref<'light' | 'dark'>('light')

function apply(modeVal: 'light' | 'dark') {
  const root = document.documentElement
  if (modeVal === 'dark') root.classList.add('dark')
  else root.classList.remove('dark')
}

export function useColorMode() {
  onMounted(() => {
    const saved = (localStorage.getItem('theme') as 'light' | 'dark' | null)
    if (saved) mode.value = saved
    else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) mode.value = 'dark'
    apply(mode.value)
  })
  watch(mode, (v) => { localStorage.setItem('theme', v); apply(v) })
  return {
    value: mode,
    toggle: () => (mode.value = mode.value === 'dark' ? 'light' : 'dark'),
  }
}


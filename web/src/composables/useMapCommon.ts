import { ref, watch } from 'vue'
import type mapboxgl from 'mapbox-gl'
import { useColorMode } from './colorMode'

export type MapTheme = 'day' | 'night'
export type Language = 'zh' | 'en'

export function useMapCommon() {
  const colorMode = useColorMode()
  // 初始化时需要读取 colorMode 的实际值（ref 内部的值），
  // 否则在已处于暗色模式时，mapTheme 会错误地初始化为 day
  const mapTheme = ref<MapTheme>(colorMode.value.value === 'dark' ? 'night' : 'day')
  const lang = ref<Language>('zh')

  const applyStyle = (m: mapboxgl.Map) => {
    try {
      m.setStyle(mapTheme.value === 'night' ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/standard')
    } catch {}
  }

  const applyLanguage = (m: mapboxgl.Map) => {
    try {
      const style = m.getStyle()
      for (const layer of style.layers || []) {
        const lyr: any = layer as any
        if (lyr.type === 'symbol') {
          const hasText = lyr.layout && (lyr.layout['text-field'] || lyr.layout['text-field'] === '')
          if (hasText) {
            m.setLayoutProperty(layer.id, 'text-field', [
              'coalesce',
              ['get', `name_${lang.value}`],
              ['get', 'name'],
            ] as any)
          }
        }
      }
    } catch {}
  }

  const applyFog = (m: mapboxgl.Map) => {
    try {
      if (mapTheme.value === 'day') {
        // @ts-expect-error mapbox-gl v3
        ;(m as any).setConfig?.({ lightPreset: 'day' })
        m.setFog?.({
          color: 'rgba(235,242,255,0.28)',
          'high-color': 'rgba(120,170,240,0.12)',
          'space-color': '#0a1122',
          'horizon-blend': 0.06,
          'star-intensity': 0.35,
        } as any)
      } else {
        m.setFog?.({
          color: 'rgba(8,12,20,0.65)',
          'high-color': 'rgba(80,140,220,0.1)',
          'space-color': '#0a1122',
          'horizon-blend': 0.03,
          'star-intensity': 0.7,
        } as any)
      }
    } catch {}
  }

  const setupMapWatchers = (mGetter: () => mapboxgl.Map | null) => {
    watch(mapTheme, () => { const m = mGetter(); if (m) applyStyle(m) })
    watch(lang, () => { const m = mGetter(); if (m) applyLanguage(m) })
    watch(colorMode.value, (v) => { mapTheme.value = (v === 'dark') ? 'night' : 'day' })
  }

  return { colorMode, mapTheme, lang, applyStyle, applyLanguage, applyFog, setupMapWatchers }
}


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
  // console.log('applyStyle', mapTheme.value)
  try {
    // 优先使用 Mapbox Standard 样式，
    // 并通过 setConfigProperty 这个新版API来设置 `basemap.lightPreset` 属性。
    const preset = mapTheme.value === 'night' ? 'night' : 'day';

    const doApply = () => {
      (m as any).setConfigProperty?.('basemap', 'lightPreset', preset);
      // 保持雾效/天空效果与主题同步。
      applyFog(m);
    };

    // 检查地图的样式是否已经完全加载。如果在样式未加载完成时尝试修改它，会导致错误或无效操作。
    const isLoaded = (m as any).isStyleLoaded?.();
    
    // 如果样式尚未加载...
    if (!isLoaded) {
      // ...那么我们创建一个只执行一次的事件监听函数 `once`。
      const once = () => {
        try {
          // 在执行完任务后，立即尝试移除这个监听器自身，确保它只被触发一次。
          // 比如在用户快速切换样式时，旧的监听器就不会被再次错误地触发。
          (m as any).off?.('style.load', once as any);
        } catch {}
        doApply();
      };
      
      // ...然后将这个 `once` 函数绑定到地图的 'style.load' 事件上。
      // 当地图样式加载完成后，这个函数就会被自动调用。
      (m as any).on?.('style.load', once);
    } 
    // 如果样式已经加载...
    else {
      // ...那么我们就可以直接、安全地执行样式应用操作了。
      doApply();
    }
  } catch {} 
};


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
    // console.log('applyFog', mapTheme.value)
    try {
      if (mapTheme.value === 'day') {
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


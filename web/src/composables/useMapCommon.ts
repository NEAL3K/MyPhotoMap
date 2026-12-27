import { ref, watch } from 'vue'
import type mapboxgl from 'mapbox-gl'
import { useColorMode } from './colorMode'
import { BASEMAP_STYLES, basemapConfig, lightPresetFor, TERRAIN_SOURCE, TERRAIN_SOURCE_ID, type Basemap, type GlobeLayers } from '../utils/globeLayers'

export type MapTheme = 'day' | 'night'
export type Language = 'zh' | 'en'

// 地点窗口和照片小地图沿用本次打开应用后选过的地图语言。
const mapLanguage = ref<Language>(typeof document !== 'undefined' && document.documentElement.lang.startsWith('en') ? 'en' : 'zh')

export function useMapCommon() {
  const colorMode = useColorMode()
  // 初始化时需要读取 colorMode 的实际值（ref 内部的值），
  // 否则在已处于暗色模式时，mapTheme 会错误地初始化为 day
  const mapTheme = ref<MapTheme>(colorMode.value.value === 'dark' ? 'night' : 'day')
  const lang = mapLanguage
  let currentBasemap: Basemap = 'standard' // 地图正在用的底图，由创建和切换底图时记下

  // 在创建时即监听日夜模式，保证 mapTheme 始终与 colorMode 同步
  watch(colorMode.value, (v) => { mapTheme.value = (v === 'dark') ? 'night' : 'day' })


  const applyStyle = (m: mapboxgl.Map) => {
    // console.log('applyStyle', mapTheme.value)
    try {
      // 优先使用 Mapbox Standard 样式，
      // 并通过 setConfigProperty 这个新版API来设置 `basemap.lightPreset` 属性。
      const preset = lightPresetFor(currentBasemap, mapTheme.value);

      const doApply = () => {
        (m as any).setConfigProperty?.('basemap', 'lightPreset', preset);
        // 保持雾效/天空效果与主题同步。
        applyFog(m);
      };

      // 检查地图的样式是否已经完全加载。如果在样式未加载完成时尝试修改它，会导致错误或无效操作。
      const isLoaded = (m as any).isStyleLoaded?.();

      // 如果样式尚未加载
      if (!isLoaded) {
        // 那么我们创建一个只执行一次的事件监听函数 `once`。
        const once = () => {
          try {
            // 在执行完任务后，立即尝试移除这个监听器自身，确保它只被触发一次。
            // 比如在用户快速切换样式时，旧的监听器就不会被再次错误地触发。
            (m as any).off?.('style.load', once as any);
          } catch { }
          doApply();
        };

        // 然后将这个 `once` 函数绑定到地图的 'style.load' 事件上。
        // 当地图样式加载完成后，这个函数就会被自动调用。
        (m as any).on?.('style.load', once);
      }
      // 如果样式已经加载
      else {
        // 那么我们就可以直接、安全地执行样式应用操作了。
        doApply();
      }
    } catch { }
  };

  // 语言映射表
  const langMap: Record<string, string> = {
    'zh': 'zh-Hans',  // 简体中文
    'en': 'en',       // 英语
  }

  // 将语言代码映射到 Mapbox 字段名格式
  const getMapboxLanguage = () => {
    return langMap[lang.value] || lang.value
  }

  const applyLanguage = (_m: mapboxgl.Map) => {
    // 注意：Mapbox Standard 样式的语言必须在地图初始化时通过 language 参数设置
    // 动态切换语言需要重新创建地图实例
    // 此函数保留用于兼容性，实际语言切换在地图初始化时完成
  }

  const applyFog = (m: mapboxgl.Map) => {
    // console.log('applyFog', mapTheme.value)
    try {
      if (currentBasemap === 'night') {
        // 地球边缘一圈蓝色大气光；拉近后收掉，倾斜浏览时远处不泛蓝
        m.setFog?.({
          color: ['interpolate', ['linear'], ['zoom'], 5, 'rgba(84,128,220,0.22)', 7, 'rgba(8,12,20,0.65)'],
          'high-color': ['interpolate', ['linear'], ['zoom'], 5, 'rgba(84,128,220,0.3)', 7, 'rgba(20,32,60,0.3)'],
          'space-color': '#0a1122',
          'horizon-blend': 0.035,
          'star-intensity': 0.7,
        } as any)
      } else if (lightPresetFor(currentBasemap, mapTheme.value) === 'day') {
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
    } catch { }
  }

  // 3D 地形：开启时确保高程数据源在当前样式里，再挂上地形；关闭时摘掉。
  // 换样式（切底图、切语言重建地图）会丢掉地形，所以每次 style.load 后都要按当前状态重新调用。
  // 高程倍率变化时也调用它：只改倍率，不会重复添加数据源
  const applyTerrain = (m: mapboxgl.Map, layers: Pick<GlobeLayers, 'terrain3d' | 'terrainExaggeration'>) => {
    try {
      if (!layers.terrain3d) {
        if (m.getTerrain?.()) m.setTerrain(null)
        return
      }
      if (!m.getSource(TERRAIN_SOURCE_ID)) m.addSource(TERRAIN_SOURCE_ID, { ...TERRAIN_SOURCE })
      m.setTerrain({ source: TERRAIN_SOURCE_ID, exaggeration: layers.terrainExaggeration })
    } catch { /* 样式还没就绪时忽略，style.load 后会再同步一次 */ }
  }

  // 切换底图：整体换样式（三种底图之间不做差量更新）。
  // 语言是地图实例自己的属性，换样式后依然有效；光照预设属于样式配置，要随新样式一起带上。
  // 地形、雾效会随旧样式一起丢掉，由 style.load 之后的同步重新挂上
  const switchBasemap = (m: mapboxgl.Map, basemap: Basemap) => {
    currentBasemap = basemap
    m.setStyle(BASEMAP_STYLES[basemap], {
      config: { basemap: basemapConfig(basemap, mapTheme.value) },
    } as any)
  }

  const setupMapWatchers = (mGetter: () => mapboxgl.Map | null) => {
    watch(mapTheme, () => { const m = mGetter(); if (m) applyStyle(m) })
    watch(lang, () => { const m = mGetter(); if (m) applyLanguage(m) })
  }

  // 创建 Mapbox 地图的统一函数
  const createMapboxMap = (
    mapboxglModule: any,
    container: HTMLDivElement,
    language: Language,
    options?: {
      center?: [number, number]
      zoom?: number
      bearing?: number
      pitch?: number
      projection?: 'globe' | 'mercator'
      basemap?: Basemap
      localFontFamily?: string
    }
  ): mapboxgl.Map => {
    currentBasemap = options?.basemap ?? 'standard'
    const m = new mapboxglModule.Map({
      container,
      style: BASEMAP_STYLES[currentBasemap],
      language: langMap[language] || language,
      config: {
        basemap: basemapConfig(currentBasemap, mapTheme.value),
      } as any,
      center: options?.center || [0, 20],
      zoom: options?.zoom || 1.5,
      bearing: options?.bearing || 0,
      pitch: options?.pitch || 0,
      projection: options?.projection || 'globe',
      localFontFamily: options?.localFontFamily || "'FangSong', 'STFangsong', '仿宋', 'KaiTi', 'STKaiti', sans-serif",
    })
    return m
  }

  return { colorMode, mapTheme, lang, applyStyle, applyLanguage, applyFog, applyTerrain, switchBasemap, setupMapWatchers, getMapboxLanguage, createMapboxMap }
}


import { createApp, type App } from 'vue'
import MapCluster from '../components/MapCluster.vue'
import type { PhotoMarker, ClusterPoint } from './clustering'
import mapboxgl from 'mapbox-gl'

export interface CustomMarkerData {
  id: string
  coordinates: [number, number]
  marker?: PhotoMarker
  isCluster: boolean
  count: number
  clusteredPhotos?: PhotoMarker[]
  title?: string
}

export class VueMarkerManager {
  private map: mapboxgl.Map
  private markers: Map<string, { app: App; element: HTMLElement; mapboxMarker: mapboxgl.Marker }> = new Map()
  private currentZoom = 10

  constructor(map: mapboxgl.Map) {
    this.map = map
    this.currentZoom = map.getZoom()
  }

  updateMarkers(clusterPoints: ClusterPoint[]) {
    // 更新当前缩放等级
    this.currentZoom = this.map.getZoom()

    // 清除现有的标记
    this.clearMarkers()

    // 创建新的标记
    clusterPoints.forEach((clusterPoint) => {
      const { properties, geometry } = clusterPoint
      const [lng, lat] = geometry.coordinates

      const markerData: CustomMarkerData = {
        id: properties.marker?.id || `cluster-${geometry.coordinates.join(',')}`,
        coordinates: geometry.coordinates,
        isCluster: !!properties.cluster,
        count: properties.point_count || 1,
        marker: properties.marker,
        clusteredPhotos: properties.clusteredPhotos,
        title: properties.marker?.title
      }

      this.createMarker(markerData)
    })
  }

  private createMarker(data: CustomMarkerData) {
    // 创建DOM元素
    const element = document.createElement('div')
    element.className = 'vue-map-marker'
    element.style.width = '80px'
    element.style.height = '80px'

    // 创建Vue应用实例
    const app = createApp(MapCluster, {
      marker: data.marker,
      isCluster: data.isCluster,
      count: data.count,
      clusteredPhotos: data.clusteredPhotos,
      title: data.title,
      zoom: this.currentZoom
    })

    // 挂载Vue组件
    const mountedApp = app.mount(element) as any

    // 添加点击事件监听
    element.addEventListener('click', (event) => {
      event.stopPropagation()

      // 添加点击动画效果
      const cluster = element.querySelector('.map-cluster') as HTMLElement
      if (cluster) {
        cluster.style.transition = 'transform 0.1s ease'
        cluster.style.transform = 'scale(0.9)'

        setTimeout(() => {
          cluster.style.transition = 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)'
          cluster.style.transform = 'scale(1)'
        }, 100)
      }

      const markerData = data.isCluster && data.clusteredPhotos?.length
        ? data.clusteredPhotos
        : data.marker

      if (markerData) {
        this.handleMarkerClick(event, markerData as PhotoMarker | PhotoMarker[])
      }
    })

    // 添加悬停效果
    element.addEventListener('mouseenter', () => {
      this.map.getCanvas().style.cursor = 'pointer'
    })

    element.addEventListener('mouseleave', () => {
      this.map.getCanvas().style.cursor = ''
    })

    // 创建Mapbox标记
    const mapboxMarker = new mapboxgl.Marker({
      element,
      anchor: 'center',
      offset: [0, 0] // 居中显示
    })
      .setLngLat(data.coordinates)
      .addTo(this.map)

    // 保存引用
    this.markers.set(data.id, {
      app: mountedApp as App,
      element,
      mapboxMarker
    })
  }

  private handleMarkerClick(event: MouseEvent, markerData: PhotoMarker | PhotoMarker[]) {
    if (Array.isArray(markerData) && markerData.length > 1) {
      // 聚类点击 - 计算边界并缩放
      const lngs = markerData.map(p => p.longitude)
      const lats = markerData.map(p => p.latitude)
      const minLng = Math.min(...lngs), maxLng = Math.max(...lngs)
      const minLat = Math.min(...lats), maxLat = Math.max(...lats)
      const bounds = new mapboxgl.LngLatBounds([minLng, minLat], [maxLng, maxLat])

      this.map.fitBounds(bounds, {
        padding: 80,
        duration: 600,
        maxZoom: 15 // 限制最大缩放级别，避免过度放大
      })
    } else {
      // 单个点点击 - 可以在这里添加更多交互逻辑
      const photo = Array.isArray(markerData) ? markerData[0] : markerData
      console.log('Clicked photo:', photo)

      // 可以在这里添加弹出窗口、导航到详情页等操作
      // 例如：this.showPhotoPopup(photo)
    }
  }

  clearMarkers() {
    this.markers.forEach(({ app, element, mapboxMarker }) => {
      app.unmount()
      mapboxMarker.remove()
      element.remove()
    })
    this.markers.clear()
  }

  destroy() {
    this.clearMarkers()
  }
}
import { ui } from '../../../composables/uiText'
import { ref, shallowRef } from 'vue'
import { nameChoice, nearbyAt, type LatLng, type PlaceChoice } from '../../../utils/placesApi'

export function useMapPick(select: (c: PlaceChoice) => void, resetSearch: () => void) {
  const preview = shallowRef<PlaceChoice | null>(null)
  function previewChoice(c: PlaceChoice) {
    select(c)
    preview.value = c.lat != null && c.lng != null && c.kind !== 'map' ? c : null
  }

  const moved = shallowRef<LatLng | null>(null)
  const nameOnlyMode = ref(false)
  const poi = shallowRef<PlaceChoice | null>(null)
  const results = shallowRef<PlaceChoice[]>([])
  const querying = ref(false)
  const warning = ref('')
  let revision = 0

  function move(point: LatLng | null) {
    preview.value = null
    revision++
    // 继续微调图钉时保留保存方式，放弃坐标或换组后才回到默认。
    if (!point) nameOnlyMode.value = false
    moved.value = point
    poi.value = null
    results.value = []
    querying.value = false
    warning.value = ''
  }
  function onPoi(point: LatLng, name: string) {
    nameOnlyMode.value = false
    move(point)
    resetSearch()
    poi.value = { ...nameChoice(name), ...point, kind: 'map', key: `map:${name}` }
    select(poi.value)
  }
  async function lookup() {
    const point = moved.value
    if (!point || querying.value) return
    const mine = ++revision
    querying.value = true
    warning.value = ''
    resetSearch()
    try {
      const r = await nearbyAt(point)
      if (mine !== revision) return
      results.value = r.candidates.map(c => ({
        ...nameChoice(c.name), lat: c.lat ?? null, lng: c.lng ?? null, kind: 'candidate', key: `near:${c.name}`,
        city: r.city, country: r.country, meta: c.label ?? '',
      }))
      warning.value = r.warning || (!results.value.length ? ui('附近没有找到地点') : '')
    } catch (e) {
      if (mine === revision) warning.value = e instanceof Error ? e.message : ui('查询失败')
    } finally {
      if (mine === revision) querying.value = false
    }
  }
  return { preview, previewChoice, moved, nameOnlyMode, poi, results, querying, warning, move, onPoi, lookup }
}

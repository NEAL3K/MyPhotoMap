// 地图、接口和输入框都使用 WGS-84。只有显示时才四舍五入。
export function formatCenter(p: { lat: number; lng: number }) {
  return `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`
}

export function parseCenter(text: string) {
  const value = text.trim()
  const pair = value.match(/^([+-]?(?:\d+\.?\d*|\.\d+))(?:\s*[,，]\s*|\s+)([+-]?(?:\d+\.?\d*|\.\d+))$/)
  if (!pair) return /^[\d+.,，\s-]+$/.test(value) && /[,，\s]/.test(value) ? 'invalid' : null
  let lat = Number(pair[1])
  let lng = Number(pair[2])
  if (Math.abs(lat) > 90) [lat, lng] = [lng, lat]
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : 'invalid'
}

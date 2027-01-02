// WGS-84 → GCJ-02（火星坐标），高德接口使用 GCJ-02，输入输出均为 [lng, lat]
// 仅在中国大陆范围内有意义，调用方应先确认坐标在国内
export function wgs2gcj(lng: number, lat: number): [number, number] {
  const a = 6378245.0
  const ee = 0.00669342162296594323
  const PI = Math.PI
  const tLat = (x: number, y: number) => {
    let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
    r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3
    r += ((20 * Math.sin(y * PI) + 40 * Math.sin((y / 3) * PI)) * 2) / 3
    r += ((160 * Math.sin((y / 12) * PI) + 320 * Math.sin((y * PI) / 30)) * 2) / 3
    return r
  }
  const tLng = (x: number, y: number) => {
    let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
    r += ((20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2) / 3
    r += ((20 * Math.sin(x * PI) + 40 * Math.sin((x / 3) * PI)) * 2) / 3
    r += ((150 * Math.sin((x / 12) * PI) + 300 * Math.sin((x / 30) * PI)) * 2) / 3
    return r
  }
  let dLat = tLat(lng - 105, lat - 35)
  let dLng = tLng(lng - 105, lat - 35)
  const radLat = (lat / 180) * PI
  let magic = Math.sin(radLat)
  magic = 1 - ee * magic * magic
  const sq = Math.sqrt(magic)
  dLat = (dLat * 180) / (((a * (1 - ee)) / (magic * sq)) * PI)
  dLng = (dLng * 180) / ((a / sq) * Math.cos(radLat) * PI)
  return [lng + dLng, lat + dLat]
}

// GCJ-02 → WGS-84：没有公开的反算公式，用正算结果逐步逼近，误差小于 1 厘米
export function gcj2wgs(lng: number, lat: number): [number, number] {
  let a = lng
  let b = lat
  for (let i = 0; i < 8; i++) {
    const [x, y] = wgs2gcj(a, b)
    a += lng - x
    b += lat - y
  }
  return [a, b]
}

// 两点间球面距离（米）
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const rad = Math.PI / 180
  const dLat = (lat2 - lat1) * rad
  const dLng = (lng2 - lng1) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

// 圆形范围的纬度预筛稍向外放宽，最终始终按球面距离判断。
export const latitudeMargin = (meters: number) => (meters / 111195) * 1.01

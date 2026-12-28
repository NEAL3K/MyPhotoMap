import { UNNAMED_PLACE } from '../../../utils/placesApi'
import { hasOwnGps, photoPoint } from '../../../utils/photoPoint'
import type { PlaceGroupPhoto } from '../../../stores/photos'
import { planRestore } from '../placeScope'
import { placeActionFailure } from './placeText'

type Before = { id: string; locationName: string | null; moved: boolean; named: boolean; loses: boolean }
type After = { id: string; locationName: string | null; placeSource?: string | null; geoLat: number | null; geoLng: number | null }

// 只记录点击时的范围。保存后勾选可能变化，位置也可能已换组。
function scope(rows: Before[], clear = false) {
  return {
    rows, clear,
    names: rows.filter(p => p.named).length,
    positions: rows.filter(p => p.moved).length,
    lost: rows.filter(p => p.loses).length,
  }
}
type Restore = ReturnType<typeof scope>

export function groupRestore(photos: readonly PlaceGroupPhoto[], picked: ReadonlySet<string>, overrideName: string | null) {
  const chosen = photos.filter(p => picked.has(p.id))
  // 有手动位置时整个勾选范围走 fill(null)，还会清除填地点时的名字。
  const before = scope(chosen.map(p => ({
    id: p.id, locationName: p.locationName, named: !!(p.handName || p.placeOverride),
    moved: p.manualLat != null, loses: p.manualLat != null && !hasOwnGps(p),
  })))
  const plan = before.positions ? { ids: [...picked] } : planRestore(photos, picked, overrideName)
  return plan && { ...plan, before }
}

// 仅有地名的行，以及查看器里没有自带 GPS 的单张。后者显示的名字未必是手写的。
export function fillRestore(ids: string[], current: { name: string | null; lat: number | null; lng: number | null }, hasManualName = false) {
  const moved = current.lat != null && current.lng != null
  // 位置是手填的，但当前显示的名字也可能来自自动查询或常用地点。
  const clear = moved && !!current.name && !hasManualName
  return scope(ids.map(id => ({ id, locationName: current.name, moved, named: !!current.name, loses: moved })), clear)
}

function actionLabel(r: Restore, en: boolean) {
  if (r.clear) return en ? 'Clear name and location' : '清除地名和位置'
  if (r.positions && r.names) return en ? 'Remove manual name and location' : '撤掉手填地名和位置'
  if (r.positions) return en ? 'Remove manual location' : '撤掉手填位置'
  return en ? 'Remove manual name' : '撤掉手填地名'
}

export function restoreFailure(r: Restore, en: boolean, error?: unknown) {
  const action = actionLabel(r, en)
  return placeActionFailure(en ? 'Could not ' + action.toLowerCase() : action + '失败', error, en)
}

export function restoreButton(r: Restore, dirty: boolean, en: boolean) {
  const label = actionLabel(r, en)
  const many = r.rows.length > 1
  const warning: string[] = []
  if (r.lost) warning.push(many ? (en ? 'No location left on ' + r.lost + ' of ' + r.rows.length : r.lost + ' 张将失去位置')
    : (en ? 'No location will remain' : '将失去位置'))
  if (dirty && r.rows.length) warning.push(en ? 'Unsaved changes will be lost' : '将放弃未保存的修改')
  const tip = !many ? '' : en
    ? 'Selected: ' + r.rows.length + ' · Manual names: ' + r.names + ' · Manual locations: ' + r.positions
    : '勾选 ' + r.rows.length + ' 张，手填地名 ' + r.names + ' 张，手填位置 ' + r.positions + ' 张'
  return { label, warning: warning.join(' · '), tip, description: [tip, ...warning].filter(Boolean).join(' · ') }
}

function quoteName(name: string, en: boolean) {
  const chars = Array.from(name)
  const display = chars.length > 20 ? chars.slice(0, 19).join('') + '…' : name
  return en ? '“' + display + '”' : '「' + display + '」'
}

function singleResult(old: Before, p: After, en: boolean) {
  const point = photoPoint(p)
  const name = p.locationName
  if (!point && !name) {
    if (!old.moved) return en ? 'Manual name removed. Now unplaced' : '已撤掉手填地名，照片未标地点'
    return en ? 'No location or name left' : '已无位置和地名'
  }
  let change: string
  if (old.moved) change = point ? (en ? 'Original location restored' : '已恢复原位置') : (en ? 'No location left' : '已无位置')
  else if (p.placeSource === 'auto') change = en ? 'Using automatic name' : '已改用自动地名'
  else if (p.placeSource === 'favorite') change = en ? 'Using favorite name' : '已使用常用地点名'
  else if (p.placeSource === 'city') change = en ? 'Using city name' : '已使用城市名'
  else change = en ? 'Manual name removed' : '已撤掉手填地名'
  if (!name) return change + (en ? '. Now unnamed' : '，现为「' + UNNAMED_PLACE + '」')
  const label = quoteName(name, en)
  if (name === old.locationName) return change + (en ? ', still ' : '，仍是') + label
  if (old.moved || !p.placeSource) return change + (en ? ' · ' : '，现为') + label
  return change + (en ? ' ' : '') + label
}

/** 只看本次提交的照片。改名返回带来源的组详情，撤掉位置只返回照片结果，不能靠旧组猜名字。 */
export function restoreResult(r: Restore, updated: readonly After[], en: boolean) {
  const index = new Map(updated.map(p => [p.id, p]))
  const rows = r.rows.map(p => index.get(p.id)).filter((p): p is After =>
    !!p && p.locationName !== undefined && p.geoLat !== undefined && p.geoLng !== undefined)
  const count = r.rows.length
  if (!count || rows.length !== count) {
    return en ? 'Could not verify all results' : '未能确认全部恢复结果'
  }
  if (count === 1) return singleResult(r.rows[0], rows[0], en)

  const parts: string[] = []
  const moved = rows.filter((_, i) => r.rows[i].moved)
  const restored = moved.filter(p => photoPoint(p)).length
  const lost = moved.length - restored
  if (r.names) parts.push(en ? 'Manual names removed: ' + r.names : r.names + ' 张已撤掉手填地名')
  if (restored) parts.push(en ? 'Original locations restored: ' + restored : restored + ' 张已恢复原位置')
  if (lost) parts.push(en ? 'No location left: ' + lost : lost + ' 张已无位置')
  const names = new Set(rows.map(p => p.locationName))
  if (names.size > 1) parts.push(en ? 'Names differ' : '地名不全相同')
  else if (rows.every(p => !p.locationName)) {
    if (rows.every(p => !photoPoint(p))) parts.push(en ? 'All unplaced' : '均未标地点')
    else parts.push(en ? 'All unnamed' : '均未命名')
  } else if (rows.every((p, i) => p.locationName === r.rows[i].locationName)) {
    parts.push(en ? 'Names unchanged' : '地名未变')
  } else {
    const automatic = rows.every(p => p.placeSource === 'auto')
    const label = quoteName(rows[0].locationName!, en)
    parts.push(automatic ? (en ? 'Automatic name: ' : '均使用自动地名') + label : (en ? 'Name: ' : '地名均为') + label)
  }
  return (en ? 'Selected: ' + count + ' · ' : '勾选 ' + count + ' 张，') + parts.join(en ? ' · ' : '，')
}

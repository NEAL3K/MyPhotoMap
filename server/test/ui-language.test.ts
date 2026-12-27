import assert from 'node:assert/strict'
import test from 'node:test'
import { computed } from 'vue'
import { dayNumber, filterLabel, isEnglish, monthName, observeLanguage, photoCountText, trashLabel, ui, uiLabel } from '../../web/src/composables/uiText'
import { monthTitle, placeFailure, timeSpan } from '../../web/src/components/gallery/place/placeText'
import { nameChoice, pickerGroups, suggestionChoice } from '../../web/src/utils/placesApi'
import { lightLabel } from '../../web/src/utils/nightLights'
import { formatExposureProgram, formatWhiteBalance } from '../../web/src/utils/shootingInfo'
import { summaryText } from '../../web/src/components/gallery/sidebarStats'
import { groupPhotosByDate } from '../../web/src/utils/groupPhotosByDate'
import { DIM_LABELS, filterSignature, formatDateChip, formatNameChip, formatSlotChip } from '../../web/src/utils/filterSummary'
import { UNKNOWN_DAY } from '../../web/src/utils/albumFilter'
import { computeZeroAdvice, dimValueLabel } from '../../web/src/utils/galleryZeroAdvice'
import type { AlbumFacetsResult } from '../../web/src/utils/suggestionsApi'
import { formatCounts } from '../../web/src/utils/albumsApi'
import { groupAlbumClusters } from '../../web/src/utils/albumDays'
import { NO_RESIDENCE, suggestionReason } from '../../web/src/utils/suggestionsApi'
import { categories } from '../../web/src/components/settings/registry'
import { filesText, deletion } from '../../web/src/utils/trashFiles'
import { displayError } from '../../web/src/locales/errors'
import { cancelCopy, finishText, type TaskInfo } from '../../web/src/composables/tasks'
import { FEATURE_LABELS } from '../../web/src/components/library/graphWires'
import { cleanupNote } from '../../web/src/components/library/cleanupNotes'
import { PREVIEW_MODE_COPY } from '../../web/src/components/library/libraryCachePlan'
import { formatLastScan, type LibrarySettingsState } from '../../web/src/components/library/types'
import type { Photo } from '../../web/src/stores/photos'

test('切换网页语言时已打开的界面更新，地名和选择不改写', () => {
  const root = { lang: 'zh-CN' } as HTMLElement
  let changed!: () => void
  let disconnected = false
  const previous = globalThis.MutationObserver
  globalThis.MutationObserver = class {
    constructor(callback: () => void) { changed = callback }
    observe(target: HTMLElement, options: MutationObserverInit) {
      assert.equal(target, root)
      assert.deepEqual(options.attributeFilter, ['lang'])
    }
    disconnect() { disconnected = true }
  } as unknown as typeof MutationObserver
  const stop = observeLanguage(root)
  try {
    const name = '下一张'
    const choice = { ...nameChoice(name), kind: 'reference' as const }
    const groups = computed(() => pickerGroups([[choice]], true, [], new Map()))
    const button = computed(() => ui('保存方式'))
    const suggestion = computed(() => suggestionChoice({
      photoId: 'demo', name, groupId: null, lat: 0, lng: 0, city: null, country: null, offsetMs: -90000,
    }))
    assert.equal(groups.value[0].title, '同时段拍摄')
    assert.equal(button.value, '保存方式')
    assert.equal(suggestion.value.meta, '前 2 分钟')
    assert.equal(isEnglish.value, false)
    const filter = { dateRanges: [{ from: '2025-12-31', to: '2026-01-01' }], timeSlots: ['dawn'], fileNames: ['相册{0}'] }
    const signature = filterSignature(filter)
    const date = computed(() => formatDateChip(filter))
    const slot = computed(() => formatSlotChip(filter))
    assert.equal(slot.value, '清晨')
    assert.equal(date.value, '2025 年 12 月 31 日–2026 年 1 月 1 日')
    const mode = computed(() => PREVIEW_MODE_COPY.off.option)
    const mini = computed(() => FEATURE_LABELS['mini-thumb'])
    const library: LibrarySettingsState = {
      previewMode: 'eager',
      disabledFeatures: { 'mini-thumb': false, thumbhash: false, heic: false, geocode: false },
      cacheSkip: { 'mini-thumb': null, thumbhash: null, heic: null, preview: null },
    }
    const mixed = computed(() => cleanupNote('preview', [library, {
      ...library, previewMode: 'off', cacheSkip: { ...library.cacheSkip, preview: 'off' },
    }]))
    assert.equal(mixed.value, '高像素预览会在打开照片时重新生成；已关闭的图库不再生成，直接用原图。')
    assert.equal(mode.value, '关闭')
    const draft = {
      countedPhotos: 1, reason: '按「相册」识别：3 天里有 2 天有照片，共 1 张成片',
      metrics: {
        days: 3, activeDays: 2, awayDays: 2, unknownDays: 1, placeGroupCount: 2,
        spreadMeters: 240, topPlaces: [], topCities: [],
        densePeak: { photos: 4, windowHours: 1, from: '2026-01-01T12:00:00' },
      },
    }
    const params = { maxSpreadMeters: null, awayOnly: false, editedOnly: true }
    const reason = computed(() => suggestionReason(draft, params))
    assert.equal(reason.value, '3 天里有 2 天有照片，共 1 张成片')
    root.lang = 'EN-gb'
    changed()
    assert.equal(button.value, 'Save options')
    assert.equal(reason.value, 'Photos on 2 of 3 days · 1 edited photo')
    assert.equal(suggestionReason(draft, { ...params, editedOnly: false, awayOnly: true }),
      '3 days away from home · Mostly away on 2 days · Includes 1 intervening day without GPS')
    assert.equal(suggestionReason(draft, { ...params, maxSpreadMeters: 500 }),
      '3 days · 2 places within about 240 m · Up to 4 photos in 1 hour · 1 edited photo')
    assert.equal(mode.value, 'Off')
    assert.equal(ui('关闭'), 'Close')
    assert.equal(mini.value, 'Mini thumbnails')
    assert.equal(mixed.value, 'Large previews will be regenerated when photos open. Libraries with previews off will use originals.')
    assert.equal(formatLastScan('2001-11-25T13:00:00'), 'Last scan Nov 25, 2001')
    assert.equal(uiLabel('文件正被其他程序占用'), 'File in use by another app')
    assert.equal(displayError('和图库「照片{1}」重叠，请选别的文件夹'), 'Overlaps with library “照片{1}”. Choose another folder.')
    assert.equal(displayError('找不到指定的文件夾：样片/相册'), 'Folder not found: 样片/相册')
    assert.equal(date.value, 'Dec 31, 2025–Jan 1, 2026')
    assert.equal(slot.value, 'Early morning')
    assert.equal(formatNameChip(filter.fileNames[0]), 'File name contains 相册{0}')
    assert.equal(ui('{0} 张', 1), '1 photo')
    assert.equal(ui('{0} 张', 0), '0 photos')
    assert.equal(DIM_LABELS.folder, 'Folder')
    assert.equal(UNKNOWN_DAY, '未知日期')
    assert.equal(filterSignature(filter), signature)
    assert.equal(dimValueLabel('edited', { edited: true }, null), 'Edited')
    assert.equal(dimValueLabel('edited', { edited: false }, null), 'Not marked as edited')
    assert.equal(dimValueLabel('edited', {}, null), '')
    const stale = computeZeroAdvice({}, { staleValues: [
      { dim: 'name', field: 'fileNames', value: '成片', label: '文件名含 成片' },
      { dim: 'place', field: 'cities', value: '相册', label: '相册' },
    ] } as AlbumFacetsResult)
    assert.equal(stale.kind === 'stale' && stale.namesText, '“File name contains 成片”, “相册”')
    assert.equal(formatCounts({ topCities: [{ city: '地点', count: 1 }], photoCount: 1, editedCount: 1 }), '地点 · 1 photo · 1 edited')
    assert.equal(ui('已新建「{0}」并加入 {1} 张', '名称{1}', 2), 'Created “名称{1}” and added 2 photos')
    const cluster = groupAlbumClusters([{ id: 'demo', dateTaken: null }] as Photo[], 'day', false)[0]
    assert.equal(cluster.key, UNKNOWN_DAY)
    assert.equal(cluster.title, 'Unknown date')
    assert.equal(NO_RESIDENCE('未设置常驻地'), true)
    const plan = deletion([{ id: 'a', kinds: ['jpg', 'raw'] }, { id: 'b', kinds: ['jpg'], uncertain: true }], 'both')
    assert.deepEqual(plan.ids, ['a'])
    assert.equal(filesText(plan.counts), 'Move 1 JPG file, 1 RAW file to the Windows Recycle Bin')
    assert.equal(filesText(plan.counts, '已'), 'Moved 1 JPG file, 1 RAW file to the Windows Recycle Bin')
    assert.equal(displayError('无法确认「地点.jpg」是否已放入 Windows 回收站。请先查看回收站，再重新扫描图库。'),
      'Could not confirm whether “地点.jpg” reached the Windows Recycle Bin. Check the Recycle Bin before scanning again.')
    assert.match(cancelCopy({ kind: 'delete', status: 'running' } as TaskInfo).body, /will not be restored automatically/)
    assert.deepEqual(finishText({ kind: 'scan', status: 'done', result: { added: 1, errors: 2 } } as TaskInfo),
      { text: 'Scan complete: added 1 photo, errors in 2 files', warn: true })
    for (const category of categories) {
      for (const label of [category.label, category.group, ...category.items.flatMap(item => [item.title, ...item.keywords])]) {
        assert.doesNotMatch(uiLabel(label), /\p{Script=Han}/u, label)
      }
    }
    assert.equal(groups.value[0].title, 'Taken around this time')
    assert.equal(groups.value[0].items[0].label, name)
    assert.equal(groups.value[0].items[0].c, choice)
    assert.equal(suggestion.value.meta, '2 min earlier')
    assert.equal(suggestion.value.name, name)
    assert.equal(lightLabel({ name, count: 1 }), '下一张 · 1 photo')
    assert.equal(photoCountText(0), '0 photos')
    assert.equal(trashLabel(1234), 'Trash, 1,234 photos')
    assert.equal(filterLabel(1), 'Filter, 1 active')
    assert.equal(monthTitle(null), 'Unknown date')
    assert.equal(monthTitle('2026-01-01'), 'January 2026')
    assert.equal(monthName('12'), 'Dec')
    assert.equal(dayNumber('31'), '31')
    assert.deepEqual(timeSpan('2025-12-31T23:59:00', '2026-01-01T00:05:00'), { start: 'Dec 31 23:59', end: '–Jan 1 00:05' })
    assert.deepEqual(timeSpan('2026-01-01T00:05:00', '2026-01-01T00:25:00'), { start: 'Jan 1 00:05', end: '–00:25' })
    const photos = [{ id: 'demo', dateTaken: '2026-01-01T00:05:00' }] as Photo[]
    const days = groupPhotosByDate(photos)[0].months[0].days
    assert.equal(summaryText(days, 'month'), '1 day · 1 photo')
    assert.equal(formatExposureProgram('Aperture-priority AE'), 'Aperture-priority AE')
    assert.equal(formatWhiteBalance('Auto', 5200), 'Auto · 5200K')
    assert.equal(placeFailure('保存失败', new Error('{"error":"已有同名的常用地点"}')), 'Save failed: A favorite with this name already exists')
    assert.equal(placeFailure('搜索失败', '搜索内容不能超过 60 个字符'), 'Search failed: Search must be at most 60 characters')
    assert.equal(placeFailure('读取失败', 'Demo 服务'), 'Could not load data: Demo 服务')
    root.lang = 'zh-CN'
    changed()
    assert.equal(button.value, '保存方式')
    assert.equal(groups.value[0].title, '同时段拍摄')
    assert.equal(suggestion.value.meta, '前 2 分钟')
    assert.equal(summaryText(days, 'month'), '拍摄 1 天 · 1 张')
    assert.equal(formatExposureProgram('Aperture-priority AE'), '光圈优先')
    assert.equal(formatWhiteBalance('Auto', 5200), '自动 · 5200K')
    assert.equal(mode.value, '关闭')
    assert.equal(mini.value, '迷你缩略图')
    assert.equal(reason.value, '3 天里有 2 天有照片，共 1 张成片')
    assert.equal(slot.value, '清晨')
    assert.equal(DIM_LABELS.folder, '文件夹')
    assert.equal(filesText(plan.counts), '1 个 JPG、1 个 RAW 将放入 Windows 回收站')
    assert.equal(date.value, '2025 年 12 月 31 日–2026 年 1 月 1 日')
  } finally {
    root.lang = 'zh-CN'
    changed()
    stop()
    if (previous) globalThis.MutationObserver = previous
    else Reflect.deleteProperty(globalThis, 'MutationObserver')
  }
  assert.equal(disconnected, true)
})

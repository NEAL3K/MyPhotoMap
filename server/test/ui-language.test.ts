import assert from 'node:assert/strict'
import test from 'node:test'
import { computed } from 'vue'
import { albumMoveTitle, coverResetLabel, dayNumber, filterLabel, isEnglish, monthName, observeLanguage, photoCountText, trashLabel, ui, uiLabel } from '../../web/src/composables/uiText'
import { monthTitle, placeFailure, timeSpan } from '../../web/src/components/gallery/place/placeText'
import { nameChoice, pickerGroups, suggestionChoice } from '../../web/src/utils/placesApi'
import { lightLabel } from '../../web/src/utils/nightLights'
import { formatExposureProgram, formatWhiteBalance } from '../../web/src/utils/shootingInfo'
import { summaryText } from '../../web/src/components/gallery/sidebarStats'
import { groupPhotosByDate } from '../../web/src/utils/groupPhotosByDate'
import { DIM_LABELS, filterSignature, formatDateChip, formatFocalChip, formatNameChip, formatPlaceChip, formatSlotChip } from '../../web/src/utils/filterSummary'
import { parseFocalDraft } from '../../web/src/utils/focalRanges'
import { applySearchSuggestion, buildSearchCandidates, matchSearchSuggestions } from '../../web/src/utils/gallerySearch'
import { placeGroupLabel } from '../../web/src/utils/placeSelection'
import { useTempHome } from './helpers'
import { UNKNOWN_DAY } from '../../web/src/utils/albumFilter'
import { computeZeroAdvice, dimValueLabel } from '../../web/src/utils/galleryZeroAdvice'
import type { AlbumFacetsResult } from '../../web/src/utils/suggestionsApi'
import { groupAlbumClusters } from '../../web/src/utils/albumDays'
import { NO_RESIDENCE, suggestionReason } from '../../web/src/utils/suggestionsApi'
import { categories } from '../../web/src/components/settings/registry'
import { filesText, deletion } from '../../web/src/utils/trashFiles'
import { displayError } from '../../web/src/locales/errors'
import { decodeFilterQuery, encodeFilterQuery, InvalidPlaceScopeError, readGalleryFilter } from '../../web/src/utils/galleryFilterUrl'
import { cancelCopy, finishText, type TaskInfo } from '../../web/src/composables/tasks'
import { FEATURE_LABELS } from '../../web/src/components/library/graphWires'
import { cleanupNote } from '../../web/src/components/library/cleanupNotes'
import { PREVIEW_MODE_COPY } from '../../web/src/components/library/libraryCachePlan'
import { formatLastScan, type LibrarySettingsState } from '../../web/src/components/library/types'
import type { Photo } from '../../web/src/stores/photos'

function withLanguage(run: (root: HTMLElement, changed: () => void) => void) {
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
    run(root, changed)
  } finally {
    root.lang = 'zh-CN'
    changed()
    stop()
    if (previous) globalThis.MutationObserver = previous
    else Reflect.deleteProperty(globalThis, 'MutationObserver')
  }
  assert.equal(disconnected, true)
}

test('焦段切换语言只改摘要和错误文案，已选范围、草稿与链接不变', () => {
  withLanguage((root, changed) => {
    const query = { frange: ['200..250', '400..600'] }
    const filter = decodeFilterQuery(query)
    const signature = filterSignature(filter)
    const chip = computed(() => formatFocalChip(filter))
    const band = computed(() => formatFocalChip({ focalBands: ['wide', 'tele'] }))
    const draft = [{ min: '２５０', max: '3.' }]
    const result = parseFocalDraft(draft)
    assert.ok('error' in result)
    const error = computed(() => ui(result.error, result.limit ?? ''))
    assert.equal(chip.value, '200–250、400–600mm')
    assert.equal(error.value, '请输入 0 到 10000 的整数')
    root.lang = 'en'
    changed()
    assert.equal(chip.value, '200–250, 400–600mm')
    assert.equal(band.value, 'Wide, Telephoto')
    assert.equal(error.value, 'Enter a whole number from 0 to 10000')
    assert.deepEqual(draft, [{ min: '２５０', max: '3.' }])
    assert.equal(filterSignature(filter), signature)
    assert.deepEqual(encodeFilterQuery(filter), query)
    root.lang = 'zh-CN'
    changed()
    assert.equal(chip.value, '200–250、400–600mm')
    assert.equal(band.value, '广角、长焦')
  })
})

test('切换网页语言时已打开的界面更新，地名和选择不改写', () => {
  withLanguage((root, changed) => {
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
    assert.equal(coverResetLabel(), '恢复自动')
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
    assert.equal(displayError('数据库已更换或正在重置，请重新选择图库'), 'The database has changed or is being reset. Select the library again.')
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
    assert.equal(displayError('目标相册已删除'), 'Destination album deleted')
    assert.equal(displayError('相册收纳条件已更改'), 'Album criteria changed')
    assert.equal(displayError('相册里保存的筛选条件已损坏'), 'The saved album criteria are corrupted.')
    assert.equal(displayError('移动记录不完整'), 'Incomplete move record')
    assert.equal(displayError('移动记录不完整，无法撤销这次移动'), 'Incomplete move record. Cannot undo this move.')
    assert.equal(ui('恢复按条件收录'), 'Apply album criteria')
    assert.equal(ui('仅清除移出记录'), 'Clear removal only')
    assert.equal(albumMoveTitle('精选'), 'Moved to “精选”')
    assert.equal(ui('移到「{0}」', '精选'), 'Move to “精选”')
    assert.equal(ui('撤销 {0} 张', 1), 'Undo for 1 photo')
    assert.equal(ui('已撤销 {0} 张，跳过 {1} 张。', 2, 1), 'Undone for 2 photos. Skipped 1 photo.')
    assert.equal(ui('只撤回「{0}」。「{1}」后来又被加入或移出过相册。', 'sea-04', 'sea-05'), 'Only “sea-04” will be restored. “sea-05” was added to or removed from an album later.')
    assert.equal(ui('跳过 {0} 张', 1), '1 photo will be skipped')
    assert.equal(ui('跳过 {0} 张', 2), '2 photos will be skipped')
    assert.equal(ui('{0} 本相册', 1), '1 album')
    assert.equal(ui('{0} 本相册', 2), '2 albums')
    assert.equal(ui('散页 {0} 张', 2), '2 loose photos')
    assert.equal(ui('不属于任何相册的成片 · {0} 张', 1), 'Edited photos outside albums · 1 photo')
    assert.equal(coverResetLabel(), 'Restore automatic cover')
    assert.equal(ui('恢复自动'), 'Restore automatic name')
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
    assert.equal(placeFailure('确认失败', new Error('照片不存在')), 'Confirmation failed: Photo not found')
    assert.equal(placeFailure('撤销失败', '照片的地点已修改，无法撤销'), 'Undo failed: The photo’s location changed and this edit can no longer be undone.')
    assert.equal(displayError('地点组的照片编号无效'), 'Invalid photo IDs in the place group filter')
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
    assert.equal(albumMoveTitle('精选'), '移到「精选」')
    assert.equal(displayError('相册里保存的筛选条件已损坏'), '相册里保存的筛选条件已损坏')
    assert.equal(ui('移到「{0}」', '精选'), '移到「精选」')
    assert.equal(ui('撤销 {0} 张', 1), '撤销 1 张')
    assert.equal(ui('已撤销 {0} 张，跳过 {1} 张。', 2, 1), '已撤销 2 张，跳过 1 张。')
    assert.equal(ui('只撤回「{0}」。「{1}」后来又被加入或移出过相册。', 'sea-04', 'sea-05'), '只撤回「sea-04」。「sea-05」后来又被加入或移出过相册。')
    assert.equal(ui('{0} 本相册', 1), '1 本相册')
    assert.equal(ui('散页 {0} 张', 2), '散页 2 张')
  })
})

test('地点组筛选与新建相册只翻译无名组，按编号保留同名地名和选中的照片', async (t) => {
  const home = useTempHome()
  t.after(home.cleanup)
  const { prepareDB, getDB } = await import('../src/db')
  const { computeAlbumFacets } = await import('../src/services/albumFacets')
  const { createAlbum, listAlbumPhotos, previewFilter } = await import('../src/services/albums')
  prepareDB()
  const db = getDB()
  const group = db.prepare('INSERT INTO place_groups (id, lat, lng, anchorLat, anchorLng, overrideName) VALUES (?, 0, 0, 0, 0, ?)')
  const photo = db.prepare('INSERT INTO photos (id, storageKey, placeGroupId) VALUES (?, ?, ?)')
  // 3 与无名组同名，4 的真实名称恰好等于自身编号的兜底文字。
  for (const [id, name] of [[2, null], [3, '地点组 #2'], [4, '地点组 #4']] as const) {
    group.run(id, name)
    photo.run('sample' + id, 'sample' + id + '.jpg', id)
  }
  const facets = computeAlbumFacets({})
  const stale = computeAlbumFacets({ placeGroupIds: [9] })
  assert.equal(facets.placeGroups.find((g) => g.id === 2)?.label, '地点组 #2')
  assert.equal(facets.placeGroups.find((g) => g.id === 2)?.unnamed, true)
  assert.equal(facets.placeGroups.find((g) => g.id === 3)?.unnamed, undefined)
  const filter = { placeGroupIds: [2, 3] }
  const labels = computed(() => [...facets.placeGroups].sort((a, b) => a.id - b.id).map(placeGroupLabel))
  const chip = computed(() => formatPlaceChip(filter, facets))
  const candidates = computed(() => buildSearchCandidates(facets))
  const advice = computed(() => computeZeroAdvice({ placeGroupIds: [9] }, stale))
  const scoped = { ...filter, placeGroupScopes: { 2: { exclude: ['sample2'] }, 3: ['sample3'] } }
  const url = encodeFilterQuery(scoped)
  const invalid = readGalleryFilter({ ...url, pgs: String(url.pgs).slice(0, -1) })
  assert.ok(invalid instanceof InvalidPlaceScopeError)
  const warning = computed(() => displayError(invalid.message))
  const counts = computed(() => photoCountText(computeAlbumFacets(decodeFilterQuery(url)).total))
  const none = { ...filter, placeGroupScopes: { ...scoped.placeGroupScopes, 3: ['other'] } }
  const empty = computeAlbumFacets(none)
  assert.equal(empty.total, 0)
  const staleNames = computed(() => computeZeroAdvice(none, empty))
  const chinese = ['地点组 #2', '地点组 #2', '地点组 #4']
  withLanguage((root, changed) => {
    assert.deepEqual(labels.value, chinese)
    assert.equal(counts.value, '1 张')
    assert.equal(warning.value, '网址中的地点组收录范围无效。请打开完整网址或清空条件。')
    assert.equal(chip.value, '地点组 #2')
    root.lang = 'en'
    changed()
    assert.equal(counts.value, '1 photo')
    assert.equal(warning.value, 'This URL has an invalid place group filter. Open the full URL or clear the filters.')
    assert.equal(staleNames.value.kind === 'stale' && staleNames.value.namesText, '“Place group #2”, “地点组 #2”')
    const saved = createAlbum({ name: '地点组 #2', filter: decodeFilterQuery(url) })
    assert.deepEqual(saved.filter, scoped)
    assert.equal(saved.name, '地点组 #2')
    assert.deepEqual(listAlbumPhotos(saved.id).photos.map(p => p.id), ['sample3'])
    assert.deepEqual(labels.value, ['Place group #2', '地点组 #2', '地点组 #4'])
    assert.equal(chip.value, 'Place group #2, 地点组 #2')
    assert.equal(placeGroupLabel({ id: 2, label: '地点组 #2' }), '地点组 #2') // 旧接口
    assert.equal(advice.value.kind === 'stale' && advice.value.namesText, '“Place group #9”')
    for (const [id, label] of [[2, 'Place group #2'], [3, '地点组 #2']] as const) {
      const matches = matchSearchSuggestions(label, candidates.value, {}).filter((item) => item.kind === '地点组')
      assert.deepEqual(matches.map((item) => item.label), [label])
      const selected = applySearchSuggestion({}, matches[0], facets)
      assert.deepEqual(selected, { placeGroupIds: [id] })
      assert.equal(formatPlaceChip(selected, computeAlbumFacets(selected)), label)
      assert.deepEqual(previewFilter({ filter: selected }).sample.map((p) => p.id), ['sample' + id])
      const album = createAlbum({ name: '相册 ' + id, filter: selected })
      assert.deepEqual(album.filter, selected)
      assert.deepEqual(listAlbumPhotos(album.id).photos.map((p) => p.id), ['sample' + id])
    }
    root.lang = 'zh-CN'
    changed()
    assert.deepEqual(labels.value, chinese)
    assert.equal(chip.value, '地点组 #2')
    assert.equal(advice.value.kind === 'stale' && advice.value.namesText, '「地点组 #9」')
    assert.equal(counts.value, '1 张')
    assert.equal(warning.value, invalid.message)
    assert.deepEqual(decodeFilterQuery(url), scoped)
    assert.deepEqual(filter.placeGroupIds, [2, 3])
  })
})

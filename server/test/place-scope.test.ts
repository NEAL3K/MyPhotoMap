import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { formatCenter, parseCenter } from '../../web/src/components/gallery/place/coordinates'
import { changeText, placeDraft, planGroupSave, defaultPicked, findSegment, photoLabels, photoAfterSave, planRestore, planSave, resumeSelection, visibleSegments } from '../../web/src/components/gallery/placeScope'

const p = (id: string, locationName: string | null, own = false) => ({ id, locationName, placeOverride: own ? locationName : null })
const ids = (...x: string[]) => new Set(x)

test('中心的显示保留五位，粘贴坐标保留精度、识别经纬顺序和非法范围', () => {
  const point = { lat: -12.12345678, lng: 135.98765432 }
  assert.equal(formatCenter(point), '-12.12346, 135.98765')
  for (const value of ['-12.12345678，135.98765432', '135.98765432, -12.12345678', '  -12.12345678 135.98765432 ']) {
    assert.deepEqual(parseCenter(value), point)
  }
  assert.deepEqual(parseCenter('0, 0'), { lat: 0, lng: 0 })
  assert.deepEqual(parseCenter('90, -180'), { lat: 90, lng: -180 })
  for (const value of ['91, 100', '1, -181', '-190,8', '30,', '1,2,3']) assert.equal(parseCenter(value), 'invalid')
  assert.equal(parseCenter('湖心公园'), null)
})

test('从查看器打开只勾那一张；从菜单打开、换到别的组时全部勾上', () => {
  const photos = [{ id: 'a' }, { id: 'b' }]
  assert.deepEqual(defaultPicked(photos, 'b'), ids('b'))
  assert.deepEqual(defaultPicked(photos, null), ids('a', 'b'))
  assert.deepEqual(defaultPicked(photos, 'z'), ids('a', 'b'))
})

test('43 张只勾一张，保存、恢复自动地名和撤销后继续改名仍只改它，查看位置独立', () => {
  const photos = Array.from({ length: 43 }, (_, i) => p(String(i), '山谷'))
  for (const list of [photos, [...photos].reverse()]) {
    const { picked, viewed } = resumeSelection(list, { photoIds: ['31'], viewed: '17' })
    assert.equal(viewed, '17')
    assert.deepEqual(planRestore(list.map(photo => ({ ...photo, placeOverride: '山谷' })), picked, null), { ids: ['31'] })
    assert.deepEqual(planSave(list, picked, '松林'), { ids: ['31'] })
  }
})

test('手写名合并到已有行只勾移入的照片，原来看的照片离开时先看勾选的那张', () => {
  const row = [{ id: 'a' }, { id: 'b' }]
  assert.deepEqual(resumeSelection(row, { photoIds: ['b', 'c'], viewed: 'c' }), { picked: ids('b'), viewed: 'b' })
  assert.deepEqual(resumeSelection(row, { photoIds: ['c'], viewed: 'a' }), { picked: ids(), viewed: 'a' })
})

test('勾选范围只由所选照片决定，混合手动名也能全部修改，浏览不会误保存', () => {
  const photos = [p('a', '湖心', true), p('b', '别名', true), p('c', '湖边')]
  assert.deepEqual(planSave(photos, ids('a', 'b'), null), { blocked: '先选择地点' })
  assert.deepEqual(planSave(photos, ids(), '湖心'), { blocked: '先勾选照片' })
  assert.deepEqual(planSave(photos, ids('a'), '湖心'), { blocked: '地名没有变化' })
  assert.deepEqual(planSave(photos, ids('a', 'b'), '新名'), { ids: ['a', 'b'] })
  assert.deepEqual(planSave(photos, ids('a', 'b', 'c'), '湖边'), { ids: ['a', 'b', 'c'] })
  assert.deepEqual(planSave(photos.slice(0, 2), ids('a', 'b'), '湖心'), { ids: ['a', 'b'] })
})

test('同名照片标记相同，缩略图只显示和左栏不同的地名', () => {
  const photos = [
    { ...p('a', '台阶', true), handName: '台阶' },
    { ...p('b', '台阶'), handName: '台阶' },
    { ...p('c', '家'), placeSource: 'favorite' },
    p('d', '湖边'),
  ]
  assert.deepEqual(photos.map(photoLabels(photos, '台阶')), [
    { named: true, different: false }, { named: true, different: false },
    { named: true, different: true }, { named: false, different: true },
  ])
  assert.equal(photoLabels(photos, '家')(photos[2]).different, false)
})

test('恢复自动地名同时支持单张和组名，范围不包括未勾选照片', () => {
  const mixed = [p('a', '台阶', true), { ...p('b', '湖心'), handName: '湖心' }, p('c', '湖边')]
  assert.deepEqual(planRestore(mixed, ids('a', 'b'), '湖心'), { ids: ['a', 'b'] })
  assert.deepEqual(planRestore(mixed, ids('a', 'b', 'c'), null), { ids: ['a', 'b', 'c'] })
  assert.deepEqual(planRestore(mixed, ids('b'), '湖心'), { ids: ['b'] })
  assert.equal(planRestore(mixed, ids('c'), '湖心'), null)
  assert.equal(planRestore([], ids(), null), null)
})

const seg = (suggested: boolean, ...photoIds: string[]) => ({ photos: photoIds.map((id) => ({ id })), suggestions: suggested ? [1] : [] })
const list = [seg(true, 'a', 'b'), seg(false, 'c'), seg(true, 'd')]

test('只看有推荐的：指定照片所在的组始终列出来', () => {
  assert.deepEqual(visibleSegments(list, true, null), [list[0], list[2]])
  assert.deepEqual(visibleSegments(list, true, 'c'), list)
  assert.deepEqual(visibleSegments(list, false, null), list)
  assert.equal(findSegment(list, 'b'), list[0])
  assert.equal(findSegment(list, null), null)
})

test('保存后：没勾的还在就留在这一组，否则去下一组，最后一组去上一组', () => {
  assert.equal(photoAfterSave(list, list[0], ids('a')), 'b')
  assert.equal(photoAfterSave(list, list[0], ids('a', 'b')), 'c')
  assert.equal(photoAfterSave(list, list[2], ids('d')), 'c')
  assert.equal(photoAfterSave([list[0]], list[0], ids('a', 'b')), null)
})

test('地点页初始化时，GPX 筛选器首次读取候选照片前已创建轨迹引用', () => {
  const source = readFileSync(new URL('../../web/src/components/gallery/gpx/GpxPane.vue', import.meta.url), 'utf8')
  // useFilterFields 注册监听时就会求值，即使还没切到 GPX 标签。
  const watchAt = source.search(/\buseFilterFields\s*\(/)
  assert.ok(watchAt >= 0)
  assert.match(source.slice(0, watchAt), /\bconst\s+track\s*=/)
})

test('勾选只改变应用范围，输入地名、选择新名字或移动图钉才改变草稿', () => {
  // 两个面板都只把地名、图钉、输入框交给草稿判断，防止把勾选或翻页写回比较条件。
  for (const pane of ['GroupNamePane', 'PlaceFillPane']) {
    const source = readFileSync(new URL(`../../web/src/components/gallery/place/${pane}.vue`, import.meta.url), 'utf8')
    const state = source.split('const state =')[1].split(/\r?\n\r?\n/)[0]
    assert.match(state, /placeDraft\(/)
    assert.doesNotMatch(state, /picked|stage\.value/)
    assert.match(source, /isDirty: [^,]*state\(\) !== initial/)
  }
  for (const point of [null, { lat: 30, lng: 120 }]) {
    const initial = placeDraft('湖边', point)
    assert.equal(placeDraft('湖边', point, '  '), initial)
    assert.notEqual(placeDraft('湖边', point, '公园'), initial)
    assert.notEqual(placeDraft('新名', point), initial)
    assert.notEqual(placeDraft('湖边', { lat: 31, lng: 121 }), initial)
  }
})

test('保存方式决定是否提交新坐标，只改地名时仍检查地名和勾选范围', () => {
  const photos = [p('a', '湖边'), p('b', '湖边')]
  const point = { lat: 30, lng: 120 }
  assert.deepEqual(planGroupSave(photos, ids('b'), '桥', point, false), { point })
  assert.deepEqual(planGroupSave(photos, ids('b'), '桥', point, true), { ids: ['b'] })
  assert.deepEqual(planGroupSave(photos, ids('b'), null, point, true), { blocked: '先选择地点' })
  assert.deepEqual(planGroupSave(photos, ids(), '桥', point, false), { blocked: '先勾选照片' })
  assert.deepEqual(planGroupSave(photos, ids('a'), '桥', null, false), { ids: ['a'] })
})

test('照片组的地名、坐标修改标记', () => {
  for (const en of [false, true]) {
    assert.deepEqual([changeText(false, true, en), changeText(true, false, en), changeText(true, true, en), changeText(false, false, en)],
      en ? ['Name edited', 'Coordinates edited', 'Coordinates and name', ''] : ['改过地名', '改过坐标', '坐标与地名', ''])
  }
})

test('撤掉与撤销保留具体操作和已知原因，未知异常只显示操作', async () => {
  const { fillRestore, restoreFailure } = await import('../../web/src/components/gallery/place/restoreText')
  const { placeActionFailure, placeFailure } = await import('../../web/src/components/gallery/place/placeText')
  const before = fillRestore(['a'], { name: '小溪', lat: null, lng: null })
  const moved = new Error(JSON.stringify({ error: '照片已不在原地点组', extra: 'SECRET' }))
  assert.equal(restoreFailure(before, false, moved), '撤掉手填地名失败：照片已不在原地点组')
  assert.equal(restoreFailure(before, true, moved), 'Could not remove manual name: The photo is no longer in this place group')
  assert.equal(restoreFailure(before, true, '这张照片没有地点组（没有坐标）'), 'Could not remove manual name: This photo has no coordinates or place group')
  assert.equal(placeFailure('撤销失败', moved), '撤销失败：照片已不在原地点组')
  assert.equal(placeActionFailure('Undo failed', new Error('地点组不存在'), true), 'Undo failed: Place group not found')
  for (const raw of ['照片不存在 SECRET', '{"error":"SECRET"}', 'https://example.invalid/SECRET', '__proto__']) {
    assert.equal(restoreFailure(before, false, new Error(raw)), '撤掉手填地名失败')
    assert.equal(placeFailure('撤销失败', raw), '撤销失败')
  }
})

test('地点操作行紧邻保存，错误与撤掉修改的警告只在有内容时出现在上方', async () => {
  const { ui, englishLabel } = await import('../../web/src/composables/uiText')
  const { fillRestore, restoreButton } = await import('../../web/src/components/gallery/place/restoreText')
  const { lastLookupError } = await import('../../web/src/components/gallery/place/placeText')
  const { createSSRApp } = await import('vue')
  const { renderToString } = await import('vue/server-renderer')
  const { parse } = await import('vue/compiler-sfc')
  const template = (name: string) => parse(readFileSync(new URL(`../../web/src/components/gallery/place/${name}.vue`, import.meta.url), 'utf8')).descriptor.template!.content
  // 只渲染地点窗口的按钮区，使用两个组件的实际模板，不加载地图。
  const footer = (name: string) => template(name).match(/<SaveButton\b[\s\S]*?<\/SaveButton>/)![0]
  async function render(message: string, dirty?: boolean, en = false, fill = false, point = false) {
    const before = fillRestore(['a'], { name: '保存', lat: point ? 1 : null, lng: point ? 2 : null }, true)
    const translate = en ? englishLabel : ui
    const app = createSSRApp({
      template: footer(fill ? 'PlaceFillPane' : 'GroupNamePane'),
      setup: () => ({
        ui: translate, message, point, error: message, warning: '', picked: new Set(['a']), nameOnly: !point, refresh() {},
        moved: null, saving: false, blocked: '', nameOnlyMode: false, busy: '', querying: false,
        action: dirty === undefined ? null : restoreButton(before, dirty, en), save() {}, resetPicked() {},
      }),
    })
    app.component('SaveButton', {
      template: template('SaveButton'),
      props: ['error', 'split', 'saving', 'blocked', 'nameOnly', 'action', 'restoreBlocked'],
      setup: () => ({ ui: translate, label: translate('保存') }),
    })
    app.component('RowMenu', { render: () => null })
    app.directive('tooltip', {})
    return (await renderToString(app)).replace(/<!--[\s\S]*?-->/g, '')
  }
  const empty = await render('')
  assert.doesNotMatch(empty, /pe-hint|pe-restore-warning|撤掉手填地名/)
  assert.match(empty, /重新获取候选<\/button>\s*<\/div>\s*<div class="pe-save-row/)
  const normal = await render('', false)
  assert.doesNotMatch(normal, /pe-hint|pe-restore-warning/)
  assert.match(normal, /撤掉手填地名<\/button>\s*<\/div>\s*<div class="pe-save-row/)
  const full = await render('上次获取失败', true)
  assert.match(full, /role="alert"[^>]*>上次获取失败[\s\S]*将放弃未保存的修改[\s\S]*重新获取候选[\s\S]*撤掉手填地名[\s\S]*pe-save-row/)
  const error = lastLookupError({ incomplete: true, geocodeFailure: 'google.month' }, true)
  const english = await render(error, true, true)
  assert.match(english, /Last lookup failed: Google Places monthly quota exhausted[\s\S]*Unsaved changes will be lost[\s\S]*Refresh places[\s\S]*Remove manual name[\s\S]*>Save<\/button>/)
  assert.doesNotMatch(english, /\p{Script=Han}/u)
  const unplaced = await render('', undefined, false, true)
  assert.doesNotMatch(unplaced, /pe-foot|pe-restore-warning|pe-err/)
  const nameOnly = await render('', false, false, true)
  assert.doesNotMatch(nameOnly, /重新获取候选|pe-restore-warning/)
  assert.match(nameOnly, /撤掉手填地名<\/button>\s*<\/div>\s*<div class="pe-save-row/)
  const viewer = await render(error, true, true, true, true)
  assert.match(viewer, /role="alert"[^>]*>Last lookup failed[^<]*<\/p>\s*<div class="pe-foot">\s*<span class="pe-restore-warning">No location will remain · Unsaved changes will be lost<\/span>[\s\S]*Refresh places[\s\S]*Remove manual name and location<\/button>\s*<\/div>\s*<div class="pe-save-row/)
  assert.doesNotMatch(viewer, /\p{Script=Han}/u)
})

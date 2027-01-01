import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { it } from 'node:test'
import { compile, createSSRApp, h } from 'vue'
import { parse } from 'vue/compiler-sfc'
import { renderToString } from 'vue/server-renderer'
import { formatRange } from '../../web/src/utils/albumsApi'
import { ui } from '../../web/src/composables/uiText'

// 渲染墙上实际的模板。相纸、菜单等子组件只留外壳，避免依赖浏览器与网络。
const wall = readFileSync(new URL('../../web/src/pages/AlbumWall.vue', import.meta.url), 'utf8')
const render = compile(parse(wall).descriptor.template!.content)

async function wallCards(description: string | null, emptyDescription: string | null, loose: { photoCount: number, previewPhotoIds: string[] } | null = null) {
  const album = {
    id: 1, name: '春游', dateFrom: '2025-03-01', dateTo: '2025-03-01', description,
    photoCount: 12, editedCount: 3, topCities: [{ city: '云城', count: 12 }],
  }
  const empty = { id: 2, name: '夏日', photoCount: 0, description: emptyDescription }
  const app = createSSRApp({
    render,
    components: {
      AlbumPageShell: (_, { slots }) => slots.default?.(),
      RouterLink: (props, { slots }) => h('a', { href: props.to, 'aria-label': props['aria-label'] }, slots.default?.()),
      AlbumCardDescription: Object.assign(({ text }: { text: string | null }) => h('p', text), { props: ['text', 'name'] }),
      AlbumReader: () => null,
      AlbumStack: () => null,
      AlbumActions: () => null,
      AlbumCreateDialog: () => null,
      SuggestionsDrawer: () => null,
    },
    setup: () => ({
      ui, formatRange, loaded: true, error: '', summary: '', wallReady: false, albums: [album, empty], sug: {}, sugOpen: false, suggestTip: '建议',
      createOpen: false, toast: null, loose, shown: [album, empty], emptyAlbums: [empty],
      yearGroups: [{ key: '2025', label: '2025', albums: [album] }],
      thumbs: () => [], enterAttrs: () => ({}), enterOf: () => undefined,
      onDeleted: () => {}, onSplit: () => {}, readingAlbum: undefined,
    }),
  })
  // 说明不挂悬停提示，页面上只剩「建议」按钮那一个。
  const tips: unknown[] = []
  app.directive('wall-thumbs', {})
  app.directive('tooltip', { getSSRProps: ({ value }) => { tips.push(value); return {} } })
  const html = await renderToString(app)
  assert.deepEqual(tips, ['建议'])
  // 每张卡片只有一条进相册的链接，说明和「全文」不放在链接里面。
  const cards = html.split(/(?=<div class="card )/).slice(1)
  const links = cards.map(card => Array.from(card.matchAll(/<a\b([^>]*)>(.*?)<\/a>/gs), ([, attrs, body]) =>
    [attrs.match(/href="(.*?)"/)![1], attrs.match(/aria-label="(.*?)"/)![1], body]))
  assert.deepEqual(links, [[['/albums/1', '春游', '']], [['/albums/2', '夏日', '']], ...(loose ? [[['/albums/loose', '散页', '']]] : [])])
  return cards.map(card => card.match(/<div class="txt">(.*?)<\/div>/s)![1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
}

it('相册墙的普通相册与空相册显示纯文本说明，保留日期，不再拼接城市和张数', async () => {
  const text = '湖边\nDawn & <b>风</b>'
  const escaped = '湖边 Dawn &amp; &lt;b&gt;风&lt;/b&gt;'
  const long = 'abcde'.repeat(100)
  assert.deepEqual(await wallCards(text, long), [`春游 2025.03.01 ${escaped}`, `夏日 ${long}`])
  assert.deepEqual(await wallCards(long, text), [`春游 2025.03.01 ${long}`, `夏日 ${escaped}`])
})

it('相册墙的说明为空或仅有空白时不显示替代文字', async () => {
  for (const blank of [null, '', ' \t\n ']) {
    assert.deepEqual(await wallCards(blank, blank), ['春游 2025.03.01', '夏日'])
  }
})

it('散页卡片和相册卡片一样，用铺满卡片的链接进入，键盘聚焦时有同样的提示', async () => {
  assert.equal((await wallCards(null, null, { photoCount: 5, previewPhotoIds: [] }))[2], '散页 不属于任何相册的成片 · 5 张')
})

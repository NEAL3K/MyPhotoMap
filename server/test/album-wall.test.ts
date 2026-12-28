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

async function cardText(description: string | null, emptyDescription: string | null) {
  const album = {
    id: 1, name: '春游', dateFrom: '2025-03-01', dateTo: '2025-03-01', description,
    photoCount: 12, editedCount: 3, topCities: [{ city: '云城', count: 12 }],
  }
  const empty = { id: 2, name: '夏日', photoCount: 0, description: emptyDescription }
  const app = createSSRApp({
    render,
    components: {
      AlbumPageShell: (_, { slots }) => slots.default?.(),
      RouterLink: (_, { slots }) => h('a', slots.default?.()),
      AlbumStack: () => null,
      AlbumActions: () => null,
      AlbumCreateDialog: () => null,
      SuggestionsDrawer: () => null,
    },
    setup: () => ({
      ui, formatRange, loaded: true, error: '', summary: '', sug: {}, sugOpen: false, suggestTip: '',
      createOpen: false, toast: null, loose: null, shown: [album, empty], emptyAlbums: [empty],
      yearGroups: [{ key: '2025', label: '2025', albums: [album] }],
      thumbs: () => [], enterAttrs: () => ({}), enterOf: () => undefined,
      onDeleted: () => {}, onSplit: () => {},
    }),
  })
  // 两类卡片都要将未截断的原文交给溢出提示，文字或宽度变化后重新检查。
  const tips: unknown[] = []
  app.directive('tooltip', {
    getSSRProps({ modifiers, value }) {
      if (modifiers.overflow && modifiers.live) tips.push(value)
      return {}
    },
  })
  const html = await renderToString(app)
  assert.deepEqual(tips, [description, emptyDescription])
  return Array.from(html.matchAll(/<a\b[^>]*>(.*?)<\/a>/gs), ([, body]) =>
    body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
}

it('相册墙的普通相册与空相册显示纯文本说明，保留日期，不再拼接城市和张数', async () => {
  const text = '湖边\nDawn & <b>风</b>'
  const escaped = '湖边 Dawn &amp; &lt;b&gt;风&lt;/b&gt;'
  const long = 'abcde'.repeat(100)
  assert.deepEqual(await cardText(text, long), [`春游 2025.03.01 ${escaped}`, `夏日 ${long}`])
  assert.deepEqual(await cardText(long, text), [`春游 2025.03.01 ${long}`, `夏日 ${escaped}`])
})

it('相册墙的说明为空或仅有空白时不显示替代文字', async () => {
  for (const blank of [null, '', ' \t\n ']) {
    assert.deepEqual(await cardText(blank, blank), ['春游 2025.03.01', '夏日'])
  }
})

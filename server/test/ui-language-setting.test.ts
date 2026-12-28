import assert from 'node:assert/strict'
import test from 'node:test'
import { englishLabel, isEnglish, languageSetting, observeLanguage, setLanguageSetting, ui } from '../../web/src/composables/uiText'

test('界面语言按页面默认值启动，明确选择后只在跟随系统时响应语言变化', (t) => {
  const navigator = { language: 'en-US', languages: ['en-US'] }
  let saved: string | null = null
  let blocked = false
  const view = Object.assign(new EventTarget(), {
    navigator,
    localStorage: {
      getItem(key: string) {
        if (blocked) throw new Error('disabled')
        return key === 'ui-language' ? saved : null
      },
      setItem(key: string, value: string) {
        if (blocked) throw new Error('disabled')
        if (key === 'ui-language') saved = value
      },
    },
  })
  function change(...languages: string[]) {
    navigator.languages = languages
    navigator.language = languages[0] ?? ''
    view.dispatchEvent(new Event('languagechange'))
  }
  let changed!: () => void
  class Observer {
    constructor(callback: () => void) { changed = callback }
    observe() {}
    disconnect() {}
  }
  let stop: (() => void) | undefined
  for (const [key, value] of Object.entries({ window: view, MutationObserver: Observer })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      stop?.()
      stop = undefined
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  const root = { lang: 'zh-CN' } as HTMLElement
  function start(lang: string) {
    stop?.()
    root.lang = lang
    stop = observeLanguage(root)
  }
  start('zh-CN')
  assert.equal(languageSetting.value, 'zh')
  assert.equal(ui('界面语言'), '界面语言')
  assert.equal(englishLabel('界面语言'), 'Interface language')
  change('en-AU')
  assert.equal(isEnglish.value, false)
  root.lang = 'en-GB'
  changed()
  assert.equal(isEnglish.value, true)
  assert.equal(saved, null)

  // 即使点击当前高亮的语言，也应在下一次打开时保留该选择。
  setLanguageSetting('en')
  assert.equal(saved, 'en')
  start('zh-CN')
  change('zh-Hant-TW')
  assert.equal(ui('界面语言'), 'Interface language')
  root.lang = 'zh-CN'
  changed()
  assert.equal(root.lang, 'en')
  setLanguageSetting('system')
  assert.equal(root.lang, 'zh-CN')
  assert.equal(saved, 'system')
  change('fr-CA', 'EN-gb')
  assert.equal(root.lang, 'en')
  start('zh-CN')
  assert.equal(languageSetting.value, 'system')
  assert.equal(isEnglish.value, true)
  change('zh-Hans-CN', 'en-US')
  assert.equal(isEnglish.value, false)
  change('en-!')
  assert.equal(isEnglish.value, false)
  change('en-AU')
  assert.equal(isEnglish.value, true)
  change('de-DE')
  assert.equal(isEnglish.value, false)
  navigator.languages = []
  navigator.language = 'en-CA'
  view.dispatchEvent(new Event('languagechange'))
  assert.equal(isEnglish.value, true)
  stop?.()
  change('zh')
  assert.equal(isEnglish.value, true)

  saved = 'en-!'
  start('zh-CN')
  assert.equal(languageSetting.value, 'zh')
  start('en-AU')
  assert.equal(languageSetting.value, 'en')
  assert.equal(root.lang, 'en-AU')
  setLanguageSetting('zh')
  change('en-US')
  assert.equal(saved, 'zh')
  assert.equal(root.lang, 'zh-CN')
  start('en')
  assert.equal(isEnglish.value, false)
  blocked = true
  start('en')
  assert.equal(isEnglish.value, true)
  setLanguageSetting('system')
  change('zh-HK')
  assert.equal(isEnglish.value, false)
  setLanguageSetting('en')
  assert.equal(root.lang, 'en')
  assert.equal(saved, 'zh')
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {
  DAY_NIGHT_STORAGE_KEY, SYSTEM_DARK_QUERY, dayNightBootScript, parseSetting, resolveDayNight,
} from '../../web/src/utils/dayNight'

test('三个选项 × 系统深 / 浅', () => {
  assert.equal(resolveDayNight('system', true), 'dark')
  assert.equal(resolveDayNight('system', false), 'light')
  // 固定选项不受系统影响
  assert.equal(resolveDayNight('light', true), 'light')
  assert.equal(resolveDayNight('light', false), 'light')
  assert.equal(resolveDayNight('dark', true), 'dark')
  assert.equal(resolveDayNight('dark', false), 'dark')
})

test('没保存过或认不出的值是跟随系统，明确保存过的保留', () => {
  assert.equal(parseSetting(null), 'system')
  assert.equal(parseSetting('system'), 'system')
  assert.equal(parseSetting('x'), 'system')
  assert.equal(parseSetting('light'), 'light')
  assert.equal(parseSetting('dark'), 'dark')
})

test('首屏脚本与页面运行时判断一致', () => {
  const boot = (saved: string | null, systemDark: boolean, broken: { storage?: boolean; media?: boolean } = {}) => {
    const classes = new Set<string>()
    vm.runInNewContext(dayNightBootScript(), {
      localStorage: {
        getItem: (k: string) => {
          if (broken.storage) throw new Error('denied')
          return k === DAY_NIGHT_STORAGE_KEY ? saved : null
        },
      },
      matchMedia: (q: string) => {
        if (broken.media) throw new Error('unsupported')
        return { matches: q === SYSTEM_DARK_QUERY && systemDark }
      },
      document: { documentElement: { classList: { add: (c: string) => classes.add(c) } } },
    })
    return classes.has('dark') ? 'dark' : 'light'
  }
  for (const saved of [null, 'system', 'x', 'light', 'dark']) {
    for (const systemDark of [true, false]) {
      assert.equal(boot(saved, systemDark), resolveDayNight(parseSetting(saved), systemDark), `${saved} ${systemDark}`)
    }
  }
  assert.equal(boot('light', true, { storage: true }), 'dark')
  // 读不到系统设置时用日间
  assert.equal(boot(null, true, { media: true }), 'light')
})

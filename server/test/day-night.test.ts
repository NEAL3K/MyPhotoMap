import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {
  DAY_NIGHT_STORAGE_KEY, dayNightBootScript, modeAt, msUntilNextSwitch, parseSetting,
} from '../../web/src/utils/dayNight'

const at = (h: number, m = 0, s = 0) => new Date(2026, 11, 22, h, m, s)

test('自动：9:00～18:00 日间，其余夜间', () => {
  assert.equal(modeAt('auto', at(8, 59, 59)), 'dark')
  assert.equal(modeAt('auto', at(9)), 'light')
  assert.equal(modeAt('auto', at(17, 59, 59)), 'light')
  assert.equal(modeAt('auto', at(18)), 'dark')
  assert.equal(modeAt('auto', at(0)), 'dark')
})

test('固定日间 / 夜间不随时间变', () => {
  assert.equal(modeAt('light', at(23)), 'light')
  assert.equal(modeAt('dark', at(12)), 'dark')
})

test('没保存过或认不出的值是自动，明确保存过的保留', () => {
  assert.equal(parseSetting(null), 'auto')
  assert.equal(parseSetting('auto'), 'auto')
  assert.equal(parseSetting('x'), 'auto')
  assert.equal(parseSetting('light'), 'light')
  assert.equal(parseSetting('dark'), 'dark')
})

test('下一次切换的时间', () => {
  assert.equal(msUntilNextSwitch(at(8, 59)), 60_000)
  assert.equal(msUntilNextSwitch(at(9)), 9 * 3600_000)
  assert.equal(msUntilNextSwitch(at(17, 59)), 60_000)
  assert.equal(msUntilNextSwitch(at(18)), 15 * 3600_000)
})

test('首屏脚本与页面运行时判断一致', () => {
  const boot = (saved: string | null, now: Date, storageBroken = false) => {
    const classes = new Set<string>()
    vm.runInNewContext(dayNightBootScript(), {
      localStorage: {
        getItem: (k: string) => {
          if (storageBroken) throw new Error('denied')
          return k === DAY_NIGHT_STORAGE_KEY ? saved : null
        },
      },
      Date: class { getHours() { return now.getHours() } },
      document: { documentElement: { classList: { add: (c: string) => classes.add(c) } } },
    })
    return classes.has('dark') ? 'dark' : 'light'
  }
  for (const saved of [null, 'auto', 'light', 'dark']) {
    for (const now of [at(8, 59), at(9), at(17, 59), at(18)]) {
      assert.equal(boot(saved, now), modeAt(parseSetting(saved), now), `${saved} ${now.getHours()}`)
    }
  }
  assert.equal(boot('light', at(23), true), 'dark')
})

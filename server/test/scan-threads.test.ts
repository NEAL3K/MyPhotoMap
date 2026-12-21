import assert from 'node:assert/strict'
import test from 'node:test'
import { useTempHome } from './helpers'

test('扫描线程数持久化、默认物理核心数与边界钳制', async () => {
  const home = useTempHome()
  try {
    const { prepareDB, getSetting } = await import('../src/db')
    const { getCpuThreadInfo, getScanThreads, setScanThreads, clampScanThreads } = await import(
      '../src/services/librarySettings'
    )

    prepareDB()

    const cpu = getCpuThreadInfo()
    assert.ok(cpu.logicalCores >= 1)
    assert.ok(cpu.physicalCores >= 1)
    assert.equal(cpu.maxThreads, cpu.logicalCores)
    assert.equal(cpu.defaultThreads, cpu.physicalCores)

    // 未保存时默认返回物理核心数
    assert.equal(getScanThreads(), cpu.defaultThreads)

    // 边界钳制
    assert.equal(clampScanThreads(0, 16), 1)
    assert.equal(clampScanThreads(-5, 16), 1)
    assert.equal(clampScanThreads(99, 16), 16)
    assert.equal(clampScanThreads(3.6, 16), 4)

    // 持久化保存与重新读取
    const target = Math.min(cpu.maxThreads, Math.max(1, cpu.defaultThreads === 1 ? 1 : 2))
    const saved = setScanThreads(target)
    assert.equal(saved, target)
    assert.equal(getSetting('scanThreadCount'), String(target))
    assert.equal(getScanThreads(), target)

    // 越界保存会被钳制到 [1, maxThreads]
    assert.equal(setScanThreads(9999), cpu.maxThreads)
    assert.equal(getScanThreads(), cpu.maxThreads)
    assert.equal(setScanThreads(0), 1)
    assert.equal(getScanThreads(), 1)
  } finally {
    home.cleanup()
  }
})

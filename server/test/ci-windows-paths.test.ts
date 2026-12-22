import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

test('按系统区分的测试文件都列在 Windows 工作流的触发名单里', () => {
  const workflow = fs.readFileSync(new URL('../../.github/workflows/test-windows.yml', import.meta.url), 'utf8')
  // 改成每次都跑（没有 paths 名单）时不用检查
  if (!/^\s+paths:\s*$/m.test(workflow)) return
  // 和工作流里挑文件的条件一致
  const missing = fs
    .readdirSync(new URL('.', import.meta.url))
    .filter((f) => f.endsWith('.test.ts'))
    .filter((f) => /process\.platform [!=]== 'win32'/.test(fs.readFileSync(new URL(f, import.meta.url), 'utf8')))
    .filter((f) => !workflow.includes(`- 'server/test/${f}'`))
  assert.deepEqual(missing, [], '把这些文件加进 .github/workflows/test-windows.yml 的 paths')
})

import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parse } from 'vue/compiler-sfc'
import { translations } from '../../web/src/composables/uiText'

const han = /\p{Script=Han}/u

test('英文词条完整保留动态参数，数量格式按已有参数选单复数', () => {
  function slots(text: string) {
    const keys = new Set<string>()
    const rest = text.replace(/\{(\d+)(?::(?:month|[^{}|]+\|[^{}|]+))?\}/g, (_, i) => {
      keys.add(i)
      return ''
    })
    assert.doesNotMatch(rest, /[{}]/, text)
    return keys
  }

  for (const [zh, en] of Object.entries(translations)) {
    assert.ok(en.trim(), zh)
    assert.doesNotMatch(en, han, zh)
    assert.deepEqual(slots(en), slots(zh), zh)
  }
})

type Template = NonNullable<ReturnType<typeof parse>['descriptor']['template']>
type Children = NonNullable<Template['ast']>['children']

test('Vue 模板的静态正文和属性（含占位符、读屏提示）不能漏接语言分支', () => {
  const root = fileURLToPath(new URL('../../web/src/', import.meta.url))
  const errors: string[] = []

  // 只检查静态节点，不把表达式里的词条、数据字段或注释当成漏译。
  function visit(nodes: Children, file: string) {
    let englishBranch = false
    for (const node of nodes) {
      if (node.type === 2 && han.test(node.content)) errors.push(file + ':' + node.loc.start.line + ' ' + node.content)
      if (node.type !== 1) continue
      let chineseOnly = false
      let startsEnglish = false
      let otherwise = false
      for (const prop of node.props) {
        if (prop.type === 6) {
          if (prop.name === 'lang' && prop.value?.content === 'zh') chineseOnly = true
          if (prop.value && han.test(prop.value.content)) errors.push(file + ':' + prop.loc.start.line + ' ' + prop.name)
        } else {
          if (prop.name === 'if' && prop.exp?.loc.source === 'isEnglish') startsEnglish = true
          if (prop.name === 'else-if' || prop.name === 'else') otherwise = true
        }
      }
      // 画廊摘要和热力图有独立的英文排版，后续 else-if / else 只在中文渲染。
      englishBranch = startsEnglish || (otherwise && englishBranch)
      if (!chineseOnly && !(otherwise && englishBranch)) visit(node.children, file)
    }
  }

  for (const file of readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.vue')) continue
    const parsed = parse(readFileSync(join(root, file), 'utf8'), { filename: file })
    assert.deepEqual(parsed.errors, [], file)
    const ast = parsed.descriptor.template?.ast
    if (ast) visit(ast.children, file)
  }
  assert.deepEqual(errors, [])
})

test('移除图库和重置数据库的确认框说明会丢掉星级和标签，和成片标记写在一起', () => {
  const lost = Object.entries(translations).filter(([zh]) => /手动填写的地名/.test(zh) && /成片标记/.test(zh))
  assert.equal(lost.length, 3)
  for (const [zh, en] of lost) {
    assert.match(zh, /星级/)
    assert.match(en, /ratings/)
    assert.match(zh, /标签/)
    assert.match(en, /tags/)
  }
})

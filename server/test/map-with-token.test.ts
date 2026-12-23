import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createRenderer, nextTick, ref } from 'vue'
import { useMapWithToken } from '../../web/src/composables/useMapWithToken'

// 不需要真的页面：挂载组件只为了让生命周期和 watch 照常运行
const { createApp } = createRenderer<object, object>({
  createElement: () => ({}), createText: () => ({}), createComment: () => ({}),
  insert() {}, remove() {}, setText() {}, setElementText() {}, patchProp() {},
  parentNode: () => null, nextSibling: () => null,
})

/** 与 mapboxToken.ts 一样：整个应用共用一份密钥，读到后先写 token 再写 loaded */
function setup(initial?: string) {
  const token = ref(initial ?? '')
  const loaded = ref(initial !== undefined)
  let reads = 0
  let finish!: () => void
  const source = {
    token,
    loaded,
    loadMapboxToken: () => {
      reads++
      return new Promise<string>((resolve) => { finish = () => resolve(token.value) })
    },
  }
  const events: string[] = []
  const mount = (name = '') => {
    let live = false
    const app = createApp({
      setup() {
        useMapWithToken(
          source,
          (t) => {
            assert.equal(live, false, '旧地图还没销毁就创建了新的')
            live = true
            events.push(`${name}创建 ${t}`)
          },
          () => {
            if (live) events.push(`${name}销毁`)
            live = false
          },
        )
        return () => null
      },
    })
    app.mount({})
    return () => app.unmount()
  }
  const arrive = async (t: string) => {
    token.value = t
    loaded.value = true
    finish()
    await settle()
  }
  const settle = async () => {
    await nextTick()
    await new Promise((r) => setImmediate(r))
  }
  return { token, events, mount, arrive, settle, reads: () => reads }
}

describe('地图跟着密钥创建和销毁', () => {
  it('第一次读到密钥只创建一次', async () => {
    const s = setup()
    s.mount()
    assert.deepEqual(s.events, [])
    await s.arrive('a')
    assert.deepEqual(s.events, ['创建 a'])
    assert.equal(s.reads(), 1)
  })

  it('密钥已经读过：挂载时直接创建一次，不再去读', async () => {
    const s = setup('a')
    s.mount()
    await s.settle()
    assert.deepEqual(s.events, ['创建 a'])
    assert.equal(s.reads(), 0)
  })

  it('没有密钥时不创建；填入、更换、清除各走一步', async () => {
    const s = setup()
    s.mount()
    await s.arrive('')
    assert.deepEqual(s.events, [])
    for (const t of ['a', 'b', '']) {
      s.token.value = t
      await s.settle()
    }
    assert.deepEqual(s.events, ['创建 a', '销毁', '创建 b', '销毁'])
  })

  it('读密钥途中离开：离开的页面不创建，接着打开的页面只创建一次', async () => {
    const s = setup()
    const leave = s.mount('足迹')
    leave()
    s.mount('画廊')
    await s.arrive('a')
    assert.deepEqual(s.events, ['画廊创建 a'])
  })

  it('密钥刚到、还没来得及创建就离开：不创建', async () => {
    const s = setup()
    const leave = s.mount()
    s.token.value = 'a'
    leave()
    await s.settle()
    assert.deepEqual(s.events, [])
  })

  it('创建后离开会销毁，之后换密钥也不再创建', async () => {
    const s = setup('a')
    s.mount()()
    s.token.value = 'b'
    await s.settle()
    assert.deepEqual(s.events, ['创建 a', '销毁'])
  })
})

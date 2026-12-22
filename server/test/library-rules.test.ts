import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { folderDisplayName as serverName } from '../src/utils/folderPath'
import { folderDisplayName as webName } from '../../web/src/utils/folderPath'
import { libraryName } from '../../web/src/utils/libraryName'
import { formatBytes, formatLimitMb, formatPhotoFileSize, formatSize } from '../../web/src/utils/fileSize'
import { kindState } from '../../web/src/components/library/libraryCachePlan'

describe('图库 / 文件夹显示名：前后端两份一致', () => {
  const cases: [string, string][] = [
    ['C:/Users/a/Pictures', 'Pictures'],
    ['D:/照片/2024 冬', '2024 冬'],
    ['D:/', 'D:/'],
    ['/', '/'],
    ['/home/a/photos', 'photos'],
    ['//nas/share', 'share'],
    ['//nas/share/sub/', 'sub'],
    ['C:\\Users\\a\\Pictures\\', 'Pictures'],
    ['', ''],
  ]
  it('同一组路径结果相同', () => {
    for (const [input, expected] of cases) {
      assert.equal(serverName(input), expected, input)
      assert.equal(webName(input), expected, input)
      assert.equal(libraryName(input), expected, input)
    }
  })
})

describe('文件大小写法', () => {
  const MB = 1024 * 1024
  it('缓存大小用 B / KB / MB / GB，任务和原图合计一律 MB 起', () => {
    assert.equal(formatBytes(500), '500 B')
    assert.equal(formatBytes(1536), '1.5 KB')
    assert.equal(formatSize(512 * 1024), '0.5 MB')
    assert.equal(formatSize(1023.5 * MB), '1023.5 MB')
    assert.equal(formatSize(1536 * MB), '1.5 GB')
    assert.equal(formatBytes(1536 * MB), '1.5 GB')
  })
  it('查看器的单张照片大小保留两位小数', () => {
    assert.equal(formatPhotoFileSize(undefined), '')
    assert.equal(formatPhotoFileSize(0), '')
    assert.equal(formatPhotoFileSize(900), '900 B')
    assert.equal(formatPhotoFileSize(2048), '2.0 KB')
    assert.equal(formatPhotoFileSize(12.345 * MB), '12.35 MB')
  })
  it('缓存上限', () => {
    assert.deepEqual([256, 1024, 1536, 5120].map(formatLimitMb), ['256 MB', '1 GB', '1.5 GB', '5 GB'])
  })
})

describe('一类缓存的状态', () => {
  it('没统计完优先，其次缺口，再次补不了', () => {
    assert.equal(kindState({ counting: true, fill: 0, blocked: 0 }), 'counting')
    assert.equal(kindState({ fill: 2, blocked: 1 }), 'gap')
    assert.equal(kindState({ fill: 0, blocked: 1 }), 'blocked')
    assert.equal(kindState({ fill: 0, blocked: 0 }), 'done')
  })
})

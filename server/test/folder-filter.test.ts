import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { useTempHome } from './helpers'

const home = useTempHome()

describe('文件夹路径规范化与目录边界匹配', () => {
  it('正确规范化分隔符、尾斜杠、根目录与 UNC 路径', async () => {
    const { normalizeFolderPath, isPhotoInFolder, folderCompareKey } = await import('../src/utils/folderPath')

    assert.equal(normalizeFolderPath('D:\\照片\\2025京都\\'), 'D:/照片/2025京都')
    assert.equal(normalizeFolderPath('D:/照片//2025京都///'), 'D:/照片/2025京都')
    assert.equal(normalizeFolderPath('C:\\'), 'C:/')
    assert.equal(normalizeFolderPath('C:'), 'C:/')
    assert.equal(normalizeFolderPath('/'), '/')
    assert.equal(normalizeFolderPath('/Users/test/Photos/'), '/Users/test/Photos')
    assert.equal(normalizeFolderPath('\\\\nas\\photos\\2025\\'), '//nas/photos/2025')
    assert.equal(normalizeFolderPath('   '), '')

    // 目录边界匹配：2025京都 不匹配 2025京都之旅，也不匹配同名文件
    assert.equal(isPhotoInFolder('D:/照片/2025京都/a.jpg', 'D:\\照片\\2025京都'), true)
    assert.equal(isPhotoInFolder('D:/照片/2025京都/成片/b.jpg', 'D:\\照片\\2025京都'), true)
    assert.equal(isPhotoInFolder('D:/照片/2025京都之旅/c.jpg', 'D:\\照片\\2025京都'), false)
    assert.equal(isPhotoInFolder('D:/照片/2025京都.jpg', 'D:\\照片\\2025京都'), false)

    // Windows 路径忽略大小写与斜杠差异
    assert.equal(isPhotoInFolder('D:/Photos/Kyoto/IMG_1.JPG', 'd:\\photos\\kyoto\\'), true)
    assert.equal(folderCompareKey('D:\\Photos\\Kyoto'), folderCompareKey('d:/photos/kyoto/'))
    assert.equal(isPhotoInFolder('//NAS/Photos/2025/a.jpg', '\\\\nas\\photos\\2025'), true)

    // POSIX 路径区分大小写
    assert.equal(isPhotoInFolder('/Users/Neo/Photos/a.jpg', '/Users/Neo/Photos'), true)
    assert.equal(isPhotoInFolder('/Users/Neo/photos/a.jpg', '/Users/Neo/Photos'), false)
    assert.notEqual(folderCompareKey('/Users/Neo/Photos'), folderCompareKey('/Users/Neo/photos'))

    // 根目录匹配
    assert.equal(isPhotoInFolder('C:/a.jpg', 'C:/'), true)
    assert.equal(isPhotoInFolder('C:/sub/a.jpg', 'C:\\'), true)
    assert.equal(isPhotoInFolder('D:/a.jpg', 'C:/'), false)
    assert.equal(isPhotoInFolder('/a.jpg', '/'), true)
  })
})

describe('PhotoFilter.folders 查询、分面、预览与相册成员规则', () => {
  before(async () => {
    const { prepareDB, getDB } = await import('../src/db')
    prepareDB()
    const ins = getDB().prepare(`INSERT INTO photos
      (id, scanRoot, storageKey, dateTaken, country, city, isEdited, width, height, aspectRatio, thumbnailUrl, miniThumbnailUrl, exif)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)

    // Windows 图库：包含目录边界近似名、多层子目录、盘符大小写差异
    ins.run('f1', 'D:/照片', 'D:/照片/2025京都/a.jpg', '2025-11-01T02:00:00.000Z', '日本', '京都', 1, 4000, 3000, 4 / 3, '/thumb/f1.webp', '/mini/f1.webp',
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', OffsetTimeOriginal: '+09:00' }))
    ins.run('f2', 'D:/照片', 'D:/照片/2025京都/成片/b.jpg', '2025-11-02T02:00:00.000Z', '日本', '京都', 1, 3000, 4000, 0.75, '/thumb/f2.webp', '/mini/f2.webp',
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', OffsetTimeOriginal: '+09:00' }))
    ins.run('f3', 'd:\\照片\\', 'D:/照片/2025京都/RAW/未修/c.jpg', '2025-11-02T03:00:00.000Z', '日本', '京都', 0, 4000, 3000, 4 / 3, '/thumb/f3.webp', null,
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', OffsetTimeOriginal: '+09:00' }))
    // 边界干扰目录：2025京都之旅
    ins.run('f4', 'D:/照片', 'D:/照片/2025京都之旅/d.jpg', '2025-11-03T02:00:00.000Z', '日本', '大阪', 1, 4000, 3000, 4 / 3, '/thumb/f4.webp', null,
      JSON.stringify({ Make: 'Apple', Model: 'iPhone 16 Pro', OffsetTimeOriginal: '+09:00' }))
    // 直属图库根目录的照片
    ins.run('f5', 'D:/照片', 'D:/照片/cover.jpg', '2025-10-01T02:00:00.000Z', '中国', '上海', 0, 2000, 2000, 1, '/thumb/f5.webp', null,
      JSON.stringify({ Make: 'Apple', Model: 'iPhone 16 Pro', OffsetTimeOriginal: '+08:00' }))

    // 另一图库（POSIX，区分大小写）
    ins.run('p1', '/Volumes/SSD/Trips', '/Volumes/SSD/Trips/2026/Tokyo/x.jpg', '2026-07-04T09:00:00.000Z', '日本', '东京', 1, 4000, 3000, 4 / 3, '/thumb/p1.webp', null,
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', OffsetTimeOriginal: '+09:00' }))
    ins.run('p2', '/Volumes/SSD/Trips', '/Volumes/SSD/Trips/2026/tokyo/y.jpg', '2026-07-04T10:00:00.000Z', '日本', '东京', 0, 4000, 3000, 4 / 3, '/thumb/p2.webp', null,
      JSON.stringify({ Make: 'SONY', Model: 'ILCE-7CM2', OffsetTimeOriginal: '+09:00' }))

    // 旧数据（无 scanRoot）
    ins.run('l1', null, 'E:/旧库/旅行/z.jpg', '2024-05-01T02:00:00.000Z', '中国', '北京', 1, 4000, 3000, 4 / 3, '/thumb/l1.webp', null,
      JSON.stringify({ Make: 'Canon', Model: 'EOS R5', OffsetTimeOriginal: '+08:00' }))
  })

  after(() => home.cleanup())

  it('validateFilter 规范化并按 Windows 大小写规则去重 folders', async () => {
    const { validateFilter } = await import('../src/services/photoFilter')
    const f = validateFilter({
      folders: ['D:\\照片\\2025京都\\', 'd:/照片/2025京都', '/Volumes/SSD/Trips/2026/Tokyo', '/Volumes/SSD/Trips/2026/tokyo'],
    })
    assert.deepEqual(f.folders, ['D:/照片/2025京都', '/Volumes/SSD/Trips/2026/Tokyo', '/Volumes/SSD/Trips/2026/tokyo'])
    assert.throws(() => validateFilter({ folders: ['   '] }), /空路径/)
    assert.throws(() => validateFilter({ folders: [123] }), /字符串/)
  })

  it('边界匹配、大小写规则、多文件夹 OR 与其他条件组合均正确', async () => {
    const { queryPhotos } = await import('../src/services/photoQuery')
    const { validateFilter } = await import('../src/services/photoFilter')
    const ids = (raw: unknown) => queryPhotos(validateFilter(raw)).photos.map((p) => p.id).sort()

    // 含子目录，不误匹配 2025京都之旅
    assert.deepEqual(ids({ folders: ['D:\\照片\\2025京都'] }), ['f1', 'f2', 'f3'])
    // Windows 忽略大小写
    assert.deepEqual(ids({ folders: ['d:/照片/2025京都/raw'] }), ['f3'])
    // POSIX 区分大小写
    assert.deepEqual(ids({ folders: ['/Volumes/SSD/Trips/2026/Tokyo'] }), ['p1'])
    assert.deepEqual(ids({ folders: ['/Volumes/SSD/Trips/2026/tokyo'] }), ['p2'])
    // 多个文件夹 OR
    assert.deepEqual(ids({ folders: ['D:/照片/2025京都/成片', 'D:/照片/2025京都之旅'] }), ['f2', 'f4'])
    // 与其他条件 AND：成片 / 构图 / 日期 / 国家
    assert.deepEqual(ids({ folders: ['D:/照片/2025京都'], edited: true }), ['f1', 'f2'])
    assert.deepEqual(ids({ folders: ['D:/照片/2025京都'], orientations: ['portrait'] }), ['f2'])
    assert.deepEqual(ids({ folders: ['D:/照片'], dateFrom: '2025-11-02', dateTo: '2025-11-02' }), ['f2', 'f3'])
    assert.deepEqual(ids({ folders: ['D:/照片', '/Volumes/SSD/Trips'], countries: ['中国'] }), ['f5'])
  })

  it('getLibraryFolderTree 从数据库聚合多级目录与照片数（含子目录合计）', async () => {
    const { getLibraryFolderTree } = await import('../src/services/folderTree')
    const { libraries } = getLibraryFolderTree()

    // 有 scanRoot 的按名称排在前面，无 scanRoot 的排最后
    assert.equal(libraries.length, 3)
    assert.equal(libraries[2].root, null)
    assert.equal(libraries[2].name, '未归属图库')
    assert.equal(libraries[2].count, 1)

    const winLib = libraries.find((l) => l.root === 'D:/照片')!
    assert.ok(winLib)
    assert.equal(winLib.count, 5) // f1..f5（d:\照片\ 已合并进 D:/照片）
    assert.equal(winLib.directCount, 1) // f5
    const kyoto = winLib.children.find((c) => c.name === '2025京都')!
    assert.equal(kyoto.path, 'D:/照片/2025京都')
    assert.equal(kyoto.count, 3)
    assert.equal(kyoto.directCount, 1)
    assert.equal(kyoto.children.find((c) => c.name === 'RAW')!.count, 1)
    assert.equal(kyoto.children.find((c) => c.name === 'RAW')!.children[0].name, '未修')

    const trip = winLib.children.find((c) => c.name === '2025京都之旅')!
    assert.equal(trip.count, 1)
  })

  it('分面计数与预览分页支持 folders（排除自身条件、zeroHint 指向文件夹）', async () => {
    const { computeAlbumFacets } = await import('../src/services/albumFacets')
    const { previewFilter, previewFilterPage } = await import('../src/services/albums')

    // 仅选 2025京都：total=3，edited=2；folders 树排除自身条件，所以 2025京都之旅 仍有 1 张
    const facets = computeAlbumFacets({ folders: ['D:/照片/2025京都'] })
    assert.equal(facets.total, 3)
    assert.equal(facets.editedCount, 2)
    const winLib = facets.folders.find((l) => l.root === 'D:/照片')!
    assert.equal(winLib.children.find((c) => c.name === '2025京都之旅')!.count, 1)

    // 叠加 edited=true：排除文件夹自身时，成片在 D:/照片 下只剩 f1, f2, f4（共 3 张）
    const facetsEdited = computeAlbumFacets({ folders: ['D:/照片/2025京都'], edited: true })
    assert.equal(facetsEdited.total, 2)
    const winEdited = facetsEdited.folders.find((l) => l.root === 'D:/照片')!
    assert.equal(winEdited.count, 3)
    assert.equal(winEdited.directCount, 0)

    // 零匹配诊断：2025京都/RAW（1 张非成片）+ edited=true => 0 张；去掉文件夹有 5 张成片，去掉成片只有 1 张
    const zero = computeAlbumFacets({ folders: ['D:/照片/2025京都/RAW'], edited: true })
    assert.equal(zero.total, 0)
    assert.equal(zero.zeroHint?.dim, 'folder')
    assert.equal(zero.zeroHint?.label, '文件夹')
    assert.equal(zero.zeroHint?.count, 5)

    // previewFilter 与 previewFilterPage
    const prev = previewFilter({ filter: { folders: ['D:/照片/2025京都'] }, limit: 2 })
    assert.equal(prev.total, 3)
    assert.equal(prev.editedCount, 2)
    const page1 = previewFilterPage({ filter: { folders: ['D:/照片/2025京都'] }, limit: 2, offset: 0 })
    const page2 = previewFilterPage({ filter: { folders: ['D:/照片/2025京都'] }, limit: 2, offset: 2 })
    assert.deepEqual([...page1.photos, ...page2.photos].map((p) => p.id), ['f1', 'f2', 'f3'])
  })

  it('补扫进文件夹的新照片自动归入，手动加入与移出优先', async () => {
    const { getDB } = await import('../src/db')
    const { createAlbum, listAlbumPhotos, addPhotos, removePhotos } = await import('../src/services/albums')

    const album = createAlbum({ name: '2025京都', filter: { folders: ['D:\\照片\\2025京都'] } })
    assert.deepEqual(listAlbumPhotos(album.id).photos.map((p) => p.id), ['f1', 'f2', 'f3'])

    // 手动移出 f2，手动加入不在该目录的 f4
    removePhotos(album.id, { ids: ['f2'] })
    addPhotos(album.id, { ids: ['f4'] })
    assert.deepEqual(listAlbumPhotos(album.id).photos.map((p) => p.id), ['f1', 'f3', 'f4'])

    // 模拟补扫进入子目录的新照片 f_new
    getDB().prepare(`INSERT INTO photos (id, scanRoot, storageKey, dateTaken, isEdited) VALUES (?, ?, ?, ?, ?)`).run(
      'f_new', 'D:/照片', 'D:/照片/2025京都/新增/n.jpg', '2025-11-04T02:00:00.000Z', 0,
    )
    const afterRescan = listAlbumPhotos(album.id).photos
    assert.deepEqual(afterRescan.map((p) => p.id), ['f1', 'f3', 'f4', 'f_new'])
    assert.equal(afterRescan.find((p) => p.id === 'f4')!.source, 'manual')
    assert.equal(afterRescan.find((p) => p.id === 'f_new')!.source, 'filter')
  })

  it('CLI 支持 --folder、--filter-json 与 help --json 同步', async () => {
    // @ts-expect-error 命令行模块是 .mjs
    const { buildFilter } = await import('../cli/lib/filters.mjs')
    // @ts-expect-error 命令行模块是 .mjs
    const { describeFilter } = await import('../cli/lib/format.mjs')
    // @ts-expect-error 命令行模块是 .mjs
    const { helpJson } = await import('../cli/lib/help.mjs')

    assert.deepEqual(buildFilter({ folder: ['D:\\照片\\2025京都', 'E:\\备份'] }), { folders: ['D:\\照片\\2025京都', 'E:\\备份'] })
    assert.deepEqual(buildFilter({ 'filter-json': JSON.stringify({ folders: ['D:/A'] }) }), { folders: ['D:/A'] })
    assert.match(describeFilter({ folders: ['D:/照片/2025京都'] }), /文件夹 D:\/照片\/2025京都/)

    const help = helpJson('0.1.0')
    assert.ok(help.filterOptions.some((o: { flag: string; repeatable?: boolean }) => o.flag === '--folder' && o.repeatable))
    const jsonOpt = help.filterOptions.find((o: { flag: string; description: string }) => o.flag === '--filter-json')
    assert.ok(jsonOpt.description.includes('folders'))
  })
})

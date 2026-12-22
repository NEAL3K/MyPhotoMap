import assert from 'node:assert/strict'
import { tagDate } from '../src/services/captureTime'
import { test } from 'node:test'
import { ExifDateTime } from 'exiftool-vendored'
import {
  buildExif,
  buildSequenceSignals,
  normalizeGroupedTags,
  parseShootingInfo,
} from '../src/services/exif'

test('标准 EXIF 字段（ExifIFD / IFD0）优先于 Sony MakerNote 同名字段', () => {
  const raw = {
    'IFD0:Make': 'SONY',
    'IFD0:Model': 'ILCE-7RM6',
    'IFD0:Orientation': 8,
    'IFD0:Software': 'ILCE-7RM6 v1.01',
    'ExifIFD:FocalLength': '200.0 mm',
    'ExifIFD:FocalLengthIn35mmFormat': '200 mm',
    'ExifIFD:ExposureTime': '1/200',
    'ExifIFD:FNumber': 4,
    'ExifIFD:ISO': 640,
    'ExifIFD:ExposureProgram': 'Aperture-priority AE',
    'ExifIFD:ExposureMode': 'Auto',
    'ExifIFD:ExposureCompensation': 0,
    'ExifIFD:MeteringMode': 'Multi-segment',
    'ExifIFD:Flash': 'Off, Did not fire',
    'ExifIFD:WhiteBalance': 'Auto',
    'ExifIFD:LensModel': 'FE 70-200mm F2.8 GM OSS II',
    // 模拟损坏或旧版 ExifTool 错位的 MakerNote 同名字段（出现在 ExifIFD 之后）
    'Sony:FocalLength': '0.2 mm',
    'Sony:ExposureTime': '1/11',
    'Sony:ExposureProgram': 'Unknown (107)',
    'Sony:ExposureMode': 'Manual',
    'Sony:WhiteBalance': 'Unknown (99)',
    'Sony:MeteringMode': 'Spot',
    'Sony:Orientation': 1,
    'Sony:Model': 'BROKEN',
    'Sony:Software': 'BROKEN',
  }

  const tags = normalizeGroupedTags(raw)
  assert.equal(tags.FocalLength, '200.0 mm')
  assert.equal(tags.FocalLengthIn35mmFormat, '200 mm')
  assert.equal(tags.ExposureTime, '1/200')
  assert.equal(tags.FNumber, 4)
  assert.equal(tags.ISO, 640)
  assert.equal(tags.ExposureProgram, 'Aperture-priority AE')
  assert.equal(tags.ExposureMode, 'Auto')
  assert.equal(tags.ExposureCompensation, 0)
  assert.equal(tags.MeteringMode, 'Multi-segment')
  assert.equal(tags.Flash, 'Off, Did not fire')
  assert.equal(tags.WhiteBalance, 'Auto')
  assert.equal(tags.Orientation, 8)
  assert.equal(tags.Model, 'ILCE-7RM6')
  assert.equal(tags.Software, 'ILCE-7RM6 v1.01')
})

test('时间字段保留 MWG / Composite:SubSec* 的亚秒和时区，GPS 保留 Composite 正负号', () => {
  const exifDto = ExifDateTime.fromEXIF('2026:07:10 10:45:55')!
  const mwgDto = ExifDateTime.fromEXIF('2026:07:10 10:45:55.318+08:00')!
  const raw = {
    'ExifIFD:DateTimeOriginal': exifDto,
    'MWG:DateTimeOriginal': mwgDto,
    'IFD0:ModifyDate': ExifDateTime.fromEXIF('2026:07:10 18:50:32')!,
    'Composite:SubSecModifyDate': ExifDateTime.fromEXIF('2026:07:10 18:50:32.123+08:00')!,
    'GPS:GPSLatitude': 33.856784,
    'GPS:GPSLongitude': 151.215297,
    'Composite:GPSLatitude': -33.856784,
    'Composite:GPSLongitude': 151.215297,
  }

  const tags = normalizeGroupedTags(raw)
  assert.equal(tags.DateTimeOriginal, mwgDto)
  assert.equal(tags.DateTimeOriginal.millisecond, 318)
  assert.equal(tags.DateTimeOriginal.tzoffsetMinutes, 480)
  assert.equal(tags.ModifyDate.millisecond, 123)
  assert.equal(tags.GPSLatitude, -33.856784)
  assert.equal(tags.GPSLongitude, 151.215297)
})

test('WhiteBalance：ExifIFD 为 Manual 时保留 Sony 具体预设，为 Auto 时不被 MakerNote 覆盖', () => {
  const manualWithDaylight = normalizeGroupedTags({
    'ExifIFD:WhiteBalance': 'Manual',
    'Sony:WhiteBalance': 'Daylight',
  })
  assert.equal(manualWithDaylight.WhiteBalance, 'Daylight')

  const manualWithUnknown = normalizeGroupedTags({
    'ExifIFD:WhiteBalance': 'Manual',
    'Sony:WhiteBalance': 'Unknown (99)',
  })
  assert.equal(manualWithUnknown.WhiteBalance, 'Manual')

  const autoWithDaylight = normalizeGroupedTags({
    'ExifIFD:WhiteBalance': 'Auto',
    'Sony:WhiteBalance': 'Daylight',
  })
  assert.equal(autoWithDaylight.WhiteBalance, 'Auto')
})

test('MakerNote 独有字段（CreativeStyle / ReleaseMode2 / ShutterCount / FocusDistance2 / MeteringMode2）正常保留', () => {
  const raw = {
    'ExifIFD:MeteringMode': 'Multi-segment',
    'Sony:MeteringMode2': 'Spot (large)',
    'Sony:CreativeStyle': 'FL3',
    'Sony:ReleaseMode': 'Normal',
    'Sony:ReleaseMode2': 'Normal',
    'Sony:SequenceNumber': 'Single',
    'Sony:ShutterCount': 5567,
    'Sony:FocusPosition2': 219,
    'Sony:ImageStabilization': 'On',
    'Composite:FocusDistance2': '82.66 m',
  }

  const tags = normalizeGroupedTags(raw)
  const info = parseShootingInfo(tags)
  const seq = buildSequenceSignals(tags)

  assert.equal(info.CreativeStyle, 'FL3')
  assert.equal(info.MeteringMode, 'Spot (large)')
  assert.equal(info.FocusDistance, 82.66)
  assert.equal(info.Stabilization, true)
  assert.equal(seq.releaseMode, 'Normal')
  assert.equal(seq.releaseMode2, 'Normal')
  assert.equal(seq.seqNumber, null)
  assert.equal(seq.shutterCount, 5567)
  assert.equal(seq.focusPosition, 219)
})

test('buildExif 集成：经 normalizeGroupedTags 后日期保留亚秒与钟点，且 FocalLength / ExposureTime 不被覆写', () => {
  const tags = normalizeGroupedTags({
    'IFD0:Make': 'SONY',
    'IFD0:Model': 'ILCE-7RM6',
    'IFD0:Orientation': 8,
    'ExifIFD:DateTimeOriginal': ExifDateTime.fromEXIF('2026:07:10 10:45:55')!,
    'MWG:DateTimeOriginal': ExifDateTime.fromEXIF('2026:07:10 10:45:55.318+08:00')!,
    'ExifIFD:OffsetTimeOriginal': '+08:00',
    'ExifIFD:FocalLength': '200.0 mm',
    'Sony:FocalLength': '0.2 mm',
    'ExifIFD:ExposureTime': '1/200',
    'Sony:ExposureTime': '1/11',
    'ExifIFD:ExposureProgram': 'Aperture-priority AE',
    'Sony:CreativeStyle': 'FL3',
    'GPS:GPSLatitude': 33.856784,
    'Composite:GPSLatitude': -33.856784,
  })
  const exif = buildExif(tags, { width: 9984, height: 6656, space: 'srgb', format: 'jpeg' } as any)
  assert.deepEqual(tagDate(tags.DateTimeOriginal), { wall: '2026-07-10T10:45:55.318', offsetMinutes: 480 })
  assert.equal(exif.OffsetTimeOriginal, '+08:00')
  assert.equal(exif.FocalLength, '200.0 mm')
  assert.equal(exif.ExposureTime, '1/200')
  assert.equal(exif.ExposureProgram, 'Aperture-priority AE')
  assert.equal(exif.CreativeStyle, 'FL3')
  assert.equal(exif.GPSLatitude, -33.856784)
  assert.equal(exif.Orientation, 8)
})

import sharp from 'sharp'

export async function generateThumbnail(buffer: Buffer) {
  const img = sharp(buffer).rotate()

  const fileSizeMB = buffer.length / (1024 * 1024)
  const quality = fileSizeMB > 5 ? 85 : 100

  const thumbnailBuffer = await img
    .resize(600, null, { withoutEnlargement: true, fastShrinkOnLoad: false })
    .webp({ quality })
    .toBuffer()

  const { channels } = await sharp(thumbnailBuffer).stats()
  const r = Math.round(channels[0]?.mean || 0)
  const g = Math.round(channels[1]?.mean || 0)
  const b = Math.round(channels[2]?.mean || 0)
  const thumbnailHash = `avg(${r},${g},${b})`

  return { thumbnailBuffer, thumbnailHash }
}


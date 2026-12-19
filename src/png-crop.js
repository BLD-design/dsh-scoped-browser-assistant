import zlib from 'node:zlib'
import { AssistantError } from './errors.js'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

let crcTable

function crc32(buffer) {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
      crcTable[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let index = 0; index < buffer.length; index += 1) {
    crc = crcTable[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0)
  return Buffer.concat([length, name, data, crc])
}

function paethPredictor(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

/**
 * Decode a Chrome 8-bit RGB/RGBA non-interlaced PNG, optionally crop it in
 * device pixels and nearest-neighbour scale it, then encode a fresh PNG.
 * This avoids CDP screenshot clips: on Chrome/Edge they can leave the visual
 * viewport stuck at the clip size after a timeout or return blank surfaces
 * while a large iframe page is scrolled.
 */
export function cropPng(buffer, crop, scale = 1) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new AssistantError('SCREENSHOT_FAILED', '浏览器返回的截图不是有效 PNG。')
  }
  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idat = []
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }
  if (!width || !height || bitDepth !== 8 || ![2, 6].includes(colorType) || interlace !== 0) {
    throw new AssistantError('SCREENSHOT_FORMAT_UNSUPPORTED', '截图不是受支持的 8 位 RGB/RGBA PNG，无法本地裁剪。')
  }
  const bytesPerPixel = colorType === 2 ? 3 : 4
  const rowBytes = width * bytesPerPixel
  let inflated
  try {
    inflated = zlib.inflateSync(Buffer.concat(idat))
  } catch {
    throw new AssistantError('SCREENSHOT_FAILED', '截图 PNG 数据损坏，无法解码。')
  }
  const expected = height * (rowBytes + 1)
  if (inflated.length < expected) {
    throw new AssistantError('SCREENSHOT_FAILED', '截图 PNG 像素数据不完整。')
  }

  const pixels = Buffer.alloc(rowBytes * height)
  let previous = Buffer.alloc(rowBytes)
  let rawOffset = 0
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[rawOffset]
    rawOffset += 1
    const row = inflated.subarray(rawOffset, rawOffset + rowBytes)
    rawOffset += rowBytes
    const out = pixels.subarray(y * rowBytes, (y + 1) * rowBytes)
    if (filter === 0) {
      row.copy(out)
    } else if (filter === 1) {
      for (let i = 0; i < rowBytes; i += 1) out[i] = (row[i] + (i >= bytesPerPixel ? out[i - bytesPerPixel] : 0)) & 255
    } else if (filter === 2) {
      for (let i = 0; i < rowBytes; i += 1) out[i] = (row[i] + previous[i]) & 255
    } else if (filter === 3) {
      for (let i = 0; i < rowBytes; i += 1) out[i] = (row[i] + (((i >= bytesPerPixel ? out[i - bytesPerPixel] : 0) + previous[i]) >> 1)) & 255
    } else if (filter === 4) {
      for (let i = 0; i < rowBytes; i += 1) {
        const left = i >= bytesPerPixel ? out[i - bytesPerPixel] : 0
        const up = previous[i]
        const upLeft = i >= bytesPerPixel ? previous[i - bytesPerPixel] : 0
        out[i] = (row[i] + paethPredictor(left, up, upLeft)) & 255
      }
    } else {
      throw new AssistantError('SCREENSHOT_FAILED', `截图 PNG 使用了不支持的滤波类型：${filter}`)
    }
    previous = out
  }

  const sx0 = Math.max(0, Math.round(Number(crop?.x) || 0))
  const sy0 = Math.max(0, Math.round(Number(crop?.y) || 0))
  const sw = Math.max(1, Math.min(width - sx0, Math.round(Number(crop?.width) || width)))
  const sh = Math.max(1, Math.min(height - sy0, Math.round(Number(crop?.height) || height)))
  if (sx0 >= width || sy0 >= height) {
    throw new AssistantError('CROP_OUT_OF_BOUNDS', '裁剪区域超出当前截图范围。')
  }
  const zoom = Math.max(1, Math.min(3, Number.isFinite(Number(scale)) ? Number(scale) : 1))
  const outWidth = Math.max(1, Math.round(sw * zoom))
  const outHeight = Math.max(1, Math.round(sh * zoom))
  const outRowBytes = outWidth * bytesPerPixel
  const cropped = Buffer.alloc(outRowBytes * outHeight)
  for (let dy = 0; dy < outHeight; dy += 1) {
    const sourceY = sy0 + Math.min(sh - 1, Math.floor(dy / zoom))
    const srcRow = pixels.subarray(sourceY * rowBytes, (sourceY + 1) * rowBytes)
    const dstRow = cropped.subarray(dy * outRowBytes, (dy + 1) * outRowBytes)
    if (zoom === 1) {
      srcRow.copy(dstRow, 0, sx0 * bytesPerPixel, (sx0 + sw) * bytesPerPixel)
    } else {
      let dst = 0
      for (let dx = 0; dx < outWidth; dx += 1) {
        const sourceX = sx0 + Math.min(sw - 1, Math.floor(dx / zoom))
        const sourceOffset = sourceX * bytesPerPixel
        for (let channel = 0; channel < bytesPerPixel; channel += 1) dstRow[dst++] = srcRow[sourceOffset + channel]
      }
    }
  }
  const scanlines = Buffer.alloc(outHeight * (outRowBytes + 1))
  for (let y = 0; y < outHeight; y += 1) {
    scanlines[y * (outRowBytes + 1)] = 0
    cropped.copy(scanlines, y * (outRowBytes + 1) + 1, y * outRowBytes, (y + 1) * outRowBytes)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(outWidth, 0)
  ihdr.writeUInt32BE(outHeight, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const encoded = Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
  return { data: encoded, width: outWidth, height: outHeight, cropped: true, crop: { x: sx0, y: sy0, width: sw, height: sh }, scale: zoom }
}

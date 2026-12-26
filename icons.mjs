import { deflateSync } from 'node:zlib'

// The home screen icons, drawn from the same shape as icon.svg (512 units wide).
const GREEN = [0x0f, 0x6b, 0x5c]

// Distance to the edge of a rounded box, below zero inside.
function box(x, y, left, top, right, bottom, r) {
  const dx = Math.abs(x - (left + right) / 2) - (right - left) / 2 + r
  const dy = Math.abs(y - (top + bottom) / 2) - (bottom - top) / 2 + r
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r
}
// The tail of the bubble: right of 180, below 330, above the slope to 248.
const tail = (x, y) => Math.max(180 - x, 330 - y, ((x - 180) * 56 + (y - 392) * 68) / Math.hypot(56, 68))

// node:zlib has this only since 20.15.
const TABLE = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
const crc32 = data => ~data.reduce((c, byte) => TABLE[(c ^ byte) & 255] ^ (c >>> 8), -1) >>> 0

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

// `pixel` gives red, green, blue and alpha for a place.
export function png(width, height, pixel) {
  const raw = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4)
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 6, 0, 0, 0], 8)

  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

// Android shows only the shape of a badge, in its own color.
export const badge = size => png(size, size, (column, row) => {
  const unit = 300 / size
  const x = 106 + (column + 0.5) * unit
  const y = 130 + (row + 0.5) * unit
  return [255, 255, 255, Math.round(255 * Math.min(1, Math.max(0, 0.5 - Math.min(box(x, y, 120, 168, 392, 336, 28), tail(x, y)) / unit)))]
})

// `isFull` fills the corners too, for systems that cut their own shape.
export function icon(size, isFull) {
  const unit = 512 / size
  const cover = d => Math.min(1, Math.max(0, 0.5 - d / unit))

  return png(size, size, (column, row) => {
    const x = (column + 0.5) * unit
    const y = (row + 0.5) * unit
    const white = cover(Math.min(box(x, y, 120, 168, 392, 336, 28), tail(x, y)))
    return [...GREEN.map(c => Math.round(c + (255 - c) * white)), isFull ? 255 : Math.round(255 * cover(box(x, y, 0, 0, 512, 512, 112)))]
  })
}

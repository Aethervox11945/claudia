import { deflateSync } from 'node:zlib'

// The app's icons, 512 units wide: a speech bubble with a spark in it. The
// spark's rays are uneven on purpose, as if drawn by hand.
const CLAY = [0xd0, 0x6c, 0x48]
const CREAM = [0xfd, 0xf6, 0xec]
const BUBBLE = [92, 100, 420, 376, 104]
const TAIL = [[150, 330], [128, 436], [262, 362]]
const MIDDLE = [256, 238]
// Angle, length.
const RAYS = [[-88, 96], [-47, 84], [-6, 98], [38, 82], [82, 94], [131, 86], [176, 97], [222, 80]]
const THIN = 8.5
const THICK = 15

const tips = RAYS.map(([angle, length]) => [MIDDLE[0] + length * Math.cos((angle * Math.PI) / 180), MIDDLE[1] + length * Math.sin((angle * Math.PI) / 180)])

// Distances to an edge, below zero inside.
function box(x, y, left, top, right, bottom, r) {
  const dx = Math.abs(x - (left + right) / 2) - (right - left) / 2 + r
  const dy = Math.abs(y - (top + bottom) / 2) - (bottom - top) / 2 + r
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r
}
function along(x, y, [ax, ay], [bx, by]) {
  const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)))
  return [Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)), t]
}
function tail(x, y) {
  let edge = Infinity
  let isIn = false
  TAIL.forEach((a, i) => {
    const b = TAIL[(i + 1) % 3]
    edge = Math.min(edge, along(x, y, a, b)[0])
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) isIn = !isIn
  })
  return (isIn ? -edge : edge) - 12
}
const bubble = (x, y) => Math.min(box(x, y, ...BUBBLE), tail(x, y))
// Each ray is thick in the middle and thin at its end.
const spark = (x, y) => Math.min(...tips.map(tip => {
  const [distance, t] = along(x, y, MIDDLE, tip)
  return distance - (THICK + (THIN - THICK) * t)
}))

const hex = color => `#${color.map(c => c.toString(16).padStart(2, '0')).join('')}`
function parts() {
  const [left, top, right, bottom, r] = BUBBLE
  const rays = tips.map(([x, y], i) => {
    const angle = (RAYS[i][0] * Math.PI) / 180
    const [sx, sy] = [-Math.sin(angle), Math.cos(angle)]
    const at = ([px, py], by) => `${(px + sx * by).toFixed(1)} ${(py + sy * by).toFixed(1)}`
    return `M${at(MIDDLE, THICK)}L${at([x, y], THIN)}A${THIN} ${THIN} 0 0 0 ${at([x, y], -THIN)}L${at(MIDDLE, -THICK)}z`
  })
  const shape = `<g fill="${hex(CREAM)}"><rect x="${left}" y="${top}" width="${right - left}" height="${bottom - top}" rx="${r}"/><path d="M${TAIL.map(p => p.join(' ')).join('L')}z" stroke="${hex(CREAM)}" stroke-width="24" stroke-linejoin="round"/></g>`

  return { rays, shape, dot: `<circle cx="${MIDDLE[0]}" cy="${MIDDLE[1]}" r="${THICK}"/>` }
}
const OPEN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="116" fill="${hex(CLAY)}"/>`
// For the first screen: without the square behind it, and in parts that can move.
export function logoSvg() {
  const { rays, shape, dot } = parts()
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${shape.replaceAll(hex(CREAM), 'currentColor')}<g class="spark" fill="${hex(CLAY)}">${dot}${rays.map(d => `<path d="${d}"/>`).join('')}</g></svg>`
}
export function iconSvg() {
  const { rays, shape, dot } = parts()
  return `${OPEN}${shape}<g fill="${hex(CLAY)}">${dot}<path d="${rays.join('')}"/></g></svg>`
}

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
  const unit = 372 / size
  const x = 70 + (column + 0.5) * unit
  const y = 82 + (row + 0.5) * unit
  return [255, 255, 255, Math.round(255 * Math.min(1, Math.max(0, 0.5 - Math.max(bubble(x, y), -spark(x, y)) / unit)))]
})

// With `smaller` the corners are filled too, for systems that cut their own shape,
// and the drawing is that many times smaller, to stay clear of the cut.
export function icon(size, smaller) {
  const unit = 512 / size
  const scale = smaller ?? 1
  const cover = d => Math.min(1, Math.max(0, 0.5 - d / unit))

  return png(size, size, (column, row) => {
    const x = (column + 0.5) * unit
    const y = (row + 0.5) * unit
    const [ix, iy] = [256 + (x - 256) * scale, 256 + (y - 256) * scale]
    const cream = cover(Math.max(bubble(ix, iy), -spark(ix, iy)) / scale)
    return [...CLAY.map((c, i) => Math.round(c + (CREAM[i] - c) * cream)), smaller ? 255 : Math.round(255 * cover(box(x, y, 0, 0, 512, 512, 116)))]
  })
}

import { createReadStream } from 'node:fs'
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import type { Readable } from 'node:stream'
import { join, resolve, sep } from 'node:path'

import { MAX_UPLOAD } from '../shared/types'
import { typeOfImage } from './image'

// Files from a phone. Each has its own folder, named by the id the phone chose,
// away from every project. Nothing here is ever opened or run by the helper.

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SENT = '.sent'
const DAY = 24 * 3600_000
// The Claude API takes 5 MB of base64 for one image.
const MAX_IMAGE = 3_700_000
const HEAD = 'Files sent from my phone:'

export type Upload = { id: string; name: string; path: string; size: number; image?: string }

export class TooLarge extends Error {}

// A name that is safe on Windows, and in one line of a message.
export function safeName(name: string): string {
  const clean = name.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').replace(/[<>:"/\\|?*]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '')
  const [, stem = '', end = ''] = /^(.*?)(\.[^.]{1,12})?$/.exec(clean) ?? []
  const short = `${[...stem].slice(0, 80).join('')}${end}` || 'file'

  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `_${short}` : short
}

export class Uploads {
  constructor(readonly dir: string) {}

  private folder(id: string) {
    if (!ID.test(id)) throw new Error('Bad upload id.')
    return join(this.dir, id)
  }

  // Written under another name first, so a broken upload is never taken for a whole one.
  async save(id: string, name: string, body: Readable) {
    const folder = this.folder(id)
    await rm(folder, { recursive: true, force: true })
    await mkdir(folder, { recursive: true })
    const partial = join(folder, '.partial')
    try {
      const file = await open(partial, 'wx', 0o600)
      try {
        let size = 0
        for await (const part of body as AsyncIterable<Buffer>) {
          size += part.length
          if (size > MAX_UPLOAD) throw new TooLarge()
          await file.write(part)
        }
      } finally {
        await file.close()
      }
      await rename(partial, join(folder, safeName(name)))
    } catch (e) {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined)
      throw e
    }
  }

  async get(id: string): Promise<Upload | undefined> {
    const folder = this.folder(id)
    const name = (await readdir(folder).catch(() => [])).find(n => !n.startsWith('.'))
    if (!name) return undefined
    const path = join(folder, name)
    const { size } = await stat(path)
    const file = await open(path, 'r')
    try {
      const head = Buffer.alloc(12)
      await file.read(head, 0, 12, 0)
      return { id, name, path, size, image: typeOfImage(head) }
    } finally {
      await file.close()
    }
  }

  read(upload: Upload) {
    return createReadStream(upload.path)
  }

  // Images go along in the message itself; of other files Claude gets the place.
  async toContent(text: string, uploads: Upload[]) {
    const isInline = (u: Upload) => u.image !== undefined && u.size <= MAX_IMAGE
    const files = uploads.filter(u => !isInline(u))
    await Promise.all(files.map(u => writeFile(join(this.folder(u.id), SENT), '')))
    const images = await Promise.all(uploads.filter(isInline).map(async u => ({
      type: 'image' as const, source: { type: 'base64' as const, media_type: u.image as 'image/png', data: await readFile(u.path, 'base64') },
    })))
    const whole = [text, files.length > 0 ? `${HEAD}\n${files.map(u => `- ${u.path}`).join('\n')}` : ''].filter(Boolean).join('\n\n')

    return images.length === 0 ? whole : [...(whole ? [{ type: 'text' as const, text: whole }] : []), ...images]
  }

  // Claude may read what the user just sent it, without asking.
  has(path: unknown) {
    if (typeof path !== 'string') return false
    const same = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)

    return same(resolve(path)).startsWith(same(resolve(this.dir) + sep))
  }

  // What was picked and never sent. Images that were sent are in the chat itself.
  async tidy(now = Date.now()) {
    for (const id of await readdir(this.dir).catch(() => [])) {
      if (!ID.test(id)) continue
      const folder = join(this.dir, id)
      const names = await readdir(folder).catch(() => [SENT])
      const at = await stat(folder).then(s => s.mtimeMs, () => now)
      if (!names.includes(SENT) && now - at > DAY) await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

// Takes the list that `toContent` added off a message again, for showing it.
export function splitFiles(text: string): { text: string; files: string[] } {
  const at = text.lastIndexOf(HEAD)
  if (at === -1) return { text, files: [] }
  const lines = text.slice(at + HEAD.length).trim().split('\n')
  if (!lines.every(line => /^- .*[\\/](?:claudia|claude-phone)[\\/]uploads[\\/][0-9a-f-]{36}[\\/][^\\/]+$/.test(line))) return { text, files: [] }

  return { text: text.slice(0, at).trim(), files: lines.map(line => line.split(/[\\/]/).at(-1)!) }
}

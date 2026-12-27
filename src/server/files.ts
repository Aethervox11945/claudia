import { open, readdir, realpath, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path'

import { cleanPath, pathsIn } from '../shared/paths'
import type { ChatFile, Entry } from '../shared/types'
import { configDir } from './chats'
import { typeOfImage } from './image'
import type { Json } from './parse'

// Files on this PC for the phone to look at: those Claude names in a chat, by
// their place in it, and those in the chat's own folder. Never what opens other doors.

const MAX_TEXT = 512 * 1024
const MOST_ENTRIES = 2000

const isIn = (path: string, folder: string) => {
  const way = relative(folder, path)
  return way === '' || (!way.startsWith('..') && !isAbsolute(way))
}

// Logins, keys and this helper's own records, whatever a chat says about them.
export function isSecret(path: string): boolean {
  const name = basename(path)
  if (/^\.env(?:$|[.-])|\.env$|^\.?(?:git-)?credentials|^\.(?:npmrc|netrc|pgpass|claude\.json)|^_netrc$|^id_(?:rsa|dsa|ecdsa|ed25519)|\.(?:pem|key|pfx|p12|ppk|kdbx|keystore|jks)$/i.test(name)) return true
  if (/[\\/]\.(?:ssh|aws|azure|gnupg|kube|docker)[\\/]/i.test(path) || /[\\/]AppData[\\/](?:Roaming|Local)[\\/]Claude[^\\/]*[\\/]/i.test(path)) return true
  const plans = [configDir(), join(homedir(), '.claude')]
  return plans.some(dir => isIn(path, dir) && !isIn(path, join(dir, 'plans')))
}

// In the order they come. The phone names one by its place here.
export function namedIn(line: Json): string[] {
  if (line.type !== 'assistant' || line.isSidechain === true || !Array.isArray(line.message?.content)) return []
  const found = new Set<string>()
  for (const b of line.message.content as Json[]) {
    if (b?.type === 'text' && typeof b.text === 'string') for (const path of pathsIn(b.text)) found.add(path)
    if (b?.type !== 'tool_use') continue
    for (const value of [b.input?.file_path, b.input?.notebook_path, ...(Array.isArray(b.input?.files) ? b.input.files : [])]) {
      const path = typeof value === 'string' && cleanPath(value)
      if (path) found.add(path)
    }
  }

  return [...found]
}

// Another computer is never asked: only naming one would send it this PC's login.
const isElsewhere = (path: string) => /^[\\/]{2}/.test(path)

async function find(path: string, cwd: string): Promise<{ file: FileHandle; real: string; size: number } | undefined> {
  // As Git Bash writes it.
  const own = process.platform === 'win32' ? path.replace(/^\/([a-z])\//i, '$1:/') : path
  if (isElsewhere(own) || (!isAbsolute(own) && (!cwd || isElsewhere(cwd)))) return undefined
  const full = resolve(cwd, own)
  if (isElsewhere(full) || isSecret(full)) return undefined
  let file: FileHandle | undefined
  try {
    // Where a link really leads.
    const real = await realpath(full)
    if (isElsewhere(real) || isSecret(real)) return undefined
    file = await open(real, 'r')
    const stat = await file.stat()
    if (stat.isFile()) return { file, real, size: stat.size }
  } catch {
    // Not there, or not to be read.
  }
  await file?.close()

  return undefined
}

async function look(file: FileHandle, name: string, size: number): Promise<{ kind: ChatFile['kind']; type: string }> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0)
  const head = buffer.subarray(0, bytesRead)
  const image = typeOfImage(head)
  if (image) return { kind: 'image', type: image }
  const isText = !head.includes(0)
  if (isText && extname(name).toLowerCase() === '.svg') return { kind: 'image', type: 'image/svg+xml' }

  return isText && size <= MAX_TEXT ? { kind: 'text', type: 'text/plain; charset=utf-8' } : { kind: 'other', type: 'application/octet-stream' }
}

export async function listFiles(line: Json, cwd: string): Promise<ChatFile[]> {
  const all = await Promise.all(namedIn(line).map(async (path, i): Promise<ChatFile | undefined> => {
    const found = await find(path, cwd)
    if (!found) return undefined
    try {
      const name = basename(found.real)
      return { i, path, name, size: found.size, kind: (await look(found.file, name, found.size)).kind }
    } catch {
      return undefined
    } finally {
      await found.file.close()
    }
  }))

  return all.filter(f => f !== undefined)
}

// Open, for the caller to send and close.
export async function openFile(line: Json, cwd: string, i: number) {
  const path = namedIn(line)[i]
  const found = path === undefined ? undefined : await find(path, cwd)
  if (!found) return undefined
  const name = basename(found.real)

  return { ...found, name, ...(await look(found.file, name, found.size)) }
}

// Where `way` leads from the chat's folder, as long as it stays inside.
async function inside(folder: string, way: string): Promise<{ root: string; real: string } | undefined> {
  if (!folder || isElsewhere(folder) || isAbsolute(way) || way.includes(':')) return undefined
  try {
    const root = await realpath(folder)
    const real = await realpath(resolve(root, way))
    return isElsewhere(real) || !isIn(real, root) || isSecret(real) || relative(root, real).split(/[\\/]/).includes('.git') ? undefined : { root, real }
  } catch {
    return undefined
  }
}

export async function listFolder(folder: string, way: string): Promise<Entry[] | undefined> {
  const at = await inside(folder, way)
  if (!at) return undefined
  try {
    const all = await Promise.all((await readdir(at.real)).filter(name => name !== '.git').slice(0, MOST_ENTRIES).map(async (name): Promise<Entry | undefined> => {
      const path = join(at.real, name)
      if (isSecret(path) || isSecret(join(path, 'x'))) return undefined
      const s = await stat(path).catch(() => undefined)
      return s && { name, path: relative(at.root, path).replaceAll('\\', '/'), isFolder: s.isDirectory(), size: s.isDirectory() ? 0 : s.size }
    }))
    return all.filter(e => e !== undefined).sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name, undefined, { numeric: true }))
  } catch {
    return undefined
  }
}

// Open, for the caller to send and close.
export async function openIn(folder: string, way: string) {
  const at = await inside(folder, way)
  const found = at && (await find(at.real, at.root))
  if (!found) return undefined
  const name = basename(found.real)

  return { ...found, name, ...(await look(found.file, name, found.size)) }
}

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

// Which chat was started from which. The Claude app keeps this in records of
// its own, with its titles and what is archived. They are only read here; for chats started from a phone run it is
// kept in `file`.

const AGAIN = 5000
const isId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,80}$/.test(value)

type AppSession = { id: string; chat: string; from?: string; title?: string; isArchived: boolean }

// Where the Claude app for Windows keeps its sessions, depending on how it was installed.
export async function appFolders(): Promise<string[]> {
  const found: string[] = []
  for (const base of [process.env.LOCALAPPDATA, process.env.APPDATA]) {
    if (!base) continue
    for (const name of ['Claude', 'Claude-Data', 'Claude-3p']) {
      const inside = await readdir(join(base, name), { withFileTypes: true }).catch(() => [])
      for (const e of inside) {
        if (!e.isDirectory()) continue
        if (e.name === 'claude-code-sessions') found.push(join(base, name, e.name))
        else if (name === 'Claude-Data') found.push(join(base, name, e.name, 'claude-code-sessions'))
      }
    }
  }

  return found
}

export class Started {
  private readonly own = new Map<string, string>()
  private read = new Map<string, { mtime: number; session?: AppSession }>()
  private app = new Map<string, { parent: string; appId: string }>()
  // How the app lists a chat.
  private listed = new Map<string, { title?: string; isArchived: boolean }>()
  private lookedAt = 0

  // Without `folders`, the Claude app is left alone.
  constructor(private readonly file: string, private readonly folders: () => Promise<string[]> = async () => []) {
    try {
      for (const [chat, parent] of Object.entries(JSON.parse(readFileSync(file, 'utf8')))) if (isId(chat) && isId(parent)) this.own.set(chat, parent)
    } catch {
      // None yet.
    }
  }

  of(chat: string): { parent: string; appId?: string } | undefined {
    const parent = this.own.get(chat)
    return parent === undefined ? this.app.get(chat) : { parent }
  }

  inApp(chat: string) {
    return this.listed.get(chat)
  }

  add(chat: string, parent: string) {
    this.own.set(chat, parent)
    this.save()
  }

  remove(chat: string) {
    if (this.own.delete(chat)) this.save()
  }

  private save() {
    mkdirSync(join(this.file, '..'), { recursive: true })
    const temporary = `${this.file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(Object.fromEntries(this.own))}\n`, { mode: 0o600 })
    renameSync(temporary, this.file)
  }

  async refresh() {
    if (Date.now() - this.lookedAt < AGAIN) return
    this.lookedAt = Date.now()
    const read: typeof this.read = new Map()
    for (const folder of await this.folders()) await this.readFolder(folder, 2, read)
    this.read = read
    const sessions = [...read.values()].map(r => r.session).filter(s => s !== undefined)
    const chatOf = new Map(sessions.map(s => [s.id, s.chat]))
    this.app = new Map()
    this.listed = new Map()
    for (const { id, chat, from, title, isArchived } of sessions) {
      // Listed twice, it is only gone when both are.
      const twin = this.listed.get(chat)
      this.listed.set(chat, { title: title ?? twin?.title, isArchived: isArchived && twin?.isArchived !== false })
      const parent = from === undefined ? undefined : chatOf.get(from)
      if (parent !== undefined && parent !== chat) this.app.set(chat, { parent, appId: id })
    }
  }

  private async readFolder(dir: string, deeper: number, read: typeof this.read): Promise<void> {
    await Promise.all((await readdir(dir, { withFileTypes: true }).catch(() => [])).map(async e => {
      const path = join(dir, e.name)
      if (e.isDirectory()) return deeper > 0 ? this.readFolder(path, deeper - 1, read) : undefined
      if (!/^local_[\w-]+\.json$/.test(e.name)) return
      try {
        const mtime = (await stat(path)).mtimeMs
        const old = this.read.get(path)
        if (old?.mtime === mtime) return void read.set(path, old)
        // Nothing else in there is kept.
        const { sessionId, cliSessionId, spawnedFrom, forkedFromSessionId, title, isArchived } = JSON.parse(await readFile(path, 'utf8'))
        const from = spawnedFrom?.sessionId ?? forkedFromSessionId
        read.set(path, { mtime, session: isId(sessionId) && isId(cliSessionId) ? { id: sessionId, chat: cliSessionId, from: isId(from) ? from : undefined, title: typeof title === 'string' && title.trim() ? title : undefined, isArchived: isArchived === true } : undefined })
      } catch {
        // Mid-write: as before, until it can be read.
        const old = this.read.get(path)
        if (old) read.set(path, old)
      }
    }))
  }
}

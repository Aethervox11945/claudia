import type { ServerResponse } from 'node:http'

import type { Append, Chat, Delta, RunChange } from '../shared/types'
import type { ChatIndex } from './chats'
import type { Runs } from './runs'
import { Follower } from './transcript'

const LIST_EVERY = 1500
const CHAT_EVERY = 500
const HEARTBEAT = 20_000

type Client = { res: ServerResponse; device: string; seen: Map<string, string>; follower?: Follower; chat?: string; from: number; isWaiting: boolean; isReading: boolean }

// Pushes changes to the phones that are watching. With none, it does nothing.
export class Live {
  // Hears when a device opens or closes the app.
  onWatch: () => void = () => undefined
  private clients = new Set<Client>()
  private timers: NodeJS.Timeout[] = []

  constructor(private readonly index: ChatIndex, private readonly runs: Runs) {
    runs.events = {
      changed: chat => {
        const change: RunChange = { chat, run: this.runs.view(chat) }
        for (const c of this.clients) if (c.chat === chat) this.send(c, 'run', change)
        if (this.clients.size > 0) void this.tickList()
      },
      delta: (chat, key, text) => {
        const delta: Delta = { chat, key, text }
        for (const c of this.clients) if (c.chat === chat) this.send(c, 'delta', delta)
      },
      ending: async chat => {
        await Promise.all([...this.clients].filter(c => c.chat === chat).map(async c => {
          while (c.isReading) await new Promise(done => setTimeout(done, 10))
          await this.tickChat(c)
        }))
      },
    }
  }

  get watching() {
    return this.clients.size
  }

  async add(res: ServerResponse, device: string, chat: string | undefined, from: number) {
    const client: Client = { res, device, seen: new Map(), from, isWaiting: false, isReading: false }
    res.on('close', () => this.drop(client))
    const list = await this.index.refresh()
    if (res.destroyed) return
    const path = chat === undefined ? undefined : this.index.pathOf(chat)
    if (chat !== undefined && path !== undefined) {
      client.chat = chat
      client.follower = new Follower(path, from)
    } else if (chat !== undefined && this.index.get(chat)) {
      // Just begun: its file is still to come.
      client.chat = chat
      client.isWaiting = true
    }
    this.clients.add(client)
    this.onWatch()
    this.sendList(client, list, true)
    if (this.timers.length === 0) {
      this.timers = [
        setInterval(() => void this.tickList(), LIST_EVERY),
        setInterval(() => this.clients.forEach(c => void this.tickChat(c)), CHAT_EVERY),
        setInterval(() => this.clients.forEach(c => this.send(c, 'beat', {})), HEARTBEAT),
      ]
    }
    await this.tickChat(client)
    // After the transcript, so nothing shows twice.
    if (client.chat) this.send(client, 'run', { chat: client.chat, run: this.runs.view(client.chat) } satisfies RunChange)
  }

  // Whether a device shows this chat right now, or the list with all of them.
  isWatching(device: string, chat: string) {
    return [...this.clients].some(c => c.device === device && (c.chat === undefined || c.chat === chat))
  }

  hasOpen(device: string) {
    return [...this.clients].some(c => c.device === device)
  }

  dropDevice(device: string) {
    for (const client of this.clients) if (client.device === device) client.res.end()
  }

  close() {
    for (const client of this.clients) {
      client.res.end()
      this.drop(client)
    }
  }

  private drop(client: Client) {
    if (!this.clients.delete(client)) return
    this.onWatch()
    if (this.clients.size === 0) {
      this.timers.forEach(clearInterval)
      this.timers = []
    }
  }

  private send(client: Client, event: string, data: unknown, id?: number) {
    if (client.res.destroyed || client.res.writableEnded) return
    client.res.write(`${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  private async tickList() {
    try {
      const list = await this.index.refresh()
      for (const client of this.clients) this.sendList(client, list, false)
    } catch (e) {
      console.error(`Could not read the chat list: ${(e as Error).message}`)
    }
  }

  // Everything once, then only what changed.
  private sendList(client: Client, list: Chat[], isFull: boolean) {
    const now = new Map(list.map(chat => [chat.id, JSON.stringify(chat)]))
    const changed = list.filter(chat => client.seen.get(chat.id) !== now.get(chat.id))
    const gone = [...client.seen.keys()].filter(id => !now.has(id))
    client.seen = now
    if (isFull || changed.length > 0 || gone.length > 0) this.send(client, 'chats', { full: isFull, changed, gone })
  }

  private async tickChat(client: Client) {
    // A phone on a slow line gets the rest once it has taken this in.
    if ((!client.follower && !client.isWaiting) || client.isReading || client.res.writableNeedDrain) return
    client.isReading = true
    try {
      if (client.isWaiting) {
        await this.index.refresh()
        const path = this.index.pathOf(client.chat!)
        if (path === undefined) return
        client.follower = new Follower(path, client.from)
        client.isWaiting = false
      }
      while (client.follower) {
        const next = await client.follower.next()
        if (next === undefined) {
          this.send(client, 'reset', { chat: client.chat })
          client.follower = undefined
          return
        }
        if (next.items.length > 0 || next.cuts.length > 0) {
          const append: Append = { chat: client.chat!, items: next.items, cuts: next.cuts, end: next.end }
          this.send(client, 'append', append, next.end)
        }
        if (!next.more || client.res.destroyed || client.res.writableNeedDrain) return
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
        this.send(client, 'reset', { chat: client.chat })
        client.follower = undefined
      }
      // Otherwise busy: the next tick tries again.
    } finally {
      client.isReading = false
    }
  }
}

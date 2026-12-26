import type { Auth } from './auth'
import { readRunning } from './chats'
import type { ChatIndex } from './chats'
import type { Live } from './live'
import type { Push } from './push'
import type { Runs } from './runs'

type News = 'waiting' | 'done' | 'failed'

const WORDS: Record<News, string> = {
  waiting: 'Claude needs your answer',
  done: 'Claude has finished',
  failed: 'Claude stopped before it was done',
}

type Watched = { asks: Set<string>; isStopping: boolean }
type Session = { status?: string; news?: News; since: number }

// Tells the phones that asked for it when Claude needs an answer or finishes.
// With none, it does nothing.
export class Notifier {
  private readonly phoneRuns = new Map<string, Watched>()
  private sessions: Map<string, Session> | undefined
  private isLooking = false
  private readonly timer: NodeJS.Timeout

  constructor(
    private readonly auth: Auth,
    private readonly push: Push,
    private readonly index: ChatIndex,
    private readonly live: Live,
    private readonly runs: Runs,
    // At the PC, an answer or the next message often follows right away. Only
    // what stays that way for a while is news.
    private readonly times = { every: 3000, settle: 10_000, again: 45_000 },
  ) {
    const first = runs.events!
    runs.events = { ...first, changed: chat => (first.changed(chat), this.onRun(chat)) }
    this.timer = setInterval(() => void this.lookAtPc(), times.every)
    this.timer.unref()
  }

  close() {
    clearInterval(this.timer)
  }

  private onRun(chat: string) {
    const view = this.runs.view(chat)
    if (view && view.state !== 'failed') {
      let run = this.phoneRuns.get(chat)
      if (!run) this.phoneRuns.set(chat, (run = { asks: new Set(), isStopping: false }))
      run.isStopping ||= view.state === 'stopping'
      for (const { id } of view.asks) {
        if (run.asks.has(id)) continue
        run.asks.add(id)
        const isOpen = () => this.runs.view(chat)?.asks.some(a => a.id === id) === true
        void this.tell(chat, 'waiting', isOpen)
      }
      return
    }
    const run = this.phoneRuns.get(chat)
    this.phoneRuns.delete(chat)
    // Whoever stopped it knows.
    if (run && !run.isStopping) void this.tell(chat, view ? 'failed' : 'done')
  }

  private async lookAtPc() {
    if (this.auth.subscribers().length === 0) {
      this.sessions = undefined
      return
    }
    if (this.isLooking) return
    this.isLooking = true
    try {
      const now = Date.now()
      const before = this.sessions
      const sessions = new Map<string, Session>()
      for (const r of await readRunning()) {
        if (this.runs.isOurs(r.pid)) continue
        const name = `${r.pid} ${r.startedAt} ${r.sessionId}`
        const old = before?.get(name)
        let session = old
        if (!old || old.status !== r.status) {
          const news = !old ? undefined : r.status === 'waiting' ? 'waiting' : old.status === 'busy' && r.status !== 'busy' ? 'done' : undefined
          session = { status: r.status, news, since: now }
        }
        if (session!.news && now - session!.since >= this.times.settle) {
          void this.tell(r.sessionId, session!.news)
          session!.news = undefined
        }
        sessions.set(name, session!)
      }
      this.sessions = sessions
    } catch (e) {
      console.error(`Could not look for news: ${(e as Error).message}`)
    } finally {
      this.isLooking = false
    }
  }

  private async tell(chat: string, news: News, isOpen?: () => boolean) {
    try {
      const all = this.auth.subscribers()
      if (all.length === 0) return
      // Someone looking at it needs no notification.
      const away = all.filter(d => !this.live.isWatching(d.id, chat))
      if (away.length > 0) await this.sendTo(away, chat, news)
      if (away.length === all.length || !isOpen) return
      // A phone that lost its connection can look present for a while. A question
      // nobody answers is worth telling anyway.
      setTimeout(() => {
        const left = all.filter(d => !away.includes(d) && this.auth.subscribers().includes(d))
        if (isOpen()) void this.sendTo(left, chat, news).catch(() => undefined)
      }, this.times.again).unref()
    } catch (e) {
      console.error(`Could not notify: ${(e as Error).message}`)
    }
  }

  private async sendTo(devices: ReturnType<Auth['subscribers']>, chat: string, news: News) {
    if (!this.index.get(chat)) await this.index.refresh()
    const known = this.index.get(chat)
    // The command itself stays off the lock screen.
    const message = { chat, title: known?.title ?? 'Claude Phone', body: `${WORDS[news]}${known?.folder ? ` in ${known.folder}` : ''}` }
    await Promise.all(devices.map(d => this.deliver(d, message, chat.replace(/-/g, ''))))
  }

  private async deliver({ id, push }: ReturnType<Auth['subscribers']>[number], message: object, topic?: string) {
    const result = await this.push.send(push, message, topic)
    if (result === 'gone') this.auth.subscribe(id, undefined, push.endpoint)

    return result
  }

  async test(id: string) {
    const device = this.auth.subscribers().find(d => d.id === id)

    return device ? this.deliver(device, { title: 'Claude Phone', body: 'Notifications work on this device' }) : 'gone'
  }
}

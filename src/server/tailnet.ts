import { execFile, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

// Tailscale Serve gives the app an https address that only the user's own
// Tailscale devices can open. It runs as a child, so it ends with the helper.

type Config = {
  TCP?: Record<string, unknown>
  Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }>
  AllowFunnel?: Record<string, boolean>
  Foreground?: Record<string, Config>
}

const PORTS = [443, 8443, 10443]

export function findTailscale(): string[] {
  const usual = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe')

  return [process.platform === 'win32' && existsSync(usual) ? usual : 'tailscale']
}

// A port that nothing else uses, or one that leads here already.
export function choosePort(config: Config | null, name: string, target: string): { port: number; isOurs: boolean } | undefined {
  const all = [config ?? {}, ...Object.values(config?.Foreground ?? {})]
  for (const port of PORTS) {
    const key = `${name}:${port}`
    // Funnel is open to the whole internet. Never there.
    if (all.some(c => c.AllowFunnel?.[key])) continue
    const handlers = all.flatMap(c => Object.entries(c.Web?.[key]?.Handlers ?? {}))
    if (handlers.length > 0 && handlers.every(([path, h]) => path === '/' && h.Proxy === target)) return { port, isOurs: true }
    if (!all.some(c => c.TCP?.[port] || c.Web?.[key])) return { port, isOurs: false }
  }

  return undefined
}

export class Tailnet {
  url: string | undefined
  private child: ChildProcess | undefined
  private timer: NodeJS.Timeout | undefined
  private isClosed = false
  private said = ''

  constructor(
    private readonly port: number,
    private readonly on: { url(url: string): void; problem(text: string): void },
    private readonly find = findTailscale,
    private readonly retry = 15_000,
  ) {}

  start() {
    void this.connect().catch((e: Error) => this.later(e.message))
  }

  close() {
    this.isClosed = true
    clearTimeout(this.timer)
    this.child?.kill()
  }

  private later(problem: string) {
    this.url = undefined
    if (this.isClosed) return
    // Said once, not at every try.
    if (problem !== this.said) this.on.problem(problem)
    this.said = problem
    this.timer = setTimeout(() => this.start(), this.retry)
    this.timer.unref()
  }

  private ask(args: string[]): Promise<any> {
    const [command, ...first] = this.find()

    return new Promise((done, fail) => {
      execFile(command!, [...first, ...args], { timeout: 10_000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (e, out) => {
        if ((e as NodeJS.ErrnoException | null)?.code === 'ENOENT') return fail(new Error("Tailscale isn't installed on this PC, so your phone can't connect yet."))
        try {
          done(JSON.parse(out.trim() || (e ? '' : 'null')))
        } catch {
          fail(new Error("Tailscale isn't running on this PC. Open it and sign in."))
        }
      })
    })
  }

  private async connect() {
    const status = await this.ask(['status', '--json'])
    if (status?.BackendState !== 'Running') throw new Error("Tailscale isn't connected on this PC. Open it and sign in.")
    const name = String(status.Self?.DNSName ?? '').replace(/\.$/, '')
    if (!/^[\w-]+(\.[\w-]+)+$/.test(name)) throw new Error('This PC has no Tailscale name. Turn on MagicDNS in the Tailscale admin page.')
    const target = `http://127.0.0.1:${this.port}`
    const choice = choosePort(await this.ask(['serve', 'status', '--json']), name, target)
    if (!choice) throw new Error(`Tailscale already uses the ports ${PORTS.join(', ')} for something else.`)
    if (this.isClosed) return
    const url = `https://${name}${choice.port === 443 ? '' : `:${choice.port}`}`
    if (choice.isOurs) return this.ready(url)

    const [command, ...first] = this.find()
    const child = spawn(command!, [...first, 'serve', `--https=${choice.port}`, target], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    this.child = child
    let text = ''
    const read = (part: Buffer) => {
      text = (text + part).slice(-4000)
      // The first time, Tailscale wants a yes on its own page, and waits for it.
      const link = /https:\/\/login\.tailscale\.com\/\S+/.exec(text)?.[0]
      if (link && !this.url && this.said !== link) {
        this.said = link
        this.on.problem(`Tailscale needs your OK once to give this PC a secure address. Open ${link}`)
      }
      if (!this.url && text.includes(url)) this.ready(url)
    }
    child.stdout.on('data', read)
    child.stderr.on('data', read)
    child.once('error', () => undefined)
    child.once('close', () => {
      this.child = undefined
      const last = text.trim().split('\n').at(-1)?.trim()
      this.later(this.url ? 'The connection to Tailscale ended. Trying again.' : `Tailscale Serve did not start${last ? `: ${last}` : '.'}`)
    })
  }

  private ready(url: string) {
    this.url = url
    this.said = ''
    this.on.url(url)
  }
}

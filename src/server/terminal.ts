import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { delimiter, join } from 'node:path'

import { MAX_TERMINALS } from '../shared/types'
import type { TerminalEvent, TerminalRun } from '../shared/types'
import type { ChatIndex } from './chats'
import { claudeEnv, RunRefusal } from './runs'

// Commands typed on the phone, run on this PC in the chat's folder. What they
// say is kept in memory only, and never logged. There is no real console
// behind it: lines go in and out, so programs that draw a whole screen don't work.

const KEEP_RUNS = 30
const KEEP_TEXT = 100_000
const SEND_EVERY = 60
const HEARTBEAT = 20_000
// Comes before what the shell says at the very end, for this helper alone.
const MARK = '\x1e'

// The command travels beside the script, so nothing in it needs quoting. No
// double quotes in here: Windows would eat them.
const SCRIPT = `
$ProgressPreference = 'SilentlyContinue'
$utf8 = New-Object Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8; [Console]::InputEncoding = $utf8; $OutputEncoding = $utf8
if ($PSStyle) { $PSStyle.OutputRendering = 'PlainText' }
function Read-Host([string]$Prompt, [switch]$AsSecureString, [switch]$MaskInput) {
  if ($Prompt) { [Console]::Write($Prompt + ': ') }
  $line = [Console]::In.ReadLine()
  if ($AsSecureString) { ConvertTo-SecureString $line -AsPlainText -Force } else { $line }
}
$claudiaCommand = $env:CLAUDIA_COMMAND
Remove-Item Env:CLAUDIA_COMMAND
$global:LASTEXITCODE = $null
$claudiaOk = $true
try { . ([scriptblock]::Create($claudiaCommand + [Environment]::NewLine + '$claudiaOk = $?')) | Out-Default } catch { $claudiaOk = $false; [Console]::Error.WriteLine(($_ | Out-String).Trim()) }
$claudiaCode = if ($LASTEXITCODE) { $LASTEXITCODE } elseif ($claudiaOk) { 0 } else { 1 }
[Console]::Out.Write([string][char]30 + $claudiaCode + '|' + (Get-Location -PSProvider FileSystem).ProviderPath)
exit $claudiaCode
`

const isThere = (path: string) => {
  try {
    // Windows' own app links can be listed, but not looked through.
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

const system = (...path: string[]) => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...path)

let shell: string | undefined
function shellOf() {
  shell ??= (process.env.PATH ?? '').split(delimiter).filter(Boolean).map(dir => join(dir, 'pwsh.exe')).find(isThere) ?? system('WindowsPowerShell', 'v1.0', 'powershell.exe')
  return shell
}

function start(command: string, cwd: string): ChildProcess {
  const env = { ...claudeEnv(), CLAUDIA_COMMAND: command, NO_COLOR: '1', TERM: 'dumb', PAGER: 'cat', GIT_PAGER: 'cat', PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' } as NodeJS.ProcessEnv
  if (process.platform === 'win32') return spawn(shellOf(), ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT], { cwd, env, windowsHide: true })

  return spawn('sh', ['-c', `eval "$CLAUDIA_COMMAND"; code=$?; printf '\\036%s|%s' "$code" "$PWD"`], { cwd, env, detached: true })
}

// Colors and cursor moves. One cut in half waits for its rest.
const CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\^_])/g
const HALF = /\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]*)?$/

type Client = { res: ServerResponse; device: string; isBehind: boolean }

class Terminal {
  runs: TerminalRun[] = []
  readonly clients = new Set<Client>()
  private child: ChildProcess | undefined
  private isStopping = false
  private waiting = ''
  private timer: NodeJS.Timeout | undefined

  constructor(private cwd: string, readonly home: string) {}

  get current() {
    return this.child ? this.runs.at(-1) : undefined
  }

  run(id: string, command: string) {
    // Sent twice over a bad line, it still runs once.
    if (this.runs.some(r => r.id === id)) return
    if (this.child) throw new RunRefusal('A command is still running here. Stop it first, or open another terminal.')
    const cwd = existsSync(this.cwd) ? this.cwd : this.home
    if (!existsSync(cwd)) throw new RunRefusal("This chat's folder is no longer on the PC.")
    const run: TerminalRun = { id, command, cwd, text: '', at: Date.now() }
    this.runs = [...this.runs, run].slice(-KEEP_RUNS)
    const child = start(command, cwd)
    this.child = child
    this.isStopping = false
    this.send({ k: 'run', run })

    let last = ''
    let isLast = false
    const read = (stream: NodeJS.ReadableStream, isOut: boolean) => {
      let half = ''
      stream.setEncoding('utf8')
      stream.on('data', (part: string) => {
        if (isOut && isLast) return void (last += part)
        let text = half + part
        const mark = isOut ? text.indexOf(MARK) : -1
        if (mark !== -1) {
          isLast = true
          last = text.slice(mark + 1)
          text = text.slice(0, mark)
        }
        half = HALF.exec(text)?.[0] ?? ''
        this.say(run, text.slice(0, text.length - half.length).replace(CODES, ''))
      })
      stream.on('error', () => undefined)
    }
    read(child.stdout!, true)
    read(child.stderr!, false)
    child.stdin!.on('error', () => undefined)
    let isDone = false
    const done = (code: number | null, problem?: string) => {
      if (isDone) return
      isDone = true
      if (problem) this.say(run, `${problem}\n`)
      this.flush(run)
      const [, , where] = /^(-?\d+)\|(.+)$/s.exec(last.trim()) ?? []
      if (where) this.cwd = where
      run.code = code ?? 1
      run.isStopped = this.isStopping
      run.endedAt = Date.now()
      this.child = undefined
      this.send({ k: 'end', id: run.id, code: run.code, isStopped: run.isStopped, endedAt: run.endedAt, cwd: this.cwd })
    }
    child.on('error', e => done(1, `Couldn't start the command: ${e.message}`))
    child.on('close', code => done(code))
    // Something it started may hold on to the output long after it has ended.
    child.on('exit', code => setTimeout(() => done(code), 1500).unref())
  }

  type(text: string) {
    const run = this.current
    if (!run || !this.child?.stdin?.writable) throw new RunRefusal('That command has already ended.')
    this.say(run, `${text}\n`)
    this.child.stdin.write(`${text}\n`)
  }

  stop(isNow = false) {
    const child = this.child
    // The handle is still open, so the id is still its own.
    if (!child?.pid || child.exitCode !== null) return
    this.isStopping = true
    if (process.platform !== 'win32') return void process.kill(-child.pid, 'SIGKILL')
    const args = ['/PID', String(child.pid), '/T', '/F']
    if (isNow) spawnSync(system('taskkill.exe'), args, { stdio: 'ignore', windowsHide: true, timeout: 5000 })
    else spawn(system('taskkill.exe'), args, { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill())
  }

  clear() {
    this.runs = this.child ? this.runs.slice(-1) : []
    this.send(this.all())
  }

  // Ends what runs in it too, and tells the phones that show it.
  end() {
    this.stop()
    this.send({ k: 'closed' })
    for (const client of this.clients) client.res.end()
  }

  all(): TerminalEvent {
    return { k: 'all', cwd: this.cwd, runs: this.runs }
  }

  add(client: Client) {
    this.clients.add(client)
    this.tell(client, this.all())
    client.res.on('drain', () => {
      if (!client.isBehind) return
      client.isBehind = false
      this.tell(client, this.all())
    })
  }

  private say(run: TerminalRun, text: string) {
    if (text === '') return
    run.text += text
    if (run.text.length > KEEP_TEXT * 1.2) {
      run.text = run.text.slice(-KEEP_TEXT)
      run.isCut = true
    }
    this.waiting = (this.waiting + text).slice(-KEEP_TEXT)
    this.timer ??= setTimeout(() => this.flush(run), SEND_EVERY)
  }

  private flush(run: TerminalRun) {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.waiting === '') return
    const text = this.waiting
    this.waiting = ''
    this.send({ k: 'out', id: run.id, text })
  }

  private send(event: TerminalEvent) {
    for (const client of this.clients) this.tell(client, event)
  }

  private tell(client: Client, event: TerminalEvent) {
    if (client.res.destroyed || client.res.writableEnded) return
    // A slow phone gets the whole state once it has caught up.
    if (client.res.writableNeedDrain) return void (client.isBehind = true)
    client.res.write(`data: ${JSON.stringify(event)}\n\n`)
  }
}

const NUMBERS = Array.from({ length: MAX_TERMINALS }, (_, i) => i + 1)

export class Terminals {
  private readonly all = new Map<string, Terminal>()
  private beat: NodeJS.Timeout | undefined

  constructor(private readonly index: ChatIndex) {}

  private of(chat: string, n: number): Terminal {
    const key = `${chat}/${n}`
    const known = this.all.get(key)
    if (known) return known
    const path = this.index.get(chat)?.path
    if (!path) throw new RunRefusal('This chat has no folder on the PC.')
    const made = new Terminal(path, path)
    this.all.set(key, made)

    return made
  }

  watch(res: ServerResponse, device: string, chat: string, n: number) {
    const terminal = this.of(chat, n)
    const client: Client = { res, device, isBehind: false }
    res.on('close', () => {
      terminal.clients.delete(client)
      if (![...this.all.values()].some(t => t.clients.size > 0)) {
        clearInterval(this.beat)
        this.beat = undefined
      }
    })
    terminal.add(client)
    this.beat ??= setInterval(() => this.all.forEach(t => t.clients.forEach(c => c.res.write(': beat\n\n'))), HEARTBEAT)
  }

  run(chat: string, n: number, id: string, command: string) {
    this.of(chat, n).run(id, command)
  }

  type(chat: string, n: number, text: string) {
    this.of(chat, n).type(text)
  }

  stop(chat: string, n: number) {
    this.of(chat, n).stop()
  }

  clear(chat: string, n: number) {
    this.of(chat, n).clear()
  }

  close(chat: string, n: number) {
    const key = `${chat}/${n}`
    this.all.get(key)?.end()
    this.all.delete(key)
  }

  // Those that were opened and not closed since.
  open(chat: string) {
    return NUMBERS.filter(n => this.all.has(`${chat}/${n}`))
  }

  // What runs in the terminals of a chat.
  running(chat: string) {
    return NUMBERS.flatMap(n => {
      const run = this.all.get(`${chat}/${n}`)?.current
      return run ? [{ n, command: run.command, at: run.at }] : []
    })
  }

  dropDevice(device: string) {
    for (const terminal of this.all.values()) for (const client of terminal.clients) if (client.device === device) client.res.end()
  }

  closeAll() {
    clearInterval(this.beat)
    for (const terminal of this.all.values()) {
      terminal.stop(true)
      for (const client of terminal.clients) client.res.end()
    }
  }
}

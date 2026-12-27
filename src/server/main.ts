import { watch } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { Auth } from './auth'
import { ChatIndex, configDir } from './chats'
import { Accounts } from './accounts'
import { createHelper } from './http'
import { Live } from './live'
import { moveOldData } from './move'
import { Notifier } from './notify'
import { Push } from './push'
import { isSignedIn, Runs } from './runs'
import { appFolders, Started } from './started'
import { Tailnet } from './tailnet'
import { Terminals } from './terminal'
import { draw, harmless } from './window'

const { values } = parseArgs({ options: { port: { type: 'string', default: '4517' }, url: { type: 'string' }, local: { type: 'boolean', default: false } } })
const port = Number(values.port)
function fail(text: string): never {
  console.error(text)
  process.exit(1)
}
if (!Number.isInteger(port) || port < 1 || port > 65535) fail('--port must be a number from 1 to 65535.')
if (values.url && !(URL.canParse(values.url) && new URL(values.url).protocol === 'https:')) fail('--url must be an address that starts with https://')

await moveOldData(configDir(), port)
const auth = new Auth(join(configDir(), 'claudia', 'devices.json'))
const index = new ChatIndex(new Started(join(configDir(), 'claudia', 'started.json'), appFolders))
const runs = new Runs(index)
void runs.uploads.tidy()
const live = new Live(index, runs)
const terminals = new Terminals(index)
const webDir = join(dirname(fileURLToPath(import.meta.url)), 'web')
const push = new Push(join(configDir(), 'claudia', 'push.json'))
const notifier = new Notifier(auth, push, index, live, runs)
// With --url something else brings the phone here; with --local nothing does.
const tailnet = values.url || values.local ? undefined : new Tailnet(port, {
  url: () => {
    problem = undefined
    // A phone that is paired already needs no code.
    if (!hasShown && auth.list().length === 0) showCode()
    show()
  },
  problem: text => {
    problem = text
    show()
  },
})
const publicUrl = () => (values.url ? new URL(values.url).origin : tailnet?.url)
const server = createHelper({ auth, index, live, runs, terminals, accounts: new Accounts(), push, notifier, webDir, port, publicUrl })

// The window: drawn anew whenever something changes, and a plain log elsewhere.
const isWindow = process.stdout.isTTY === true
let hasShown = false
let problem: string | undefined
let news: string | undefined
let isNew = false
let lastError: string | undefined
let code: string | undefined
let isExpired = false
let shown = ''
const lastOpen = new Map<string, number>()

function show() {
  const endsAt = auth.codeEndsAt
  if (code && !endsAt) {
    code = undefined
    isExpired = true
  }
  const phones = auth.list().map(d => {
    const isOpen = live.hasOpen(d.id)
    if (isOpen) lastOpen.set(d.id, Date.now())
    return { id: d.id, name: d.name, isOpen, seenAt: Math.max(d.seenAt ?? 0, lastOpen.get(d.id) ?? 0) || undefined }
  })
  const text = draw({
    phones, problem, isSignedOut: !isSignedIn(), news, isNew, isExpired, error: lastError, url: publicUrl(), local: `http://localhost:${port}`, isLocalOnly: values.local,
    code: code && endsAt ? { text: code, endsAt } : undefined, width: process.stdout.columns ?? 100, isPlain: !isWindow,
  })
  if (text === shown) return
  shown = text
  process.stdout.write(isWindow ? `\x1b[H\x1b[2J\x1b[3J${text}` : text)
}

function showCode() {
  hasShown = true
  isExpired = false
  news = undefined
  isNew = false
  code = auth.newCode()
  show()
}
auth.onChange = change => {
  if (change) {
    code = undefined
    isExpired = false
    isNew = change.paired !== undefined
    if (change.paired !== undefined) news = `${harmless(change.paired)} is paired. You can use Claude on it now.`
    // The code shown here, if any, no longer counts.
    if (change.showing !== undefined) news = `${harmless(change.showing)} is showing a code to pair another device.`
  }
  show()
}
live.onWatch = show
if (isWindow) {
  process.stdout.on('resize', () => {
    shown = ''
    show()
  })
  // A problem goes into the window, rather than across it.
  console.error = (...said: unknown[]) => {
    lastError = `${said.join(' ')} (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
    show()
  }
}
// For the minutes left, the code's end, the days since a phone was used and a
// login that comes or goes.
setInterval(() => {
  if (isWindow || code) show()
}, 30_000).unref()

server.on('error', (e: NodeJS.ErrnoException) => {
  process.stderr.write(e.code === 'EADDRINUSE' ? `\n  Claudia is already running in another window (port ${port} is taken).\n` : `\n  ${e.message}\n`)
  process.exit(1)
})
// This PC only. Tailscale Serve brings the phone's requests here.
server.listen(port, '127.0.0.1', () => {
  if (tailnet) tailnet.start()
  else if (auth.list().length === 0) showCode()
  show()
})

function quit() {
  tailnet?.close()
  notifier.close()
  runs.close()
  terminals.closeAll()
  live.close()
  server.close()
  process.exit(0)
}
process.on('SIGINT', quit)
process.on('SIGTERM', quit)
// The window was closed.
process.on('SIGHUP', quit)
// A newer one takes over, see older.mjs. Windows has no gentler signal for it.
try {
  const note = `.claudia-stop-${process.pid}`
  watch(join(webDir, '..', '..', 'node_modules'), (_, name) => { if (name === note) quit() }).on('error', () => undefined)
} catch {
  // Then it is ended from outside.
}
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  process.stdin.on('data', key => {
    const pressed = key.toString().toLowerCase()
    if (pressed === 'p' && (publicUrl() || values.local)) showCode()
    if (pressed === 'h' && code) {
      code = undefined
      auth.dropCode()
    }
    if (pressed === 'q' || pressed === '\u0003') quit()
  })
}

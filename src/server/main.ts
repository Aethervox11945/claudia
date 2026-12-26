import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import qrcode from 'qrcode-generator'

import { Auth } from './auth'
import { ChatIndex, configDir } from './chats'
import { Accounts } from './accounts'
import { createHelper } from './http'
import { Live } from './live'
import { Notifier } from './notify'
import { Push } from './push'
import { Runs } from './runs'
import { Tailnet } from './tailnet'

const { values } = parseArgs({ options: { port: { type: 'string', default: '4517' }, url: { type: 'string' }, local: { type: 'boolean', default: false } } })
const port = Number(values.port)
function fail(text: string): never {
  console.error(text)
  process.exit(1)
}
if (!Number.isInteger(port) || port < 1 || port > 65535) fail('--port must be a number from 1 to 65535.')
if (values.url && !(URL.canParse(values.url) && new URL(values.url).protocol === 'https:')) fail('--url must be an address that starts with https://')

const auth = new Auth(join(configDir(), 'claude-phone', 'devices.json'))
const index = new ChatIndex()
const runs = new Runs(index)
void runs.uploads.tidy()
const live = new Live(index, runs)
const webDir = join(dirname(fileURLToPath(import.meta.url)), 'web')
const push = new Push(join(configDir(), 'claude-phone', 'push.json'))
const notifier = new Notifier(auth, push, index, live, runs)
// With --url something else brings the phone here; with --local nothing does.
const tailnet = values.url || values.local ? undefined : new Tailnet(port, {
  url: url => {
    console.log(`\n  Your phone can connect at ${url}`)
    showCode()
  },
  problem: text => {
    console.log(`\n  ${text}`)
    if (!hasShown) showCode()
  },
})
const publicUrl = () => (values.url ? new URL(values.url).origin : tailnet?.url)
const server = createHelper({ auth, index, live, runs, accounts: new Accounts(), push, notifier, webDir, port, publicUrl })
let hasShown = false

function showCode() {
  const code = auth.newCode()
  const address = publicUrl()
  const typed = `${code.slice(0, 5)}-${code.slice(5)}`
  hasShown = true
  if (address) {
    // Behind a #, the code never reaches a server log.
    const qr = qrcode(0, 'M')
    qr.addData(`${address}/#pair=${code}`)
    qr.make()
    console.log(`\n${qr.createASCII(1, 2)}\n`)
    console.log(`  Scan to pair, or open ${address} and enter ${typed}`)
  } else console.log(`\n  On this PC only: open http://localhost:${port} and enter ${typed}`)
  console.log('  The code works once, for 10 minutes.')
  if (process.stdin.isTTY) console.log('  Press P for a new code, Q to quit.\n')
}

server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is taken. Is Claude Phone already running?` : e.message)
  process.exit(1)
})
// This PC only. Tailscale Serve brings the phone's requests here.
server.listen(port, '127.0.0.1', () => {
  console.log('Claude Phone is running.')
  if (tailnet) tailnet.start()
  else showCode()
})

function quit() {
  tailnet?.close()
  notifier.close()
  runs.close()
  live.close()
  server.close()
  process.exit(0)
}
process.on('SIGINT', quit)
process.on('SIGTERM', quit)
// The window was closed.
process.on('SIGHUP', quit)
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  process.stdin.on('data', key => {
    const pressed = key.toString().toLowerCase()
    if (pressed === 'p') showCode()
    if (pressed === 'q' || pressed === '\u0003') quit()
  })
}

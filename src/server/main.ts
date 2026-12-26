import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import qrcode from 'qrcode-generator'

import { Auth } from './auth'
import { ChatIndex, configDir } from './chats'
import { Accounts } from './accounts'
import { createHelper } from './http'
import { Live } from './live'
import { Runs } from './runs'

const { values } = parseArgs({ options: { port: { type: 'string', default: '4517' }, url: { type: 'string' } } })
const port = Number(values.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port must be a number from 1 to 65535.')
if (values.url && new URL(values.url).protocol !== 'https:') throw new Error('--url must start with https://')

const auth = new Auth(join(configDir(), 'claude-phone', 'devices.json'))
const index = new ChatIndex()
const runs = new Runs(index)
const live = new Live(index, runs)
const webDir = join(dirname(fileURLToPath(import.meta.url)), 'web')
const server = createHelper({ auth, index, live, runs, accounts: new Accounts(), webDir, port, publicUrl: values.url })

function showCode() {
  const code = auth.newCode()
  const address = values.url ? new URL(values.url).origin : `http://localhost:${port}`
  // Behind a #, the code never reaches a server log.
  const qr = qrcode(0, 'M')
  qr.addData(`${address}/#pair=${code}`)
  qr.make()
  console.log(`\n${qr.createASCII(1, 2)}\n`)
  console.log(`  Scan to pair, or open ${address} and enter ${code.slice(0, 5)}-${code.slice(5)}`)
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
  showCode()
})

function quit() {
  runs.close()
  live.close()
  server.close()
  process.exit(0)
}
process.on('SIGINT', quit)
process.on('SIGTERM', quit)
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  process.stdin.on('data', key => {
    const pressed = key.toString().toLowerCase()
    if (pressed === 'p') showCode()
    if (pressed === 'q' || pressed === '\u0003') quit()
  })
}

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { choosePort, Tailnet } from '../src/server/tailnet'

// A stand-in for the tailscale program: Tailscale is not on the test PC.
const dir = mkdtempSync(join(tmpdir(), 'phone-s-'))
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
const fake = join(dir, 'tailscale.mjs')
const setup = join(dir, 'setup.json')
const calls = join(dir, 'calls.txt')
writeFileSync(fake, `
import { appendFileSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
const s = JSON.parse(readFileSync(${JSON.stringify(setup)}, 'utf8'))
if (args[0] === 'status') { if (!s.status) { console.error('failed to connect'); process.exit(1) } console.log(JSON.stringify(s.status)) }
else if (args[1] === 'status') console.log(JSON.stringify(s.serve ?? null))
else {
  appendFileSync(${JSON.stringify(calls)}, args.join(' ') + ' pid=' + process.pid + '\\n')
  if (s.refuse) { console.error(s.refuse); process.exit(1) }
  if (s.ask) console.log('Serve is not enabled on your tailnet.\\nTo enable, visit:\\n\\n         https://login.tailscale.com/f/serve?node=abc\\n')
  setTimeout(() => console.log('Available within your tailnet:\\n\\nhttps://my-pc.example.ts.net' + (args[1] === '--https=443' ? '' : ':' + args[1].slice(8)) + '/\\n|-- proxy ' + args[2]), s.ask ? 300 : 0)
  setInterval(() => {}, 1000)
}
`)
const RUNNING = { BackendState: 'Running', Self: { DNSName: 'my-pc.example.ts.net.' } }
const HERE = 'http://127.0.0.1:4517'
const web = (port: number, Proxy: string) => ({ TCP: { [port]: { HTTPS: true } }, Web: { [`my-pc.example.ts.net:${port}`]: { Handlers: { '/': { Proxy } } } } })

function start(value: object, find = () => [process.execPath, fake]) {
  writeFileSync(setup, JSON.stringify(value))
  writeFileSync(calls, '')
  const heard: string[] = []
  const tailnet = new Tailnet(4517, { url: u => void heard.push(u), problem: p => void heard.push(p) }, find, 300)
  tailnet.start()
  const hears = async (count: number) => {
    for (let i = 0; i < 200 && heard.length < count; i++) await new Promise(r => setTimeout(r, 40))
    assert.ok(heard.length >= count, `heard only: ${heard.join(' | ')}`)
  }
  return { tailnet, heard, hears }
}
const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test('a port that is taken, or open to the internet, is never used', () => {
  const name = 'my-pc.example.ts.net'
  assert.deepEqual(choosePort(null, name, HERE), { port: 443, isOurs: false })
  assert.deepEqual(choosePort(web(443, HERE), name, HERE), { port: 443, isOurs: true })
  assert.deepEqual(choosePort(web(443, 'http://127.0.0.1:3000'), name, HERE), { port: 8443, isOurs: false })
  assert.deepEqual(choosePort({ ...web(443, HERE), AllowFunnel: { [`${name}:443`]: true } }, name, HERE), { port: 8443, isOurs: false })
  assert.deepEqual(choosePort({ Foreground: { a: web(443, 'http://127.0.0.1:3000') } }, name, HERE), { port: 8443, isOurs: false })
  assert.equal(choosePort({ TCP: { 443: {}, 8443: {}, 10443: {} } }, name, HERE), undefined)
})

test('it serves this port over https, and ends with the helper', async () => {
  const { tailnet, heard, hears } = start({ status: RUNNING })
  await hears(1)
  assert.deepEqual(heard, ['https://my-pc.example.ts.net'])
  const [, args, pid] = /^(.*) pid=(\d+)/.exec(readFileSync(calls, 'utf8'))!
  assert.equal(args, `serve --https=443 ${HERE}`)
  assert.ok(isAlive(Number(pid)))
  tailnet.close()
  for (let i = 0; i < 50 && isAlive(Number(pid)); i++) await new Promise(r => setTimeout(r, 40))
  assert.ok(!isAlive(Number(pid)))
})

test('it passes on the link when Tailscale wants an OK, and goes on after it', async () => {
  const { tailnet, heard, hears } = start({ status: RUNNING, ask: true })
  await hears(2)
  assert.match(heard[0]!, /needs your OK once.* https:\/\/login\.tailscale\.com\/f\/serve\?node=abc$/)
  assert.equal(heard[1], 'https://my-pc.example.ts.net')
  tailnet.close()
})

test('a problem is told once, and it connects when that is over', async () => {
  const none = start({}, () => [join(dir, 'no-such-program')])
  await none.hears(1)
  assert.match(none.heard[0]!, /isn't installed/)
  none.tailnet.close()

  const { tailnet, heard, hears } = start({})
  await hears(1)
  assert.match(heard[0]!, /isn't running/)
  await new Promise(r => setTimeout(r, 1200))
  assert.equal(heard.length, 1)
  writeFileSync(setup, JSON.stringify({ status: { BackendState: 'NeedsLogin' } }))
  await hears(2)
  assert.match(heard[1]!, /isn't connected/)
  writeFileSync(setup, JSON.stringify({ status: RUNNING, serve: web(443, 'http://127.0.0.1:3000') }))
  await hears(3)
  assert.equal(heard[2], 'https://my-pc.example.ts.net:8443')
  tailnet.close()
  assert.ok(existsSync(calls))
})

test('a refusal is told in the words of Tailscale', async () => {
  const { tailnet, heard, hears } = start({ status: RUNNING, refuse: 'error: access denied' })
  await hears(1)
  assert.match(heard[0]!, /did not start: error: access denied/)
  tailnet.close()
})

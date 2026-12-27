import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { Auth } from '../src/server/auth'
import { ChatIndex } from '../src/server/chats'
import { Accounts } from '../src/server/accounts'
import { createHelper } from '../src/server/http'
import { Live } from '../src/server/live'
import { Notifier } from '../src/server/notify'
import { Push } from '../src/server/push'
import { Runs } from '../src/server/runs'
import { picture, prompt, says, toText, withImages } from './lines'

const config = mkdtempSync(join(tmpdir(), 'phone-h-'))
process.env.CLAUDE_CONFIG_DIR = config
const ID = '11111111-1111-4111-8111-111111111111'
const project = join(config, 'projects', 'C--work')
const chatFile = join(project, `${ID}.jsonl`)
const deviceFile = join(config, 'claudia', 'devices.json')

const PUBLIC = 'https://my-pc.example.ts.net'
let port: number
let server: ReturnType<typeof createHelper>
const auth = new Auth(deviceFile)
const index = new ChatIndex()
const runs = new Runs(index)
const live = new Live(index, runs)
const push = new Push(join(config, 'claudia', 'push.json'))
const notifier = new Notifier(auth, push, index, live, runs)
const accounts = new Accounts(async () => undefined)

type Answer = { status: number; headers: Record<string, any>; body: string }
const ask = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
  new Promise<Answer>((done, fail) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: { host: `localhost:${port}`, ...headers } }, res => {
      let text = ''
      res.on('data', d => (text += d)).on('end', () => done({ status: res.statusCode!, headers: res.headers, body: text }))
    })
    req.on('error', fail)
    req.end(body)
  })
const post = (origin = `http://localhost:${port}`) => ({ origin, 'x-claudia': '1', 'content-type': 'application/json' })
const pair = (code: string, headers: Record<string, string> = post()) => ask('POST', '/api/pair', headers, JSON.stringify({ code, name: 'Test' }))

before(async () => {
  mkdirSync(project, { recursive: true })
  writeFileSync(chatFile, toText([{ ...prompt('Fix the login'), cwd: 'C:\\work', sessionId: ID }, says('Done')]))
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise(r => probe.once('listening', r))
  port = (probe.address() as AddressInfo).port
  await new Promise(r => probe.close(r))
  server = createHelper({ auth, index, live, runs, accounts, push, notifier, webDir: 'dist/web', port, publicUrl: () => PUBLIC })
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
})
after(() => {
  live.close()
  server.close()
  rmSync(config, { recursive: true, force: true })
})

async function paired(headers?: Record<string, string>) {
  const answer = await pair(auth.newCode(), headers)
  assert.equal(answer.status, 200)
  return answer.headers['set-cookie'][0] as string
}

test('nothing about chats is given without pairing', async () => {
  for (const path of ['/api/devices', '/api/events', `/api/chats/${ID}/messages`, `/api/chats/${ID}/line?at=0`, `/api/chats/${ID}/image?at=0&i=0`, `/api/chats/${ID}/files?at=0`, `/api/chats/${ID}/file?at=0&i=0`, ...['terminal?n=1', 'changes', 'change?path=x', 'folder?path=', 'open?path=x', 'tasks', 'task?id=x'].map(p => `/api/chats/${ID}/${p}`), '/api/nope'])
    assert.equal((await ask('GET', path)).status, 401, path)
  assert.equal((await ask('GET', '/api/devices', { cookie: 'claudia=wrong' })).status, 401)
  assert.equal((await ask('GET', '/')).status, 200)
})

test('unknown hosts are refused', async () => {
  for (const host of ['evil.example', `evil.example:${port}`, 'localhost', '127.0.0.1:1'])
    assert.equal((await ask('GET', '/', { host })).status, 421, host)
  assert.equal((await ask('GET', '/', { host: 'my-pc.example.ts.net' })).status, 200)
  // What comes through Tailscale from the open internet, even with the right name.
  assert.equal((await ask('GET', '/', { host: 'my-pc.example.ts.net', 'tailscale-funnel-request': '?1' })).status, 403)
})

test('cross-site requests are refused, even with a good code', async () => {
  const code = auth.newCode()
  const { origin, ...noOrigin } = post()
  assert.ok(origin)
  assert.equal((await pair(code, post('https://evil.example'))).status, 403)
  assert.equal((await pair(code, noOrigin)).status, 403)
  assert.equal((await pair(code, { origin: `http://localhost:${port}`, 'content-type': 'application/json' })).status, 403)
  assert.equal((await pair(code, { ...post(), 'content-type': 'text/plain' })).status, 415)
  assert.equal((await pair(code)).status, 200)
})

test('the cookie is locked down, and only a hash of the key is stored', async () => {
  const local = await paired()
  assert.match(local, /HttpOnly; SameSite=Strict/)
  const remote = await paired({ ...post(PUBLIC), host: 'my-pc.example.ts.net' })
  assert.match(remote, /; Secure$/)
  const key = /=([^;]+)/.exec(remote)![1]!
  assert.ok(!readFileSync(deviceFile, 'utf8').includes(key))
})

test('a pairing code works once, for 10 minutes, and dies after 5 wrong tries', () => {
  let now = 1_000_000
  const a = new Auth(join(config, 'other.json'), () => now)
  assert.equal(a.pair('AAAAAAAAAA', 'x'), undefined)
  const once = a.newCode()
  assert.ok(a.pair(`${once.slice(0, 5)}-${once.slice(5).toLowerCase()}`, 'x'))
  assert.equal(a.pair(once, 'x'), undefined)
  const late = a.newCode()
  now += 10 * 60_000
  assert.equal(a.pair(late, 'x'), undefined)
  const guessed = a.newCode()
  for (let i = 0; i < 5; i++) assert.equal(a.pair('0000000000', 'x'), undefined)
  assert.equal(a.pair(guessed, 'x'), undefined)
  const fourWrong = a.newCode()
  for (let i = 0; i < 4; i++) a.pair('0000000000', 'x')
  assert.ok(a.pair(fourWrong, 'x'))
})

test('every answer carries the strict policy, and paths stay inside', async () => {
  for (const path of ['/', '/api/devices', '/nope']) {
    const { headers } = await ask('GET', path)
    assert.match(headers['content-security-policy'], /default-src 'none'; script-src 'self'/)
    assert.doesNotMatch(headers['content-security-policy'], /unsafe/)
    assert.equal(headers['x-content-type-options'], 'nosniff')
  }
  const cookie = (await paired()).split(';')[0]!
  for (const path of ['/../package.json', '/..%2fpackage.json', '/server.mjs', '/api/chats/..%2f..%2fx/messages', '/api/chats/abc/messages'])
    assert.equal((await ask('GET', path, { cookie })).status, 404, path)
  assert.equal((await ask('GET', `/api/chats/${ID}/messages?before=-1`, { cookie })).status, 400)
})

function listen(cookie: string, path: string, headers: Record<string, string> = {}) {
  let text = ''
  let isEnded = false
  const req = request({ host: '127.0.0.1', port, path, headers: { host: `localhost:${port}`, cookie, ...headers } }, res => {
    res.on('data', d => (text += d)).on('close', () => (isEnded = true))
  })
  req.on('error', () => (isEnded = true))
  req.end()
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50))
    assert.ok(check(), `nothing matched in: ${text.slice(0, 500)}`)
  }
  return { until, text: () => text, ended: () => isEnded, close: () => req.destroy() }
}

test('live updates resume where they stopped, and stop costing anything after', async () => {
  const cookie = (await paired()).split(';')[0]!
  const page = JSON.parse((await ask('GET', `/api/chats/${ID}/messages`, { cookie })).body)
  assert.deepEqual(page.items.map((i: any) => i.text), ['Fix the login', 'Done'])
  const first = listen(cookie, `/api/events?chat=${ID}&from=${page.end}`)
  await first.until(() => first.text().includes('"folder":"work"'))
  appendFileSync(chatFile, toText([says('while watching')]))
  await first.until(() => first.text().includes('while watching'))
  const position = /id: (\d+)/.exec(first.text())![1]!
  first.close()
  appendFileSync(chatFile, toText([says('while asleep')]))
  const second = listen(cookie, `/api/events?chat=${ID}&from=0`, { 'last-event-id': position })
  await second.until(() => second.text().includes('while asleep'))
  assert.ok(!second.text().includes('while watching'))
  second.close()
  for (let i = 0; i < 40 && live.watching > 0; i++) await new Promise(r => setTimeout(r, 25))
  assert.equal(live.watching, 0)
})

test('a removed device is cut off at once', async () => {
  const cookie = (await paired()).split(';')[0]!
  const current = JSON.parse((await ask('GET', '/api/devices', { cookie })).body).devices.find((d: any) => d.isCurrent).id
  const stream = listen(cookie, '/api/events')
  await stream.until(() => stream.text().includes('event: chats'))
  assert.equal((await ask('DELETE', `/api/devices/${current}`, { cookie })).status, 403)
  assert.equal((await ask('DELETE', `/api/devices/${current}`, { cookie, ...post() })).status, 200)
  await stream.until(stream.ended)
  assert.equal((await ask('GET', '/api/devices', { cookie })).status, 401)
})

test('images come as they are, and are not kept', async () => {
  const cookie = (await paired()).split(';')[0]!
  const { end } = JSON.parse((await ask('GET', `/api/chats/${ID}/messages`, { cookie })).body)
  appendFileSync(chatFile, toText([withImages('', [picture(Buffer.from('89504e470d0a1a0a', 'hex'))])]))
  const image = await ask('GET', `/api/chats/${ID}/image?at=${end}&i=0`, { cookie })
  assert.equal(image.status, 200)
  assert.equal(image.headers['content-type'], 'image/png')
  assert.equal(image.headers['cache-control'], 'no-store')
  assert.equal(image.headers['x-content-type-options'], 'nosniff')
  assert.equal((await ask('GET', `/api/chats/${ID}/image?at=${end}&i=1`, { cookie })).status, 404)
  assert.equal((await ask('GET', `/api/chats/${ID}/image?at=${end}&i=-1`, { cookie })).status, 400)
})

test('removing another device leaves this one, and removing this one clears its cookie', async () => {
  const mine = (await paired()).split(';')[0]!
  const other = (await paired()).split(';')[0]!
  const list = async (cookie: string) => JSON.parse((await ask('GET', '/api/devices', { cookie })).body).devices as any[]
  const devices = await list(mine)
  assert.equal(devices.filter(d => d.isCurrent).length, 1)
  assert.ok(devices.every(d => !('hash' in d)))
  assert.ok(devices.find(d => d.isCurrent).seenAt > 0)
  const otherId = (await list(other)).find(d => d.isCurrent).id
  const remove = (id: string) => ask('DELETE', `/api/devices/${id}`, { cookie: mine, ...post() })
  assert.equal((await remove(otherId)).headers['set-cookie'], undefined)
  assert.equal((await ask('GET', '/api/devices', { cookie: other })).status, 401)
  assert.equal((await remove(otherId)).status, 404)
  assert.match((await remove(devices.find(d => d.isCurrent).id)).headers['set-cookie'][0], /^claudia=;.*Max-Age=0/)
  assert.equal((await ask('GET', '/api/devices', { cookie: mine })).status, 401)
  // Removals last over a restart.
  assert.equal(new Auth(deviceFile).list().some(d => d.id === otherId), false)
})

test('the home screen icons are there', async () => {
  const { icons } = JSON.parse((await ask('GET', '/app.webmanifest')).body)
  for (const src of [...icons.map((i: any) => i.src), '/icon-180.png']) {
    const icon = await ask('GET', src)
    assert.equal(icon.status, 200, src)
    assert.equal(icon.headers['content-type'], 'image/png')
  }
})

test('sending, stopping and answering need a paired device and this very page', async () => {
  const cookie = (await paired()).split(';')[0]!
  for (const act of ['send', 'stop', 'answer', 'take']) {
    const path = `/api/chats/${ID}/${act}`
    assert.equal((await ask('POST', path, post(), '{}')).status, 401)
    assert.equal((await ask('POST', path, { cookie, 'content-type': 'application/json' }, '{}')).status, 403)
    assert.equal((await ask('POST', path, { cookie, ...post('https://evil.example') }, '{}')).status, 403)
    assert.equal((await ask('POST', path, { cookie, ...post(), 'content-type': 'text/plain' }, '{}')).status, 415)
    assert.equal((await ask('GET', path, { cookie })).status, 404)
  }
  const send = (body: object, chat = ID) => ask('POST', `/api/chats/${chat}/send`, { cookie, ...post() }, JSON.stringify(body))
  const id = '00000000-0000-4000-8000-00000000000a'
  assert.equal((await send({ id: 'x', text: 'hi' })).status, 400)
  assert.equal((await send({ id, text: ' ' })).status, 400)
  assert.equal((await send({ id, text: 'x'.repeat(100_001) })).status, 400)
  assert.equal((await send({ id, text: 'hi' }, '00000000-0000-4000-8000-0000000000ff')).status, 404)
  const stale = await ask('POST', `/api/chats/${ID}/answer`, { cookie, ...post() }, JSON.stringify({ ask: 'gone', choice: 'allow' }))
  assert.equal(stale.status, 409)
  assert.match(stale.body, /already answered/)
})

test('accounts need a paired device and this very page', async () => {
  const cookie = (await paired()).split(';')[0]!
  assert.equal((await ask('GET', '/api/accounts')).status, 401)
  assert.equal((await ask('GET', '/api/accounts', { cookie })).status, 200)
  const path = '/api/accounts/switch'
  assert.equal((await ask('POST', path, post(), '{}')).status, 401)
  assert.equal((await ask('POST', path, { cookie, 'content-type': 'application/json' }, '{}')).status, 403)
  assert.equal((await ask('POST', path, { cookie, ...post('https://evil.example') }, '{}')).status, 403)
  assert.equal((await ask('GET', path, { cookie })).status, 404)
  assert.equal((await ask('POST', path, { cookie, ...post() }, '{"id":"../x"}')).status, 409)
})

test('a phone paired under the old name stays paired, and gets the new cookie', async () => {
  const key = (await paired()).split(';')[0]!.split('=')[1]!
  const first = await ask('GET', '/api/devices', { cookie: `claude_phone=${key}` })
  assert.equal(first.status, 200)
  const set = first.headers['set-cookie'] as unknown as string[]
  assert.ok(set[0]!.startsWith(`claudia=${key}; Path=/; HttpOnly; SameSite=Strict`))
  assert.match(set[1]!, /^claude_phone=;.*Max-Age=0/)
  assert.equal((await ask('GET', '/api/devices', { cookie: `claudia=${key}` })).headers['set-cookie'], undefined)
  assert.equal((await ask('GET', '/api/devices', { cookie: 'claude_phone=wrong' })).status, 401)
})

test('a paired phone can bring in more, and its code ends when it is put away', async () => {
  const cookie = (await paired()).split(';')[0]!
  const post2 = (path: string, body: object, headers: Record<string, string> = { cookie, ...post() }) => ask('POST', path, headers, JSON.stringify(body))
  // Nobody else can ask for one.
  assert.equal((await post2('/api/pair/code', {}, post())).status, 401)
  assert.equal((await post2('/api/pair/code', {}, { cookie, 'content-type': 'application/json' })).status, 403)
  const heard: unknown[] = []
  const was = auth.onChange
  auth.onChange = news => void heard.push(news)
  const made = async () => JSON.parse((await post2('/api/pair/code', {})).body)
  const first = await made()
  assert.equal(heard.length, 1)
  assert.match(JSON.stringify(heard[0]), /showing/)
  assert.ok(first.qr.length >= 21 && first.qr.every((row: string) => row.length === first.qr.length && /^[01]+$/.test(row)))
  assert.equal((await pair(first.code)).status, 200)
  assert.equal((await pair(first.code)).status, 403)
  const second = await made()
  // Putting an older one away leaves this one.
  await post2('/api/pair/stop', { code: first.code })
  assert.equal((await pair(second.code)).status, 200)
  const third = await made()
  await post2('/api/pair/stop', { code: third.code })
  assert.equal((await pair(third.code)).status, 403)
  auth.onChange = was
  // All of them stay paired, each under a name of its own.
  assert.equal((await ask('GET', '/api/devices', { cookie })).status, 200)
  const names = auth.list().map(d => d.name)
  assert.equal(new Set(names).size, names.length)
})

test('a file that Claude names is sent, and can do nothing as a page', async () => {
  const cookie = (await paired()).split(';')[0]!
  const folder = join(config, 'work')
  mkdirSync(folder, { recursive: true })
  const real = join(tmpdir(), `phone-page-${process.pid}.html`)
  writeFileSync(real, '<script>alert(1)</script>')
  try {
    const at = readFileSync(chatFile).length
    appendFileSync(chatFile, toText([{ ...says(`Wrote \`${real}\``), cwd: folder }]))
    const { files } = JSON.parse((await ask('GET', `/api/chats/${ID}/files?at=${at}`, { cookie })).body)
    assert.equal(files.length, 1)
    const shown = await ask('GET', `/api/chats/${ID}/file?at=${at}&i=0`, { cookie })
    assert.equal(shown.body, '<script>alert(1)</script>')
    assert.match(shown.headers['content-type'], /^text\/plain/)
    assert.match(shown.headers['content-security-policy'], /sandbox/)
    const saved = await ask('GET', `/api/chats/${ID}/file?at=${at}&i=0&save=1`, { cookie })
    assert.match(saved.headers['content-disposition'], /^attachment/)
    assert.equal((await ask('GET', `/api/chats/${ID}/file?at=${at}&i=1`, { cookie })).status, 404)
    assert.equal((await ask('GET', `/api/chats/${ID}/file?at=${at + 3}&i=0`, { cookie })).status, 404)
  } finally {
    rmSync(real, { force: true })
  }
})

test('the terminal needs a paired phone and its own page', async () => {
  const body = JSON.stringify({ n: 1, what: 'run', id: '22222222-2222-4222-8222-222222222222', text: 'echo hi' })
  const path = `/api/chats/${ID}/terminal`
  assert.equal((await ask('POST', path, post(), body)).status, 401)
  const cookie = (await paired()).split(';')[0]!
  assert.equal((await ask('POST', path, { ...post('https://evil.example'), cookie }, body)).status, 403)
  assert.equal((await ask('POST', path, { origin: `http://localhost:${port}`, 'content-type': 'application/json', cookie }, body)).status, 403)
  for (const wrong of [{ n: 0 }, { n: 99 }, { what: 'other' }, { id: 'x' }, { text: '' }, { text: 'x'.repeat(8001) }, { text: 7 }])
    assert.equal((await ask('POST', path, { ...post(), cookie }, JSON.stringify({ ...JSON.parse(body), ...wrong }))).status, 400, JSON.stringify(wrong).slice(0, 40))
  assert.equal((await ask('GET', `${path}?n=9`, { cookie })).status, 400)
  assert.equal((await ask('GET', `/api/chats/${ID}/open?path=..%2F..%2Fx`, { cookie })).status, 404)
})

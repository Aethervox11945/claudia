import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import type { Server } from 'node:http'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

import { Accounts } from '../src/server/accounts'
import { Auth } from '../src/server/auth'
import { ChatIndex } from '../src/server/chats'
import { createHelper } from '../src/server/http'
import { Live } from '../src/server/live'
import { Notifier, toPreview } from '../src/server/notify'
import { isPushService, Push, seal, toSubscription } from '../src/server/push'
import { Runs } from '../src/server/runs'
import { isolatedEnv, startMockApi } from './mock-api'
import type { Block } from './mock-api'
import { prompt, says, toText } from './lines'
import { startPushService } from './push-service'

const root = mkdtempSync(join(tmpdir(), 'phone-p-'))
const config = join(root, 'config')
const cwd = join(root, 'shop')
mkdirSync(join(config, 'sessions'), { recursive: true })
mkdirSync(cwd)
process.env.CLAUDE_CONFIG_DIR = config
const CHAT = randomUUID()
const project = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(project, { recursive: true })
const first = { ...prompt('Fix the till'), cwd, sessionId: CHAT }
writeFileSync(join(project, `${CHAT}.jsonl`), toText([first, { ...says('Yes'), parentUuid: first.uuid, cwd, sessionId: CHAT }]))

const deviceFile = join(config, 'claude-phone', 'devices.json')
const auth = new Auth(deviceFile)
const index = new ChatIndex()
let api: Awaited<ReturnType<typeof startMockApi>>
const runs = new Runs(index, () => isolatedEnv(config, api.url), () => true)
const live = new Live(index, runs)
const push = new Push(join(config, 'claude-phone', 'push.json'), endpoint => endpoint.startsWith('http://127.0.0.1:'), [50])
const notifier = new Notifier(auth, push, index, live, runs, { every: 40, settle: 250, again: 400 })
let phone: Awaited<ReturnType<typeof startPushService>>
let server: Server
let origin = ''
let cookie = ''
const call = async (method: string, path: string, body?: object) => {
  const res = await fetch(origin + path, {
    method, headers: { cookie, origin, 'x-claude-phone': '1', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: res.status, body: (await res.json()) as any }
}
const until = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 300 && !check(); i++) await new Promise(r => setTimeout(r, 40))
  assert.ok(check(), what)
}
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

before(async () => {
  api = await startMockApi((body: any): Block[] => {
    const text = JSON.stringify(body.messages.filter((m: any) => m.role === 'user').at(-1).content)
    if (text.includes('do: run') && !text.includes('tool_result')) return [{ type: 'tool_use', id: `toolu_${randomUUID().slice(0, 8)}`, name: 'Bash', input: { command: 'touch top-secret.txt' } }]
    if (text.includes('do: talk')) return [{ type: 'text', text: 'one two three four five '.repeat(20), slowly: true }]
    return [{ type: 'text', text: 'Done.' }]
  })
  phone = await startPushService()
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise(r => probe.once('listening', r))
  const { port } = probe.address() as AddressInfo
  await new Promise(r => probe.close(r))
  origin = `http://localhost:${port}`
  server = createHelper({ auth, index, live, runs, accounts: new Accounts(async () => undefined), push, notifier, webDir: 'dist/web', port })
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
  cookie = `claude_phone=${auth.pair(auth.newCode(), 'Test')}`
})
beforeEach(async () => {
  phone.got.length = 0
  phone.answerWith(201)
  assert.equal((await call('POST', '/api/push', phone.subscription)).status, 200)
})
after(async () => {
  notifier.close()
  runs.close()
  live.close()
  server.close()
  phone.close()
  api.close()
  await pause(500)
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('sealing gives the known answer of RFC 8291', () => {
  const sealed = seal(
    'When I grow up, I want to be a watermelon',
    { endpoint: '', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'),
  )
  assert.equal(sealed.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN')
})

test('the PC only calls real push services', () => {
  for (const good of ['https://web.push.apple.com/abc', 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) assert.ok(isPushService(good), good)
  for (const bad of ['http://web.push.apple.com/x', 'https://push.apple.com.evil.example/x', 'https://evilpush.apple.com.example/', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'file:///c:/x', 'x']) assert.ok(!isPushService(bad), bad)
  assert.equal(toSubscription({ endpoint: 'https://web.push.apple.com/a', keys: { p256dh: 'AAAA', auth: 'AAAA' } }), undefined)
})

test('subscribing needs a paired device and this very page', async () => {
  const headers = { origin, 'x-claude-phone': '1', 'content-type': 'application/json' }
  const send = (h: Record<string, string>, path = '/api/push') => fetch(origin + path, { method: 'POST', headers: h, body: JSON.stringify(phone.subscription) }).then(r => r.status)
  assert.equal(await send(headers), 401)
  assert.equal(await send(headers, '/api/push/test'), 401)
  assert.equal(await send({ ...headers, cookie, origin: 'https://evil.example' }), 403)
  assert.equal((await call('POST', '/api/push', { endpoint: 'https://evil.example/x', keys: phone.subscription.keys })).status, 400)
  const { body } = await call('GET', '/api/push')
  assert.equal(body.isOn, true)
  assert.equal(Buffer.from(body.key, 'base64url').length, 65)
  assert.ok(!JSON.stringify((await call('GET', '/api/devices')).body).includes('secret-address'))
  assert.equal(new Push(join(config, 'claude-phone', 'push.json')).key, push.key, 'the key outlives a restart')
})

test('a question and the end of a phone run are told, without the command', async () => {
  assert.equal((await call('POST', `/api/chats/${CHAT}/send`, { id: randomUUID(), text: 'do: run' })).status, 200)
  await until(() => phone.got.length === 1, 'told about the question')
  const { message, headers, claims } = phone.got[0]!
  assert.ok(!JSON.stringify(message).includes('top-secret'))
  assert.ok(message.at > Date.now() - 60_000)
  assert.deepEqual({ ...message, at: 0 }, { chat: CHAT, title: 'Fix the till', body: 'Allow Claude to run this command?', kind: 'waiting', at: 0 })
  assert.equal(headers.topic, CHAT.replace(/-/g, ''))
  assert.equal(claims.aud, phone.origin)
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 86_400)
  const ask = runs.view(CHAT)!.asks[0]!.id
  await call('POST', `/api/chats/${CHAT}/answer`, { ask, choice: 'deny' })
  await until(() => phone.got.length === 2, 'told about the end')
  assert.equal(phone.got[1]!.message.body, 'Done.')
  await pause(500)
  assert.equal(phone.got.length, 2)
})

test('an answer becomes a line of plain text', () => {
  assert.equal(toPreview('## Result\n\nThe **first** search uses `cache_dir` now, see [the docs](https://x.example).\n\n```ts\nsecret()\n```\n- one\n- two'), 'Result The first search uses cache_dir now, see the docs. one two')
  const long = toPreview('word '.repeat(100))
  assert.ok(long.length <= 181 && long.endsWith('word…'))
})

test('nobody is told about what they stopped', async () => {
  await call('POST', `/api/chats/${CHAT}/send`, { id: randomUUID(), text: 'do: talk' })
  await until(() => (runs.view(CHAT)?.partials.length ?? 0) > 0, 'talking')
  await call('POST', `/api/chats/${CHAT}/stop`, {})
  await until(() => runs.view(CHAT) === null, 'stopped')
  await pause(300)
  assert.equal(phone.got.length, 0)
})

test('a phone showing the chat is only told when a question stays open', async () => {
  const req = request(`${origin}/api/events?chat=${CHAT}&from=0`, { headers: { cookie } }, res => res.resume())
  req.on('error', () => undefined)
  req.end()
  await until(() => live.watching === 1, 'watching')
  await call('POST', `/api/chats/${CHAT}/send`, { id: randomUUID(), text: 'do: run' })
  await until(() => runs.view(CHAT)?.state === 'waiting', 'waiting')
  await pause(150)
  assert.equal(phone.got.length, 0)
  await until(() => phone.got.length === 1, 'told after a while')
  await call('POST', `/api/chats/${CHAT}/answer`, { ask: runs.view(CHAT)!.asks[0]!.id, choice: 'deny' })
  await until(() => runs.view(CHAT) === null, 'ended')
  await pause(200)
  assert.equal(phone.got.length, 1)
  req.destroy()
  await until(() => live.watching === 0, 'gone')
})

test('sessions on the PC: only what stays that way is told, once', async () => {
  const child = spawn(process.execPath, ['-e', "process.stdin.resume().on('end', () => process.exit())"], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true })
  const file = join(config, 'sessions', `${child.pid}.json`)
  const set = async (status: string, wait: number) => {
    writeFileSync(file, JSON.stringify({ pid: child.pid, sessionId: CHAT, cwd, startedAt: 1, status }))
    await pause(wait)
  }
  try {
    await set('idle', 400)
    await set('busy', 120)
    // Answered at the PC right away.
    await set('waiting', 120)
    await set('busy', 400)
    assert.equal(phone.got.length, 0)
    await set('waiting', 700)
    assert.deepEqual(phone.got.map(g => g.message.body), ['Claude needs your answer on the PC'])
    await set('busy', 120)
    await set('idle', 700)
    assert.deepEqual(phone.got.map(g => g.message.body), ['Claude needs your answer on the PC', 'Done.'])
  } finally {
    child.stdin!.end()
    rmSync(file, { force: true })
  }
})

test('a test arrives, a busy service is tried again, and a phone that is gone is forgotten', async () => {
  assert.equal((await call('POST', '/api/push/test', {})).status, 200)
  assert.equal(phone.got[0]!.message.body, 'Notifications work on this device')
  phone.answerWith(503)
  assert.equal((await call('POST', '/api/push/test', {})).status, 502)
  assert.equal(phone.got.length, 3)
  phone.answerWith(410)
  assert.equal((await call('POST', '/api/push/test', {})).status, 409)
  assert.equal((await call('GET', '/api/push')).body.isOn, false)
})

test('turning off and removing a device both end it', async () => {
  assert.equal((await call('DELETE', '/api/push')).status, 200)
  assert.ok(!readFileSync(deviceFile, 'utf8').includes('secret-address'))
  assert.equal((await call('POST', '/api/push/test', {})).status, 409)
  await call('POST', '/api/push', phone.subscription)
  const id = auth.subscribers()[0]!.id
  auth.remove(id)
  assert.equal(auth.subscribers().length, 0)
  assert.ok(!readFileSync(deviceFile, 'utf8').includes('secret-address'))
  cookie = `claude_phone=${auth.pair(auth.newCode(), 'Test')}`
})

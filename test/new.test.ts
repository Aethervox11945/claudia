import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { Accounts } from '../src/server/accounts'
import { Auth } from '../src/server/auth'
import { ChatIndex } from '../src/server/chats'
import { createHelper } from '../src/server/http'
import { Live } from '../src/server/live'
import { Notifier } from '../src/server/notify'
import { Push } from '../src/server/push'
import { Runs } from '../src/server/runs'
import { isolatedEnv, startMockApi } from './mock-api'
import type { Block } from './mock-api'
import { prompt, says, toText } from './lines'

// The whole way from a phone's request to real Claude Code, with a mock API.
const root = mkdtempSync(join(tmpdir(), 'phone-n-'))
const config = join(root, 'config')
const shop = join(root, 'shop')
const gone = join(root, 'gone')
const secret = join(root, 'never-used')
mkdirSync(join(config, 'sessions'), { recursive: true })
for (const dir of [shop, secret]) mkdirSync(dir)
process.env.CLAUDE_CONFIG_DIR = config

const projectOf = (cwd: string) => join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
function oldChat(cwd: string) {
  const sessionId = randomUUID()
  mkdirSync(projectOf(cwd), { recursive: true })
  const first = { ...prompt('Old'), cwd, sessionId }
  writeFileSync(join(projectOf(cwd), `${sessionId}.jsonl`), toText([first, { ...says('Yes'), parentUuid: first.uuid, cwd, sessionId }]))
}

let api: Awaited<ReturnType<typeof startMockApi>>
let isSignedIn = true
const auth = new Auth(join(config, 'claude-phone', 'devices.json'))
const index = new ChatIndex()
const runs = new Runs(index, () => isolatedEnv(config, api.url), () => isSignedIn)
const live = new Live(index, runs)
const push = new Push(join(config, 'claude-phone', 'push.json'))
const notifier = new Notifier(auth, push, index, live, runs)
let server: Server
let origin = ''
let cookie = ''
const call = async (path: string, body?: object) => {
  const res = await fetch(origin + path, {
    headers: { cookie, origin, 'x-claude-phone': '1', 'content-type': 'application/json' },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  })
  return { status: res.status, headers: res.headers, body: (await res.json()) as any }
}

before(async () => {
  oldChat(shop)
  oldChat(gone)
  api = await startMockApi((body: any): Block[] => {
    const text = JSON.stringify(body.messages.filter((m: any) => m.role === 'user').at(-1).content)
    if (text.includes('tool_result')) return [{ type: 'text', text: 'Done.' }]
    if (text.includes('do: file')) return [{ type: 'tool_use', id: `toolu_${randomUUID().slice(0, 8)}`, name: 'Bash', input: { command: 'touch here.txt' } }]
    return [{ type: 'text', text: 'one two three four five six seven eight', slowly: true }]
  })
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise(r => probe.once('listening', r))
  const { port } = probe.address() as AddressInfo
  await new Promise(r => probe.close(r))
  origin = `http://localhost:${port}`
  server = createHelper({ auth, index, live, runs, accounts: new Accounts(async () => undefined), push, notifier, webDir: 'dist/web', port })
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
  cookie = (await call('/api/pair', { code: auth.newCode(), name: 'Test' })).headers.get('set-cookie')!.split(';')[0]!
})
after(() => {
  runs.close()
  live.close()
  server.close()
  server.closeAllConnections()
  api.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
})

async function until<T>(what: string, look: () => T | Promise<T>): Promise<T> {
  for (const end = Date.now() + 20_000; ; ) {
    const found = await look()
    if (found) return found
    if (Date.now() > end) throw new Error(`Waited too long: ${what}`)
    await new Promise(r => setTimeout(r, 20))
  }
}
const idle = () => until('runs to end', () => !runs.isBusy)
const files = () => readdirSync(projectOf(shop)).filter(f => f.endsWith('.jsonl')).length

test('only folders that chats use, and that still exist, are offered', async () => {
  const { body } = await call('/api/folders')
  assert.deepEqual(body.folders.map((f: any) => [f.name, f.path]), [['shop', shop]])
})

test('a worktree is offered as its project', async () => {
  const site = join(root, 'site')
  const worktree = join(site, '.claude', 'worktrees', 'brave-otter')
  mkdirSync(worktree, { recursive: true })
  oldChat(worktree)
  await index.refresh()
  const { body } = await call('/api/folders')
  assert.deepEqual(body.folders.map((f: any) => f.path).sort(), [shop, site].sort())
  const chat = index.folders().length && (await index.refresh()).find(c => c.path === worktree)
  assert.ok(chat && chat.folder === 'site' && chat.project === site)
})

test('how much is asked is changed only from this page, and to what exists', async () => {
  assert.deepEqual((await call('/api/approval')).body, { mode: 'ask' })
  assert.equal((await call('/api/approval', { mode: 'bypassPermissions' })).status, 400)
  const from = (headers: Record<string, string>) => fetch(`${origin}/api/approval`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{"mode":"auto"}' }).then(r => r.status)
  assert.equal(await from({ origin, 'x-claude-phone': '1' }), 401)
  assert.equal(await from({ cookie, origin: 'https://evil.example', 'x-claude-phone': '1' }), 403)
  assert.equal(await from({ cookie, origin }), 403)
  assert.deepEqual((await call('/api/approval')).body, { mode: 'ask' })
})

test('a new chat is there at once, streams, and can be gone on with', async () => {
  const chat = randomUUID()
  const id = randomUUID()
  assert.equal((await call('/api/chats', { chat, folder: shop, id, text: 'Hello\nthere' })).status, 200)
  // Before Claude Code has written anything down.
  assert.equal((await call(`/api/chats/${chat}/messages`)).status, 200)
  const stream = await fetch(`${origin}/api/events?chat=${chat}&from=0`, { headers: { cookie } })
  let seen = ''
  const reading = (async () => {
    for await (const part of stream.body!) seen += Buffer.from(part).toString()
  })().catch(() => undefined)
  await until('the chat in the list', () => seen.includes('"title":"Hello there"') && seen.includes('"isPhone":true'))
  await idle()
  await until('the whole reply', () => seen.includes('"k":"text"'))
  // Every item once, though the file came after the phone did.
  assert.equal(seen.split(`"k":"user","id":"${id}"`).length, 2)
  assert.equal(seen.split('"k":"text"').length, 2)
  assert.ok(seen.includes('event: delta'))
  assert.ok(existsSync(join(projectOf(shop), `${chat}.jsonl`)))
  assert.equal(runs.fresh.size, 0)
  await stream.body?.cancel().catch(() => undefined)
  void reading

  assert.equal((await call(`/api/chats/${chat}/send`, { id: randomUUID(), text: 'more' })).status, 200)
  await idle()
  const { body } = await call(`/api/chats/${chat}/messages`)
  assert.deepEqual(body.items.map((i: any) => i.k), ['user', 'text', 'user', 'text'])
})

test('the same request again makes no second chat and no second message', async () => {
  const before = files()
  const request = { chat: randomUUID(), folder: shop, id: randomUUID(), text: 'Once' }
  await Promise.all([call('/api/chats', request), call('/api/chats', request)])
  await idle()
  // Even when this helper was started again in between, and remembers nothing.
  const later = new Runs(new ChatIndex(), () => isolatedEnv(config, api.url), () => true)
  await later.begin(request.chat, shop, { id: request.id, text: request.text })
  assert.equal(later.isBusy, false)
  assert.equal((await call('/api/chats', request)).status, 200)
  assert.equal(files(), before + 1)
  assert.equal((await call(`/api/chats/${request.chat}/messages`)).body.items.filter((i: any) => i.k === 'user').length, 1)
})

test('it works in the chosen folder, and asks first', async () => {
  const chat = randomUUID()
  await call('/api/chats', { chat, folder: shop, id: randomUUID(), text: 'do: file' })
  const ask = await until('the question', () => runs.view(chat)?.asks[0])
  assert.ok(!existsSync(join(shop, 'here.txt')))
  await call(`/api/chats/${chat}/answer`, { ask: ask!.id, choice: 'allow' })
  await idle()
  assert.ok(existsSync(join(shop, 'here.txt')))
})

test('no other folder can be chosen, and a refusal leaves nothing behind', async () => {
  const before = files()
  const begin = (folder: unknown) => call('/api/chats', { chat: randomUUID(), folder, id: randomUUID(), text: 'x' })
  for (const folder of [secret, gone, `${shop}/..`, `${shop}/../never-used`, '', undefined]) assert.equal((await begin(folder)).status, 409, String(folder))
  assert.equal((await call('/api/chats', { chat: '../x', folder: shop, id: randomUUID(), text: 'x' })).status, 400)
  assert.equal((await call('/api/chats', { chat: randomUUID(), folder: shop, id: randomUUID(), text: ' ' })).status, 400)
  isSignedIn = false
  const refused = await begin(shop)
  isSignedIn = true
  assert.equal(refused.status, 409)
  assert.match(refused.body.error, /isn't signed in/)
  assert.equal(runs.fresh.size, 0)
  assert.equal(files(), before)
  // Nor without pairing, or from another site.
  const headers = { origin, 'x-claude-phone': '1', 'content-type': 'application/json' }
  assert.equal((await fetch(`${origin}/api/folders`)).status, 401)
  assert.equal((await fetch(`${origin}/api/chats`, { method: 'POST', headers, body: '{}' })).status, 401)
  assert.equal((await fetch(`${origin}/api/chats`, { method: 'POST', headers: { ...headers, cookie, origin: 'https://evil.example' }, body: '{}' })).status, 403)
})

test('a chat stopped before Claude Code wrote anything can still be started', async () => {
  const chat = randomUUID()
  const id = randomUUID()
  const sending = call('/api/chats', { chat, folder: shop, id, text: 'Quick' })
  await until('the run', () => runs.isBusy)
  await call(`/api/chats/${chat}/stop`, {})
  await sending
  await idle()
  await call(`/api/chats/${chat}/send`, { id: randomUUID(), text: 'Again' })
  await idle()
  const { body } = await call(`/api/chats/${chat}/messages`)
  assert.ok(body.items.some((i: any) => i.k === 'user' && i.text === 'Again'), JSON.stringify(body))
})

test('a chat can be renamed, from this page only, and keeps what was said', async () => {
  const chat = (await index.refresh()).find(c => c.path === shop && c.state === 'closed')!
  const before = (await call(`/api/chats/${chat.id}/messages`)).body.items
  assert.equal((await call(`/api/chats/${chat.id}/rename`, { title: '  Better \n name ' })).status, 200)
  assert.equal(index.get(chat.id)!.title, 'Better name')
  assert.deepEqual((await call(`/api/chats/${chat.id}/messages`)).body.items, before)
  for (const title of ['', '  ', 'x'.repeat(121), 5]) assert.equal((await call(`/api/chats/${chat.id}/rename`, { title })).status, 400)
  assert.equal((await call(`/api/chats/${randomUUID()}/rename`, { title: 'x' })).status, 404)
  const headers = { 'content-type': 'application/json', 'x-claude-phone': '1' }
  const from = (more: object) => fetch(`${origin}/api/chats/${chat.id}/rename`, { method: 'POST', headers: { ...headers, ...more }, body: '{"title":"x"}' }).then(r => r.status)
  assert.equal(await from({ origin }), 401)
  assert.equal(await from({ cookie, origin: 'https://evil.example' }), 403)
  assert.equal(index.get(chat.id)!.title, 'Better name')
})

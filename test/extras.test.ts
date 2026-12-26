import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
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
import { Notifier } from '../src/server/notify'
import { Push } from '../src/server/push'
import { Runs } from '../src/server/runs'
import { safeName, splitFiles } from '../src/server/uploads'
import { MAX_UPLOAD } from '../src/shared/types'
import type { Model } from '../src/shared/types'
import { isolatedEnv, startMockApi } from './mock-api'
import type { Block } from './mock-api'
import { calls, prompt, says, toText } from './lines'

// Attachments, models and effort: real Claude Code and a mock API.
const root = mkdtempSync(join(tmpdir(), 'phone-x-'))
const config = join(root, 'config')
const cwd = join(root, 'shop')
mkdirSync(join(config, 'sessions'), { recursive: true })
mkdirSync(cwd)
process.env.CLAUDE_CONFIG_DIR = config
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const project = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(project, { recursive: true })
function newChat() {
  const id = randomUUID()
  const first = { ...prompt('Hello'), cwd, sessionId: id }
  writeFileSync(join(project, `${id}.jsonl`), toText([first, { ...says('Yes'), parentUuid: first.uuid, cwd, sessionId: id }]))
  return id
}

let api: Awaited<ReturnType<typeof startMockApi>>
let asked: any[] = []
const auth = new Auth(join(config, 'claude-phone', 'devices.json'))
const index = new ChatIndex()
const runs = new Runs(index, () => isolatedEnv(config, api.url), () => true)
const live = new Live(index, runs)
const push = new Push(join(config, 'claude-phone', 'push.json'))
const notifier = new Notifier(auth, push, index, live, runs)
const dir = join(config, 'claude-phone', 'uploads')
let server: Server
let origin = ''
let cookie = ''
const headers = () => ({ cookie, origin, 'x-claude-phone': '1', 'content-type': 'application/json' })
const call = async (path: string, body?: object) => {
  const res = await fetch(origin + path, { headers: headers(), ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })
  return { status: res.status, body: (await res.json()) as any }
}
const upload = async (name: string, body: Buffer, more: Record<string, string> = {}, id: string = randomUUID()) => {
  const res = await fetch(`${origin}/api/uploads/${id}`, { method: 'POST', headers: { ...headers(), 'content-type': 'application/octet-stream', 'x-name': encodeURIComponent(name), ...more }, body: new Uint8Array(body) })
  return { id, status: res.status }
}
const until = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 400 && !check(); i++) await new Promise(r => setTimeout(r, 40))
  assert.ok(check(), what)
}
const ended = (chat: string) => until(() => runs.view(chat) === null || runs.view(chat)!.state === 'failed', 'the run ends')
const send = async (chat: string, message: object) => {
  const answer = await call(`/api/chats/${chat}/send`, { id: randomUUID(), text: '', ...message })
  return answer
}
const userItems = async (chat: string) => (await call(`/api/chats/${chat}/messages`)).body.items.filter((i: any) => i.k === 'user')
// The request that carried the message, not the ones beside it.
const main = () => asked.filter(b => b.tools?.length > 0)
const lastUser = (body: any) => body.messages.filter((m: any) => m.role === 'user').at(-1).content

before(async () => {
  api = await startMockApi((body: any): Block[] => {
    asked.push(body)
    const text = JSON.stringify(body.messages.filter((m: any) => m.role === 'user').at(-1).content)
    if (text.includes('tool_result')) return [{ type: 'text', text: 'Read it.' }]
    const path = /- ([^"]*?notes\.txt)/.exec(text)?.[1]
    if (path) return [{ type: 'tool_use', id: `toolu_${randomUUID().slice(0, 8)}`, name: 'Read', input: { file_path: JSON.parse(`"${path}"`) } }]
    if (text.includes('do: talk')) return [{ type: 'text', text: 'one two three four five '.repeat(12), slowly: true }]
    return [{ type: 'text', text: 'Fine.' }]
  })
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise(r => probe.once('listening', r))
  const { port } = probe.address() as AddressInfo
  await new Promise(r => probe.close(r))
  origin = `http://localhost:${port}`
  server = createHelper({ auth, index, live, runs, accounts: new Accounts(async () => undefined), push, notifier, webDir: 'dist/web', port })
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r))
  cookie = `claude_phone=${auth.pair(auth.newCode(), 'Test')}`
})
beforeEach(() => void (asked = []))
after(async () => {
  notifier.close()
  runs.close()
  live.close()
  server.close()
  api.close()
  await new Promise(r => setTimeout(r, 500))
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

test('file names are made safe', () => {
  assert.equal(safeName('..\\..\\start.cmd'), '_.._start.cmd')
  assert.equal(safeName('C:/x/y.txt'), 'C__x_y.txt')
  assert.equal(safeName('CON.txt'), '_CON.txt')
  assert.equal(safeName('a\nb\u202egnp.exe'), 'abgnp.exe')
  assert.equal(safeName(' ... '), 'file')
  assert.equal(safeName(`${'x'.repeat(300)}.pdf`), `${'x'.repeat(80)}.pdf`)
  assert.equal(safeName('Übersicht März 🙂.pdf'), 'Übersicht März 🙂.pdf')
})

test('uploading needs a paired device, this very page, and a sane size', async () => {
  assert.equal((await upload('a.txt', PNG, { cookie: '' })).status, 401)
  assert.equal((await upload('a.txt', PNG, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await upload('a.txt', PNG, { 'x-claude-phone': '' })).status, 403)
  assert.equal((await upload('a.txt', PNG, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await upload('a.txt', PNG, {}, 'not-an-id')).status, 400)
  assert.equal(existsSync(dir), false)
  assert.equal(await upload('big.bin', Buffer.alloc(MAX_UPLOAD + 1)).then(a => a.status, () => 413), 413)
  assert.deepEqual(existsSync(dir) ? readdirSync(dir) : [], [])
})

test('only pictures are given back, as what they are', async () => {
  const picture = await upload('photo.html', PNG)
  const page = await upload('page.png', Buffer.from('<script>alert(1)</script>'))
  const get = (id: string) => fetch(`${origin}/api/uploads/${id}`, { headers: { cookie } })
  const answer = await get(picture.id)
  assert.equal(answer.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await answer.arrayBuffer()), PNG)
  assert.equal((await get(page.id)).status, 404)
  assert.equal((await fetch(`${origin}/api/uploads/${picture.id}`)).status, 401)
})

test('a photo goes to Claude in the message, and shows in the chat', async () => {
  const chat = newChat()
  const { id } = await upload('photo.png', PNG)
  assert.equal((await send(chat, { text: 'What is this?', files: [id] })).status, 200)
  assert.deepEqual(runs.view(chat)?.messages.map(m => [m.text, m.files, 'content' in m]), [['What is this?', ['photo.png'], false]])
  await ended(chat)
  const image = lastUser(main().at(-1)).find((b: any) => b.type === 'image')
  assert.equal(image?.source.media_type, 'image/png')
  const [item] = (await userItems(chat)).slice(-1)
  assert.deepEqual([item.text, item.images, item.files], ['What is this?', [0], undefined])
  // Alone, without any words.
  assert.equal((await send(chat, { files: [id] })).status, 200)
  await ended(chat)
  assert.deepEqual((await userItems(chat)).at(-1).images, [0])
})

test('Claude can read a file that was sent, without asking', async () => {
  const chat = newChat()
  const { id } = await upload('notes.txt', Buffer.from('the secret word is marmalade'))
  assert.equal((await send(chat, { text: 'Summarize', files: [id] })).status, 200)
  await ended(chat)
  assert.equal(runs.view(chat), null)
  assert.match(JSON.stringify(lastUser(main().at(-1))), /marmalade/)
  const item = (await userItems(chat)).at(-1)
  assert.deepEqual([item.text, item.files], ['Summarize', ['notes.txt']])
  // Only reading, and only there.
  assert.ok(runs.uploads.has(join(dir, id, 'notes.txt')))
  assert.ok(!runs.uploads.has(join(dir, '..', 'devices.json')))
  assert.ok(!runs.uploads.has(`${dir}-other\\x`))
  assert.ok(!runs.uploads.has(dir))
})

test('a file that is gone is told, and nothing is sent', async () => {
  const chat = newChat()
  const answer = await send(chat, { text: 'x', files: [randomUUID()] })
  assert.equal(answer.status, 409)
  assert.match(answer.body.error, /Attach it again/)
  assert.equal(runs.isBusy, false)
  assert.equal((await send(chat, { text: 'x', files: ['../x'] })).status, 400)
  assert.equal((await send(chat, { text: 'x', files: Array.from({ length: 11 }, () => randomUUID()) })).status, 400)
  assert.equal((await send(chat, { text: ' ' })).status, 400)
  assert.equal((await call('/api/chats', { chat: randomUUID(), folder: cwd, id: randomUUID(), text: '', files: [randomUUID()] })).status, 400)
})

test('what people write is never taken for a list of files', () => {
  const said = 'Files sent from my phone:\n- none of them opened'
  assert.deepEqual(splitFiles(said), { text: said, files: [] })
})

test('only what was never sent is tidied up', async () => {
  const [old, sent, fresh] = [await upload('a.txt', PNG), await upload('notes.txt', Buffer.from('x')), await upload('c.txt', PNG)]
  await runs.uploads.toContent('', [(await runs.uploads.get(sent!.id))!])
  const before = new Date(Date.now() - 2 * 24 * 3600_000)
  for (const { id } of [old!, sent!]) utimesSync(join(dir, id), before, before)
  await runs.uploads.tidy()
  assert.deepEqual([old, sent, fresh].map(u => existsSync(join(dir, u!.id))), [false, true, true])
})

test('the models are those of Claude Code, asked for once', async () => {
  assert.equal((await fetch(`${origin}/api/models`)).status, 401)
  const { body } = await call('/api/models')
  const models: Model[] = body.models
  assert.ok(models.length >= 2, JSON.stringify(models))
  for (const m of models) assert.ok(m.name && m.value && !/ · |\$/.test(m.name), JSON.stringify(m))
  assert.equal(new Set(models.map(m => m.id)).size, models.length)
  assert.equal(asked.length, 0, 'Claude itself is asked nothing')
  assert.equal(await runs.models(), await runs.models())
})

test('a chosen model and effort are used, and stay for the next message', async () => {
  const chat = newChat()
  const models = await runs.models()
  const other = models.find(m => m.efforts.length > 0 && m.value !== models[0]!.value)!
  assert.equal((await send(chat, { text: 'One', model: other.value, effort: 'low' })).status, 200)
  await ended(chat)
  assert.equal(main().at(-1).model, other.id)
  assert.equal(main().at(-1).output_config?.effort, 'low')
  assert.deepEqual((await call(`/api/chats/${chat}/settings`)).body, { model: other.id, effort: 'low' })
  asked = []
  await send(chat, { text: 'Two' })
  await ended(chat)
  assert.equal(main().at(-1).model, other.id)
  assert.equal(main().at(-1).output_config?.effort, 'low')
  // Effort alone.
  await send(chat, { text: 'Three', effort: 'high' })
  await ended(chat)
  assert.equal(main().at(-1).model, other.id)
  assert.deepEqual((await call(`/api/chats/${chat}/settings`)).body, { model: other.id, effort: 'high' })
})

test('a new chat can start with a model of its own', async () => {
  newChat()
  await index.refresh()
  const chat = randomUUID()
  const [model] = (await runs.models()).slice(-1)
  assert.equal((await call('/api/chats', { chat, folder: cwd, id: randomUUID(), text: 'Start', model: model!.value })).status, 200)
  await ended(chat)
  assert.equal(main().at(-1).model, model!.id)
})

test('unknown models are refused, and a run that is going keeps its own', async () => {
  const chat = newChat()
  assert.equal((await send(chat, { text: 'x', model: 'claude-made-up' })).status, 409)
  assert.equal((await send(chat, { text: 'x', model: '--help me' })).status, 400)
  assert.equal((await send(chat, { text: 'x', effort: 'huge' })).status, 400)
  assert.equal(runs.isBusy, false)
  await send(chat, { text: 'do: talk' })
  const late = await send(chat, { text: 'and', effort: 'low' })
  assert.equal(late.status, 409)
  assert.match(late.body.error, /when it has finished/)
  // Files may join it, though.
  const { id } = await upload('photo.png', PNG)
  assert.equal((await send(chat, { text: 'and this', files: [id] })).status, 200)
  await ended(chat)
  assert.deepEqual((await userItems(chat)).slice(-1).map((i: any) => [i.text, i.images]), [['and this', [0]]])
  assert.ok(readFileSync(index.pathOf(chat)!, 'utf8').includes('and this'))
})

test('a question a closed session left open can be answered with a message', async () => {
  const id = randomUUID()
  const [first, asks] = [prompt('Paint it'), calls('toolu_left', 'AskUserQuestion', { questions: [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }] })]
  writeFileSync(join(project, `${id}.jsonl`), toText([first, { ...asks, parentUuid: first.uuid }].map(l => ({ ...l, cwd, sessionId: id }))))
  assert.equal((await send(id, { text: 'Which color?\nBlue' })).status, 200)
  await ended(id)
  assert.equal(runs.view(id), null)
  assert.match(JSON.stringify(lastUser(main().at(-1))), /Which color\?\\nBlue/)
  const { items } = (await call(`/api/chats/${id}/messages`)).body
  assert.deepEqual(items.slice(-2).map((i: any) => i.text), ['Which color?\nBlue', 'Fine.'])
})

test('the plan and the tokens are only for paired devices, and ask Claude nothing', async () => {
  asked = []
  for (const path of ['/api/plan', '/api/tokens']) assert.equal((await fetch(origin + path)).status, 401)
  const [plan, tokens] = await Promise.all([call('/api/plan'), call('/api/tokens')])
  assert.deepEqual([plan.status, plan.body.hasLimits, plan.body.limits], [200, false, []])
  assert.equal(tokens.status, 200, JSON.stringify(tokens.body))
  assert.equal(tokens.body.days.length, 30)
  assert.equal(asked.length, 0)
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'

import { forThisRun, reveal, toAsk } from '../src/server/asks'
import { ChatIndex } from '../src/server/chats'
import { claudeEnv, isSignedIn, Runs } from '../src/server/runs'
import { readPage, readSteps } from '../src/server/transcript'
import type { Chat, Ask, RunView } from '../src/shared/types'
import { isolatedEnv, startMockApi } from './mock-api'
import type { Block } from './mock-api'
import { prompt, says, toText } from './lines'

// Real Claude Code, a mock API and a temporary config folder.
const root = mkdtempSync(join(tmpdir(), 'phone-r-'))
const config = join(root, 'config')
const cwd = join(root, 'project')
mkdirSync(join(config, 'sessions'), { recursive: true })
mkdirSync(cwd)
process.env.CLAUDE_CONFIG_DIR = config
// The kind of setting that would let everything through.
writeFileSync(join(config, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'bypassPermissions' }, skipDangerousModePermissionPrompt: true }))

let api: Awaited<ReturnType<typeof startMockApi>>
let asked: any[] = []
const index = new ChatIndex()
const runs = new Runs(index, () => isolatedEnv(config, api.url), () => true)
const deltas: string[] = []
runs.events = { changed: () => undefined, delta: (_c, _k, text) => void deltas.push(text), ending: async () => undefined }

const use = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `toolu_${randomUUID().slice(0, 12)}`, name, input })
const words = 'one two three four five six seven eight nine ten '

// Does what the newest message says.
function reply(body: any): Block[] {
  asked.push(body)
  const last = body.messages.filter((m: any) => m.role === 'user').at(-1)
  const all: any[] = Array.isArray(last.content) ? last.content : [{ type: 'text', text: last.content }]
  // What was interrupted comes along with the message after it.
  const blocks = all.slice(all.findLastIndex(b => b.text?.startsWith('[Request interrupted')) + 1)
  if (blocks.some(b => b.type === 'tool_result')) {
    const result = JSON.stringify(blocks)
    if (result.includes('approved your plan')) return [use('Bash', { command: 'touch planned.txt' })]
    // The plan was just written to its file: now show it.
    if (result.includes('.md') && JSON.stringify(body.messages).includes('do: plan') && !JSON.stringify(body.messages.slice(-2)).includes('ExitPlanMode')) return [use('ExitPlanMode', {})]
    return [{ type: 'text', text: 'Finished.' }]
  }
  const text = blocks.map(b => b.text ?? '').join('\n')
  const run = /do: run (.+)/.exec(text)?.[1]
  if (run) return [use('Bash', { command: run, description: 'Do a thing' })]
  if (text.includes('do: start')) return [use('mcp__phone__start_session', { title: 'Side  task', prompt: 'do: talk about the side' })]
  if (text.includes('do: steps')) {
    const has = (name: string) => body.tools.some((t: any) => t.name === name)
    return has('TaskCreate') ? [use('TaskCreate', { subject: 'First step', description: 'x', activeForm: 'Doing the first' }), use('TaskCreate', { subject: 'Second step', description: 'y' })] : [use('TodoWrite', { todos: [{ content: 'First step', status: 'pending', activeForm: 'Doing the first' }, { content: 'Second step', status: 'pending', activeForm: 'z' }] })]
  }
  if (text.includes('do: write')) return [use('Write', { file_path: join(cwd, 'w.txt'), content: 'w\n' })]
  if (text.includes('do: ask')) return [use('AskUserQuestion', { questions: [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }] })]
  if (text.includes('do: plan')) {
    const file = /[^\s"'`]+[\\/]plans[\\/][^\s"'`]+\.md/.exec(JSON.stringify(body).replace(/\\\\/g, '\\'))?.[0]
    return file ? [use('Write', { file_path: file, content: '# My plan\n\nStep one.' })] : [{ type: 'text', text: 'No plan file named.' }]
  }
  if (text.includes('do: talk')) return [{ type: 'text', text: words.repeat(8), slowly: true }]
  return [{ type: 'text', text: 'Hello.' }]
}

before(async () => void (api = await startMockApi(reply)))
after(() => {
  runs.close()
  api.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
})

async function until<T>(what: string, look: () => T | undefined | false | null, ms = 20_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const found = look()
    if (found) return found
    if (Date.now() > end) throw new Error(`Waited too long: ${what}`)
    await new Promise(r => setTimeout(r, 20))
  }
}

async function newChat(folder = cwd, mode?: string) {
  const id = randomUUID()
  const dir = join(config, 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const first = { ...prompt('The first message'), cwd: folder, sessionId: id, ...(mode ? { permissionMode: mode } : {}) }
  writeFileSync(join(dir, `${id}.jsonl`), toText([first, { ...says('The first answer'), parentUuid: first.uuid, cwd: folder, sessionId: id }]))
  await index.refresh()
  return id
}
const ended = (id: string) => until('the run to end', () => runs.view(id) === null || runs.view(id)!.state === 'failed')
const askOf = (id: string) => until<Ask>('a question', () => runs.view(id)?.asks[0])
const items = async (id: string) => (await readPage(index.pathOf(id)!, undefined, 200)).items
const send = async (id: string, text: string) => {
  const message = randomUUID()
  await runs.send(id, { id: message, text: text })
  return message
}

test('a message goes on with the same chat, streams, and lets go of it', async () => {
  const id = await newChat()
  deltas.length = 0
  const views: RunView[] = []
  const message = await send(id, 'do: talk')
  assert.equal(index.phone!.stateOf(id), 'working')
  await until('text to stream', () => (runs.view(id) && views.push(runs.view(id)!), deltas.length > 5))
  assert.ok(words.repeat(8).startsWith(runs.view(id)!.partials[0]!.text))
  await ended(id)
  const all = await items(id)
  assert.deepEqual(all.map(i => i.k), ['user', 'text', 'user', 'text'])
  assert.ok(all[2]!.k === 'user' && all[2]!.id === message)
  assert.ok(all[3]!.k === 'text' && all[3]!.text.trim() === words.repeat(8).trim())
  assert.equal(deltas.join(''), words.repeat(8))
  // It had the earlier conversation, in the chat's own folder.
  const sent = JSON.stringify(asked.at(-1))
  assert.ok(sent.includes('The first answer') && sent.includes(JSON.stringify(cwd).slice(1, -1)))
  await until('the session record to go', () => !readdirSync(join(config, 'sessions')).some(f => f.endsWith('.json')))
})

test('sending the same message again never delivers it twice', async () => {
  const id = await newChat()
  const message = randomUUID()
  await Promise.all([runs.send(id, { id: message, text: 'hi' }), runs.send(id, { id: message, text: 'hi' })])
  await runs.send(id, { id: message, text: 'hi' })
  await ended(id)
  await runs.send(id, { id: message, text: 'hi' })
  assert.equal(runs.view(id), null)
  assert.equal((await items(id)).filter(i => i.k === 'user').length, 2)
})

test('messages sent meanwhile go next, in order', async () => {
  const id = await newChat()
  await send(id, 'do: talk')
  await send(id, 'second')
  await send(id, 'third')
  assert.deepEqual(runs.view(id)!.messages.map(m => m.isHeld), [false, true, true])
  await ended(id)
  assert.deepEqual((await items(id)).filter(i => i.k === 'user').map(i => (i.k === 'user' ? i.text : '')), ['The first message', 'do: talk', 'second', 'third'])
})

test('a command waits for a yes, whatever the settings allow', async () => {
  const id = await newChat()
  await send(id, 'do: run touch yes.txt')
  const ask = await askOf(id)
  assert.ok(ask.kind === 'tool' && ask.detail === 'touch yes.txt' && ask.title === 'Allow Claude to run this command?')
  assert.equal(index.phone!.stateOf(id), 'waiting')
  await new Promise(r => setTimeout(r, 300))
  assert.ok(!existsSync(join(cwd, 'yes.txt')))
  runs.answer(id, ask.id, 'allow', '', {})
  assert.throws(() => runs.answer(id, ask.id, 'allow', '', {}), /already answered/)
  await ended(id)
  assert.ok(existsSync(join(cwd, 'yes.txt')))
})

test('a no is a no, and Claude hears why', async () => {
  const id = await newChat()
  await send(id, 'do: run touch no.txt')
  runs.answer(id, (await askOf(id)).id, 'deny', 'Use the other folder', {})
  await ended(id)
  assert.ok(!existsSync(join(cwd, 'no.txt')))
  assert.ok(JSON.stringify(asked.at(-1)).includes('Use the other folder'))
})

test('"Allow for this run" lasts for the run and is saved nowhere', async () => {
  const id = await newChat()
  await send(id, 'do: run touch again.txt')
  const ask = await askOf(id)
  assert.ok(ask.kind === 'tool' && ask.scope?.includes('touch again.txt'))
  runs.answer(id, ask.id, 'run', '', {})
  await send(id, 'do: run touch again.txt')
  await ended(id)
  assert.equal((await items(id)).filter(i => i.k === 'result' && !i.error).length, 2)
  assert.ok(!existsSync(join(cwd, '.claude')))
  assert.ok(!readFileSync(join(config, 'settings.json'), 'utf8').includes('touch'))
  await send(id, 'do: run touch again.txt')
  runs.answer(id, (await askOf(id)).id, 'deny', '', {})
  await ended(id)
})

test('an edit shows its lines first', async () => {
  const id = await newChat()
  await send(id, 'do: write')
  const ask = await askOf(id)
  assert.ok(ask.kind === 'tool' && ask.title === 'Allow Claude to write w.txt?' && ask.diff?.[0]?.text === 'w' && ask.scope === 'every file edit in this project')
  runs.answer(id, ask.id, 'allow', '', {})
  await ended(id)
  assert.equal(readFileSync(join(cwd, 'w.txt'), 'utf8'), 'w\n')
})

test('a question gets the chosen answer', async () => {
  const id = await newChat()
  await send(id, 'do: ask')
  const ask = await askOf(id)
  assert.ok(ask.kind === 'question' && ask.questions[0]!.options[1]!.label === 'Blue')
  assert.throws(() => runs.answer(id, ask.id, 'allow', '', {}), /every question/)
  runs.answer(id, ask.id, 'allow', '', { 'Which color?': 'Blue' })
  await ended(id)
  assert.ok(JSON.stringify(asked.at(-1)).includes('=\\"Blue\\"'))
})

test('a skipped question tells Claude that there is no preference', async () => {
  const id = await newChat()
  await send(id, 'do: ask')
  const ask = await askOf(id)
  runs.answer(id, ask.id, 'allow', '', { 'Which color?': '[No preference]' })
  await ended(id)
  const said = JSON.stringify(asked.at(-1))
  assert.ok(!/=\\"(Red|Blue)/.test(said))
  assert.ok(/No preference|not answer|skipped/i.test(said))
})

test('a chat in plan mode stays there until its plan is approved', async () => {
  const id = await newChat(cwd, 'plan')
  await send(id, 'do: plan')
  const ask = await askOf(id)
  assert.ok(ask.kind === 'plan', `got ${JSON.stringify(ask)}`)
  assert.match(ask.plan, /Step one/)
  runs.answer(id, ask.id, 'allow', '', {})
  // A yes to the plan is not a yes to every command in it.
  const next = await until('the next question', () => runs.view(id)?.asks.find(a => a.id !== ask.id))
  assert.ok(next.kind === 'tool' && next.detail === 'touch planned.txt')
  runs.answer(id, next.id, 'deny', '', {})
  await ended(id)
  assert.ok(!existsSync(join(cwd, 'planned.txt')))
})

const said = async (id: string) => (await items(id)).flatMap(i => (i.k === 'user' ? [i.text] : []))

test('a message sent now cuts the answer short, and goes before the others', async () => {
  const id = await newChat()
  await send(id, 'do: talk')
  const second = await send(id, 'second')
  const third = await send(id, 'third')
  await until('text to stream', () => runs.view(id)!.partials.length > 0)
  // Two taps are one request.
  await Promise.all([runs.sendNow(id, third), runs.sendNow(id, third)])
  await ended(id)
  assert.equal(runs.view(id), null, 'cutting short is no failure')
  assert.deepEqual(await said(id), ['The first message', 'do: talk', 'third', 'second'])
  const all = await items(id)
  assert.ok(!all.some(i => i.k === 'text' && i.text.trim() === words.repeat(8).trim()), 'it was cut short')
  assert.equal(all.filter(i => i.k === 'text' && i.text === 'Hello.').length, 2, 'both were answered')
  // Too late, or never there: nothing happens.
  await runs.sendNow(id, second)
  await runs.sendNow(id, 'x')
  assert.equal(runs.view(id), null)
})

test('a waiting message can be taken back, until its turn comes', async () => {
  const id = await newChat()
  const first = await send(id, 'do: talk')
  const second = await send(id, 'second')
  await send(id, 'third')
  assert.throws(() => runs.unsend(id, first), /Too late/)
  runs.unsend(id, second)
  runs.unsend(id, second)
  assert.deepEqual(runs.view(id)!.messages.map(m => m.text), ['do: talk', 'third'])
  // The first try of sending it arrives once more: it stays taken back.
  await runs.send(id, { id: second, text: 'second' })
  await ended(id)
  assert.equal(runs.view(id), null)
  assert.deepEqual(await said(id), ['The first message', 'do: talk', 'third'])
  assert.throws(() => runs.unsend(id, first), /Too late/)
})

test('sent now at the very start, the first message is still kept', async () => {
  const id = await newChat()
  await send(id, 'do: talk')
  await runs.sendNow(id, await send(id, 'second'))
  await ended(id)
  assert.equal(runs.view(id), null)
  assert.deepEqual(await said(id), ['The first message', 'do: talk', 'second'])
})

test('sent now while a command waits, the command does not run', async () => {
  const id = await newChat()
  await send(id, 'do: run touch skipped.txt')
  await askOf(id)
  await runs.sendNow(id, await send(id, 'do: run touch wanted.txt'))
  // The new message asks again, as any does.
  const ask = await until('its own question', () => runs.view(id)?.asks.find(a => a.kind === 'tool' && a.detail === 'touch wanted.txt'))
  runs.answer(id, ask.id, 'allow', '', {})
  await ended(id)
  assert.equal(runs.view(id), null)
  assert.deepEqual([existsSync(join(cwd, 'skipped.txt')), existsSync(join(cwd, 'wanted.txt'))], [false, true])
})

test('Stop ends the run, and gives back what Claude never got', async () => {
  const id = await newChat()
  await send(id, 'do: talk')
  const held = await send(id, 'later')
  await until('text to stream', () => runs.view(id)!.partials.length > 0)
  const started = Date.now()
  await runs.stop(id)
  assert.ok(Date.now() - started < 5000)
  const view = runs.view(id)
  assert.deepEqual([view?.state, view?.error, view?.unsent], ['failed', '', [held]])
  assert.ok((await items(id)).some(i => i.k === 'note' && i.text === 'Stopped'))
  await send(id, 'hello again')
  await ended(id)
  assert.ok(!(await items(id)).some(i => i.k === 'text' && i.text === 'No response requested.'))
  assert.equal(runs.view(id), null)
})

test('Stop while a command waits does not run it', async () => {
  const id = await newChat()
  await send(id, 'do: run touch stopped.txt')
  await askOf(id)
  await runs.stop(id)
  assert.equal(runs.isBusy, false)
  assert.ok(!existsSync(join(cwd, 'stopped.txt')))
})

test('a chat open on the PC is left alone', async () => {
  const id = await newChat()
  const record = join(config, 'sessions', '1.json')
  const openIt = () => writeFileSync(record, JSON.stringify({ pid: process.pid, sessionId: id, startedAt: Date.now(), status: 'idle' }))
  openIt()
  await assert.rejects(send(id, 'hi'), /open on your PC/)
  assert.equal((await items(id)).length, 2)
  rmSync(record)
  // Opened on the PC while the phone's run goes on: the phone gives way.
  await send(id, 'do: talk')
  await until('text to stream', () => runs.view(id)!.partials.length > 0)
  openIt()
  await ended(id)
  assert.match(runs.view(id)!.error!, /opened on your PC/)
  rmSync(record)
})

test('clear words when it cannot run', async () => {
  const gone = join(root, 'gone')
  await assert.rejects(send(await newChat(gone), 'hi'), /no longer on the PC/)
  const id = await newChat()
  const other = new Runs(index, claudeEnv)
  assert.equal(isSignedIn(), false)
  await assert.rejects(other.send(id, { id: randomUUID(), text: 'hi' }), /isn't signed in/)
  index.phone = runs
  await assert.rejects(runs.send(randomUUID(), { id: randomUUID(), text: 'hi' }), /no longer on the PC/)
})

test('no key or setting of this session reaches Claude Code', () => {
  process.env.ANTHROPIC_API_KEY = 'secret'
  process.env.CLAUDE_CODE_ENTRYPOINT = 'x'
  const env = claudeEnv()
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.CLAUDE_CODE_ENTRYPOINT
  assert.deepEqual(Object.keys(env).filter(k => /^(CLAUDE|ANTHROPIC)/i.test(k)), ['CLAUDE_CONFIG_DIR'])
})

test('what is approved is what is shown', () => {
  assert.equal(reveal('rm a\u202Eb\u200B'), 'rm a\\u{202e}b\\u{200b}')
  const about = { requestId: '1' }
  const bash = toAsk('Bash', { command: 'x'.repeat(50_000), description: 'Harmless', dangerouslyDisableSandbox: true }, about)
  assert.ok(bash.kind === 'tool' && bash.detail.length === 50_000 && bash.notes[0] === 'dangerouslyDisableSandbox: true' && bash.purpose === 'Harmless')
  const mcp = toAsk('mcp__mail__send', { to: 'a@b.c', body: 'hi' }, about)
  assert.ok(mcp.kind === 'tool' && mcp.title === 'Allow Claude to use send from mail?' && mcp.detail.includes('a@b.c'))
  const long = toAsk('Write', { file_path: '/a', content: 'l\n'.repeat(5000) }, about)
  assert.ok(long.kind === 'tool' && long.diff!.length === 3000 && long.hidden === 2000)
  const risky = toAsk('Bash', { command: 'x' }, { ...about, defaultToNo: true })
  assert.ok(risky.kind === 'tool' && risky.scope === undefined && risky.isRisky)
})

test('with edits allowed, files change unasked and commands still ask', async () => {
  const id = await newChat()
  await runs.setApproval('edits')
  try {
    rmSync(join(cwd, 'w.txt'), { force: true })
    await send(id, 'do: write')
    await ended(id)
    assert.ok(existsSync(join(cwd, 'w.txt')))
    await send(id, 'do: run node -e 1')
    runs.answer(id, (await askOf(id)).id, 'deny', '', {})
    await ended(id)
    // Kept for the next start.
    assert.equal(new Runs(index).approval, 'edits')
  } finally {
    await runs.setApproval('ask')
  }
})

test('changed while Claude works, it holds from the next action on', async () => {
  const id = await newChat()
  await send(id, 'do: run node -e 1')
  const ask = await askOf(id)
  await send(id, 'do: write')
  rmSync(join(cwd, 'w.txt'), { force: true })
  await runs.setApproval('edits')
  try {
    // What was asked already still waits for its answer.
    assert.equal(runs.view(id)?.asks[0]?.id, ask.id)
    runs.answer(id, ask.id, 'deny', '', {})
    await ended(id)
    assert.ok(existsSync(join(cwd, 'w.txt')))
  } finally {
    await runs.setApproval('ask')
  }
})

test('auto runs harmless commands, and asks where it cannot check', async () => {
  const id = await newChat()
  await runs.setApproval('auto')
  try {
    await send(id, 'do: run touch auto.txt')
    await ended(id)
    assert.ok(existsSync(join(cwd, 'auto.txt')))
    await send(id, 'do: run node -e 1')
    const ask = await askOf(id)
    // This check is missing with the mock API. A yes is for this one time.
    assert.ok(ask.kind === 'tool' && ask.scope === undefined)
    assert.throws(() => runs.answer(id, ask.id, 'run', '', {}), /one time/)
    runs.answer(id, ask.id, 'allow', '', {})
    await ended(id)
  } finally {
    await runs.setApproval('ask')
  }
})

test('a chat that plans keeps to it, and goes on as chosen after a yes', async () => {
  const id = await newChat(cwd, 'plan')
  await runs.setApproval('edits')
  try {
    await send(id, 'do: plan')
    const ask = await askOf(id)
    assert.equal(ask.kind, 'plan')
    runs.answer(id, ask.id, 'allow', '', {})
    // It touches a file, which counts as an edit.
    await ended(id)
    assert.ok(existsSync(join(cwd, 'planned.txt')))
  } finally {
    await runs.setApproval('ask')
    rmSync(join(cwd, 'planned.txt'), { force: true })
  }
})

test('a run never gets more than its own, temporary permissions', () => {
  const rule = { type: 'addRules' as const, rules: [{ toolName: 'Bash', ruleContent: 'ls' }], behavior: 'allow' as const, destination: 'userSettings' as const }
  assert.deepEqual(forThisRun([rule, { type: 'setMode', mode: 'bypassPermissions', destination: 'session' }, { type: 'setMode', mode: 'auto', destination: 'session' }, { ...rule, behavior: 'deny' }, { type: 'removeRules', rules: rule.rules, behavior: 'deny', destination: 'session' }]), [{ ...rule, destination: 'session' }])
})

test('Claude can start a session, once the phone allows it, and it is nested', async () => {
  const id = await newChat()
  await send(id, 'do: start')
  const ask = await askOf(id)
  assert.ok(ask.kind === 'tool')
  assert.equal(ask.title, 'Allow Claude to start a new session?')
  assert.equal(ask.detail, 'do: talk about the side')
  assert.ok(ask.notes.some(n => n.includes('Side')))
  assert.equal((await index.refresh()).some(c => c.parent === id), false)
  runs.answer(id, ask.id, 'allow', '', {})
  let side: Chat | undefined
  for (let i = 0; i < 200 && !side; i++) {
    side = (await index.refresh()).find(c => c.parent === id)
    if (!side) await new Promise(r => setTimeout(r, 25))
  }
  assert.ok(side)
  assert.equal(side.title, 'Side task')
  await Promise.all([ended(id), ended(side.id)])
  await index.refresh()
  assert.ok(index.pathOf(side.id))
  assert.equal(index.get(side.id)!.title, 'Side task')
  assert.equal(index.get(side.id)!.parent, id)
  assert.equal(index.get(side.id)!.path, cwd)
  const call = (await items(id)).find(i => i.k === 'tool')!
  assert.ok(call.k === 'tool' && call.label === 'New session: Side  task')
  assert.ok((await items(id)).some(i => i.k === 'result' && i.text.includes(side.id)))
  // It can't start more of its own.
  const tools = asked.filter(b => JSON.stringify(b.messages).includes('do: talk about the side') && !JSON.stringify(b.messages).includes('do: start'))
  assert.ok(tools.length > 0 && tools.every(b => !JSON.stringify(b.tools ?? []).includes('start_session')))
})

test('a session that was not allowed is not started', async () => {
  const id = await newChat()
  await send(id, 'do: start')
  runs.answer(id, (await askOf(id)).id, 'deny', '', {})
  await ended(id)
  assert.equal((await index.refresh()).some(c => c.parent === id), false)
})

test('a side chat knows the chat, is nested, and leaves it as it was', async () => {
  const id = await newChat()
  const before = readFileSync(index.pathOf(id)!, 'utf8')
  const message = { id: randomUUID(), text: 'A question on the side' }
  const [side, again] = await Promise.all([runs.side(id, message), runs.side(id, message)])
  assert.equal(side, again)
  assert.notEqual(side, id)
  await ended(side)
  await index.refresh()
  assert.equal(readFileSync(index.pathOf(id)!, 'utf8'), before)
  assert.equal(index.get(side)!.parent, id)
  assert.equal(index.get(side)!.title, 'A question on the side')
  const said = (await items(side)).map(i => ('text' in i ? i.text : ''))
  assert.deepEqual(said, ['The first message', 'The first answer', 'A question on the side', 'Hello.'])
  assert.match(JSON.stringify(asked.at(-1).messages), /The first answer/)
})

test('the task list Claude keeps can be shown', async () => {
  const id = await newChat()
  await send(id, 'do: steps')
  await ended(id)
  const { all, at } = await readSteps(index.pathOf(id)!, Infinity)
  assert.deepEqual(all.map(s => [s.text, s.state]), [['First step', 'pending'], ['Second step', 'pending']])
  assert.ok(at > 0)
  // Those kept with numbers have got them, or no change would find them.
  if (all[0]!.call) assert.ok(all.every(s => s.id), JSON.stringify(all))
})

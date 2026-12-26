import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { query } from '@anthropic-ai/claude-agent-sdk'
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'

import { ChatIndex, readRunning } from '../src/server/chats'
import { closeSession } from '../src/server/close'
import { Runs } from '../src/server/runs'
import { readPage } from '../src/server/transcript'
import { isolatedEnv, startMockApi } from './mock-api'
import type { Block } from './mock-api'
import { prompt, says, toText } from './lines'

// Only ever closes programs started here, by a config folder of its own.
const root = mkdtempSync(join(tmpdir(), 'phone-t-'))
const config = join(root, 'config')
const cwd = join(root, 'project')
mkdirSync(join(config, 'sessions'), { recursive: true })
mkdirSync(cwd)
process.env.CLAUDE_CONFIG_DIR = config

const pidFile = join(cwd, 'pid.txt')
const loop = `node -e "require('fs').writeFileSync('pid.txt', String(process.pid)); setInterval(() => {}, 1000)"`
function reply(body: any): Block[] {
  const last = body.messages.filter((m: any) => m.role === 'user').at(-1)
  if (JSON.stringify(last.content).includes('do: loop')) return [{ type: 'tool_use', id: `toolu_${randomUUID().slice(0, 8)}`, name: 'Bash', input: { command: loop } }]
  return [{ type: 'text', text: 'Hello.' }]
}

let api: Awaited<ReturnType<typeof startMockApi>>
const index = new ChatIndex()
const runs = new Runs(index, () => isolatedEnv(config, api.url), () => true)
const started: ChildProcess[] = []
const sessions: { close(): void }[] = []
before(async () => void (api = await startMockApi(reply)))
after(() => {
  runs.close()
  for (const s of sessions) s.close()
  for (const p of started) p.kill()
  api.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
})

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}
async function until<T>(what: string, look: () => T | Promise<T>, ms = 20_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; ; ) {
    const found = await look()
    if (found) return found as NonNullable<T>
    if (Date.now() > end) throw new Error(`Waited too long: ${what}`)
    await new Promise(r => setTimeout(r, 25))
  }
}

async function chatOnDisk() {
  const id = randomUUID()
  const dir = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const first = { ...prompt('The first message'), cwd, sessionId: id }
  writeFileSync(join(dir, `${id}.jsonl`), toText([first, { ...says('The first answer'), parentUuid: first.uuid, cwd, sessionId: id }]))
  await index.refresh()
  return id
}

// A session as the PC has it: real Claude Code that stays open after answering.
async function openOnPc(text: string, status: string) {
  const id = await chatOnDisk()
  async function* prompts(): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null } as SDKUserMessage
    await new Promise(() => undefined)
  }
  const session = query({ prompt: prompts(), options: { cwd, resume: id, env: isolatedEnv(config, api.url), canUseTool: async (_n, input) => ({ behavior: 'allow', updatedInput: input }) } })
  sessions.push(session)
  void (async () => {
    for await (const _ of session);
  })().catch(() => undefined)
  // A session is idle for a moment before it takes up its first message, too.
  if (status === 'idle') await until('its answer', async () => (await texts(id)).at(-1) === 'Hello.')
  const record = await until(`a session that is ${status}`, async () => (await readRunning()).find(r => r.sessionId === id && r.status === status))
  await index.refresh()
  return { id, record }
}
const texts = async (id: string) => (await readPage(index.pathOf(id)!, undefined, 200)).items.flatMap(i => (i.k === 'user' || i.k === 'text' ? [i.text] : []))
const sendAndWait = async (id: string, text: string) => {
  await runs.send(id, { id: randomUUID(), text: text })
  await until('the run to end', () => !runs.view(id) || runs.view(id)!.state === 'failed')
  assert.equal(runs.view(id), null)
}

test('an idle session is closed, and the chat goes on from the phone', async () => {
  const { id, record } = await openOnPc('hi from the PC', 'idle')
  await assert.rejects(runs.send(id, { id: randomUUID(), text: 'too early' }), /open on your PC/)
  // Two taps are one request.
  await Promise.all([runs.takeOver(id, false), runs.takeOver(id, false)])
  assert.ok(!isAlive(record.pid))
  await index.refresh()
  assert.equal(index.get(id)!.state, 'closed')
  await sendAndWait(id, 'hi from the phone')
  assert.deepEqual(await texts(id), ['The first message', 'The first answer', 'hi from the PC', 'Hello.', 'hi from the phone', 'Hello.'])
})

test('a busy session needs a clear yes, and what it runs stops with it', async () => {
  const { id, record } = await openOnPc('do: loop', 'busy')
  const child = await until('its command to run', () => (existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0))
  await assert.rejects(runs.takeOver(id, false), /started working/)
  assert.ok(isAlive(record.pid) && isAlive(child))
  await runs.takeOver(id, true)
  assert.ok(!isAlive(record.pid))
  await until('its command to stop', () => !isAlive(child), 3000)
  await sendAndWait(id, 'go on')
  assert.equal((await texts(id)).at(-1), 'Hello.')
})

// A stand-in program, with one of its own running in it.
async function program() {
  const p = spawn(process.execPath, ['-e', `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']); console.log(c.pid); setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'ignore'] })
  started.push(p)
  const child = await new Promise<number>(done => p.stdout!.once('data', d => done(Number(d))))
  return { pid: p.pid!, child }
}

test('a program that only took over the process id is never closed', async () => {
  const { pid } = await program()
  const id = await chatOnDisk()
  const record = join(config, 'sessions', `${pid}.json`)
  // The record is older than the program.
  writeFileSync(record, JSON.stringify({ pid, sessionId: id, startedAt: Date.now() - 60_000, status: 'idle' }))
  await index.refresh()
  assert.equal(index.get(id)!.state, 'open')
  await runs.takeOver(id, false)
  assert.ok(isAlive(pid))
  // The leftover no longer holds the chat.
  await index.refresh()
  assert.equal(index.get(id)!.state, 'closed')
  // Nor is one that started earlier, when the exact start doesn't match.
  assert.equal(await closeSession({ pid, sessionId: id, startedAt: Date.now() + 1000, procStart: '134000000000000000' }), 'other')
  assert.ok(isAlive(pid))
  assert.equal(await closeSession({ pid: 999_999_999, sessionId: id, startedAt: Date.now() }), 'gone')
})

test('a session this helper runs in is not closed', async () => {
  const { pid, child } = await program()
  assert.equal(await closeSession({ pid, sessionId: 'x', startedAt: Date.now() + 1000 }, child), 'self')
  assert.ok(isAlive(pid) && isAlive(child))
  assert.equal(await closeSession({ pid, sessionId: 'x', startedAt: Date.now() + 1000 }), 'closed')
  assert.ok(!isAlive(pid))
  await until('its child to stop', () => !isAlive(child), 3000)
})

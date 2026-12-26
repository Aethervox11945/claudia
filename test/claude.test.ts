import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { query } from '@anthropic-ai/claude-agent-sdk'

import { ChatIndex } from '../src/server/chats'
import { Follower } from '../src/server/transcript'
import type { Item } from '../src/shared/types'
import { prompt, says, toText } from './lines'
import { isolatedEnv, startMockApi } from './mock-api'

// Real Claude Code, a mock API and a temporary config folder.
const root = mkdtempSync(join(tmpdir(), 'phone-c-'))
const config = join(root, 'config')
const cwd = join(root, 'my-project')
mkdirSync(config)
mkdirSync(cwd)
process.env.CLAUDE_CONFIG_DIR = config
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

test('a real chat goes from working to waiting to closed, and streams in live', { timeout: 60_000 }, async () => {
  const target = join(cwd, 'a.txt')
  const api = await startMockApi(body =>
    JSON.stringify(body.messages).includes('tool_result')
      ? [{ type: 'text', text: 'All done.' }]
      : [{ type: 'text', text: 'Making a file.' }, { type: 'tool_use', id: 'toolu_1', name: 'Write', input: { file_path: target, content: 'hi\n' } }])
  const index = new ChatIndex()
  const items: Item[] = []
  const states = new Set<string>()
  let follower: Follower | undefined
  const look = async () => {
    const [chat] = await index.refresh()
    if (!chat) return
    states.add(chat.state)
    follower ??= new Follower(index.pathOf(chat.id)!, 0)
    items.push(...(await follower.next())!.items)
    return chat
  }
  let answer!: () => void
  const answered = new Promise<void>(r => (answer = r))
  const run = (async () => {
    for await (const _ of query({ prompt: 'Make a file', options: { cwd, env: isolatedEnv(config, api.url), canUseTool: async (_name, input) => (await answered, { behavior: 'allow', updatedInput: input }) } }));
  })()
  try {
    for (let i = 0; i < 300 && !states.has('waiting'); i++) await look(), await sleep(30)
    assert.ok(states.has('waiting'), `saw ${[...states]}`)
    for (let i = 0; i < 60 && !items.some(it => it.k === 'tool'); i++) await look(), await sleep(30)
    // The question is readable while it is still open.
    assert.ok(items.some(i => i.k === 'tool' && i.path === target))
    assert.ok(!existsSync(target))
  } finally {
    answer()
  }
  await run
  for (let i = 0; i < 100 && (await look())?.state !== 'closed'; i++) await sleep(30)
  const chat = await look()
  api.close()
  assert.equal(chat?.state, 'closed')
  assert.equal(chat?.title, 'Make a file')
  assert.equal(chat?.folder, 'my-project')
  assert.deepEqual(items.map(i => i.k), ['user', 'text', 'tool', 'result', 'text'])
})

test('700 chats list quickly, and an unchanged list costs little', { timeout: 60_000 }, async () => {
  const dir = join(config, 'projects', 'C--many')
  mkdirSync(dir, { recursive: true })
  for (let i = 0; i < 700; i++) {
    const id = randomUUID()
    writeFileSync(join(dir, `${id}.jsonl`), toText([{ ...prompt(`Chat ${i}`), cwd: 'C:\\many', sessionId: id }, says('x'.repeat(20_000))]))
  }
  const index = new ChatIndex()
  const time = async () => {
    const started = performance.now()
    const count = (await index.refresh()).length
    return { count, ms: Math.round(performance.now() - started) }
  }
  const first = await time()
  const again = await time()
  console.log(`first ${first.ms} ms, unchanged ${again.ms} ms`)
  assert.ok(first.count >= 700)
  assert.ok(first.ms < 3000 && again.ms < 400)
})

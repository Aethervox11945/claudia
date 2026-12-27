import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, get } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { listChanges, readChange, toLines } from '../src/server/changes'
import { ChatIndex } from '../src/server/chats'
import { listFolder, openIn } from '../src/server/files'
import { listTasks, readTask } from '../src/server/tasks'
import { Terminals } from '../src/server/terminal'
import type { TerminalRun } from '../src/shared/types'
import { calls, prompt, returns, says, toText } from './lines'

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'phone-t-')))
const config = join(root, 'config')
process.env.CLAUDE_CONFIG_DIR = config
const project = join(root, 'project')
mkdirSync(join(project, 'src'), { recursive: true })
const chat = randomUUID()
const file = join(config, 'projects', 'p', `${chat}.jsonl`)
mkdirSync(join(file, '..'), { recursive: true })
writeFileSync(file, toText([prompt('Hello'), says('Hi')].map(r => ({ ...r, cwd: project, sessionId: chat }))))
const index = new ChatIndex()
await index.refresh()
const terminals = new Terminals(index)
after(() => {
  terminals.closeAll()
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
})

async function until<T>(what: string, look: () => T | undefined | false, ms = 20_000): Promise<T> {
  for (const end = Date.now() + ms; ; await new Promise(r => setTimeout(r, 20))) {
    const found = look()
    if (found) return found
    if (Date.now() > end) throw new Error(`Waited too long: ${what}`)
  }
}
// Follows one the way a phone does.
async function watch(n: number) {
  const server = createServer((_, res) => (res.writeHead(200), terminals.watch(res, 'phone', chat, n)))
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const state = { runs: [] as TerminalRun[], cwd: '', close: () => (server.closeAllConnections(), server.close()), isEnded: false, isClosed: false }
  get({ port: (server.address() as AddressInfo).port, host: '127.0.0.1' }, res => {
    let left = ''
    res.setEncoding('utf8').on('end', () => (state.isEnded = true)).on('error', () => undefined).on('data', d => {
      const parts = (left + d).split('\n\n')
      left = parts.pop()!
      for (const part of parts.filter(p => p.startsWith('data: '))) {
        const e = JSON.parse(part.slice(6))
        if (e.k === 'all') Object.assign(state, { runs: e.runs, cwd: e.cwd })
        if (e.k === 'closed') state.isClosed = true
        if (e.k === 'run') state.runs.push(e.run)
        if (e.k === 'out') state.runs.find(r => r.id === e.id)!.text += e.text
        if (e.k === 'end') (Object.assign(state.runs.find(r => r.id === e.id)!, { code: e.code, isStopped: e.isStopped }), (state.cwd = e.cwd))
      }
    })
  }).on('error', () => undefined)
  await until('the first state', () => state.cwd !== '')
  return state
}
const run = async (t: Awaited<ReturnType<typeof watch>>, n: number, command: string) => {
  const id = randomUUID()
  terminals.run(chat, n, id, command)
  return until(command, () => t.runs.find(r => r.id === id && r.code !== undefined))
}
const node = (script: string) => `node -e "${script}"`

test('the terminal runs commands, keeps its folder and tells how they ended', async () => {
  const t = await watch(1)
  assert.equal(t.cwd, project)
  assert.match((await run(t, 1, "echo 'héllo ✓'")).text, /^héllo ✓\r?\n$/)
  assert.equal((await run(t, 1, 'cd src')).code, 0)
  assert.equal(t.cwd, join(project, 'src'))
  assert.equal((await run(t, 1, node('process.exit(3)'))).code, 3)
  const bad = await run(t, 1, 'no-such-command-here')
  assert.notEqual(bad.code, 0)
  assert.match(bad.text, /no-such-command-here/)
  assert.doesNotMatch(bad.text, /\x1e|CLIXML/)
  // Nothing of this helper's own session or its command gets through.
  assert.equal((await run(t, 1, node("console.log(Object.keys(process.env).filter(k => /^(ANTHROPIC|CLAUDIA)/i.test(k)).length)"))).text.trim(), '0')
  t.close()
})

test('what is typed reaches the command, and one id runs once', async () => {
  const t = await watch(2)
  const id = randomUUID()
  const ask = `${node("process.stdin.once('data', d => { console.log('got ' + String(d).trim()); process.exit() }); console.log('name?')")}`
  terminals.run(chat, 2, id, ask)
  terminals.run(chat, 2, id, ask)
  assert.throws(() => terminals.run(chat, 2, randomUUID(), 'echo no'), /still running/)
  assert.deepEqual(terminals.running(chat).map(r => r.n), [2])
  await until('the question', () => t.runs[0]?.text.includes('name?'))
  terminals.type(chat, 2, 'Sam')
  await until('the end', () => t.runs[0]?.code === 0)
  assert.match(t.runs[0]!.text, /got Sam/)
  assert.equal(t.runs.length, 1)
  assert.throws(() => terminals.type(chat, 2, 'late'), /already ended/)
  terminals.dropDevice('phone')
  await until('a removed phone to be cut off', () => t.isEnded)
  t.close()
})

test('Stop ends a command with all it started', async () => {
  const t = await watch(3)
  const id = randomUUID()
  const beat = join(root, 'beat.txt').replaceAll('\\', '/')
  terminals.run(chat, 3, id, node(`console.log('up'); setInterval(() => require('fs').writeFileSync('${beat}', String(Date.now())), 50)`))
  await until('it to run', () => t.runs[0]?.text.includes('up') && existsSync(beat))
  terminals.stop(chat, 3)
  await until('it to stop', () => t.runs[0]?.code !== undefined)
  assert.equal(t.runs[0]!.isStopped, true)
  await new Promise(r => setTimeout(r, 300))
  const last = readFileSync(beat, 'utf8')
  await new Promise(r => setTimeout(r, 300))
  assert.equal(readFileSync(beat, 'utf8'), last)
  t.close()
})

test('closing a terminal ends its command, and it opens again empty', async () => {
  const t = await watch(3)
  const beat = join(root, 'closed.txt').replaceAll('\\', '/')
  terminals.run(chat, 3, randomUUID(), node(`setInterval(() => require('fs').writeFileSync('${beat}', String(Date.now())), 50)`))
  await until('it to run', () => existsSync(beat))
  assert.ok(terminals.open(chat).includes(3))
  terminals.close(chat, 3)
  assert.ok(!terminals.open(chat).includes(3))
  assert.deepEqual(terminals.running(chat), [])
  await until('the phone to hear of it', () => t.isEnded)
  assert.equal(t.isClosed, true)
  await new Promise(r => setTimeout(r, 1500))
  const last = readFileSync(beat, 'utf8')
  await new Promise(r => setTimeout(r, 300))
  assert.equal(readFileSync(beat, 'utf8'), last)
  t.close()
  const again = await watch(3)
  assert.deepEqual([again.runs, again.cwd], [[], project])
  again.close()
  // One that was never opened.
  terminals.close('no-such-chat', 1)
})

test('very long output keeps its end', async () => {
  const t = await watch(4)
  const long = await run(t, 4, node("for (let i = 0; i < 40000; i++) console.log('line ' + i)"))
  terminals.clear(chat, 4)
  assert.match(long.text, /line 39999\s*$/)
  t.close()
})

test('changes come from git, also those on the branch', async () => {
  const repo = join(root, 'repo')
  mkdirSync(join(repo, 'a b'), { recursive: true })
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: repo, stdio: 'pipe' })
  assert.equal((await listChanges(project, false)).isRepo, false)
  git('init', '-b', 'main')
  writeFileSync(join(repo, 'a b', 'ü.txt'), 'one\ntwo\nthree\n')
  writeFileSync(join(repo, 'gone.txt'), 'x\n')
  assert.deepEqual((await listChanges(repo, false)).files.map(f => f.kind), ['new', 'new'])
  git('add', '.'); git('commit', '-m', 'first')
  assert.deepEqual((await listChanges(repo, false)).files, [])
  git('switch', '-c', 'work')
  writeFileSync(join(repo, 'more.txt'), 'more\n'); git('add', '.'); git('commit', '-m', 'second')
  writeFileSync(join(repo, 'a b', 'ü.txt'), 'one\n2\nthree\n')
  rmSync(join(repo, 'gone.txt'))
  writeFileSync(join(repo, 'fresh.txt'), 'f1\nf2\n')
  writeFileSync(join(repo, '.env'), 'KEY=secret\n')
  const now = await listChanges(join(repo, 'a b'), false)
  assert.equal(now.branch, 'work')
  assert.equal(now.hasBranch, true)
  assert.deepEqual(Object.fromEntries(now.files.map(f => [f.path, [f.kind, f.added, f.removed]])), { '.env': ['new', 0, 0], 'a b/ü.txt': ['edited', 1, 1], 'fresh.txt': ['new', 2, 0], 'gone.txt': ['gone', 0, 1] })
  assert.ok((await listChanges(repo, true)).files.some(f => f.path === 'more.txt'))
  assert.deepEqual((await readChange(repo, false, 'a b/ü.txt')).lines.map(l => l.kind + l.text), ['sameone', 'deltwo', 'add2', 'samethree'])
  assert.equal((await readChange(repo, false, 'fresh.txt')).lines.length, 2)
  await assert.rejects(readChange(repo, false, '.env'), /logins or keys/)
  // Only what git lists: nothing beside the project, and no options.
  for (const path of ['../project', '--output=x', 'more.txt', 'a b', '.', '']) assert.deepEqual(await readChange(repo, false, path).then(c => c.lines, () => []), [], path)
  assert.equal(toLines('--- a\n+++ b\n@@ -1 +1 @@\n--- old\n+++ new\n')[0]!.text, '-- old')
})

test('only the project folder can be looked through', async () => {
  writeFileSync(join(project, 'readme.md'), '# Hi\n')
  writeFileSync(join(project, '.env'), 'KEY=secret\n')
  mkdirSync(join(project, '.git'))
  writeFileSync(join(project, '.git', 'config'), 'token\n')
  writeFileSync(join(root, 'outside.txt'), 'no\n')
  symlinkSync(root, join(project, 'way-out'), 'junction')
  const all = (await listFolder(project, ''))!
  assert.deepEqual(all.filter(e => e.name !== 'way-out').map(e => [e.path, e.isFolder]), [['src', true], ['readme.md', false]])
  const found = (await openIn(project, 'readme.md'))!
  assert.equal(found.kind, 'text')
  await found.file.close()
  for (const way of ['../outside.txt', 'src/../../outside.txt', 'way-out/outside.txt', '.env', '.env::$DATA', '.git/config', 'readme.md:x', join(root, 'outside.txt'), '//other/share/x', '\\\\other\\share\\x']) assert.equal(await openIn(project, way), undefined, way)
  for (const way of ['..', 'way-out', '.git', root]) assert.equal(await listFolder(project, way), undefined, way)
  assert.equal(await listFolder(config, ''), undefined)
  assert.equal(await listFolder('', ''), undefined)
})

test('background tasks are found, with how they ended and what they said', async () => {
  const output = join(root, 'tasks', 'one1.output')
  mkdirSync(join(output, '..'))
  writeFileSync(output, '\x1b[32mready\x1b[0m\n')
  const note = (id: string, status: string) => ({ type: 'queue-operation', operation: 'enqueue', content: `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n</task-notification>` })
  const path = join(root, 'tasks.jsonl')
  writeFileSync(path, toText([
    prompt('Go'),
    calls('t1', 'Bash', { command: 'serve', description: 'Serve it', run_in_background: true }), returns('t1', 'Running', { backgroundTaskId: 'one1', backgroundOutputPath: output }),
    calls('t2', 'Bash', { command: 'check' }), returns('t2', 'Running', { backgroundTaskId: 'two2', backgroundOutputPath: file }), note('two2', 'failed'),
    calls('t3', 'Agent', { description: 'Look around', prompt: 'x' }), returns('t3', 'Launched', { status: 'async_launched', agentId: 'three3' }), note('three3', 'completed'),
    says('<task-notification><task-id>one1</task-id><status>failed</status></task-notification>'),
  ]))
  assert.deepEqual((await listTasks(path, true)).map(t => [t.id, t.label, t.state, t.isAgent, t.hasOutput]), [['three3', 'Look around', 'done', true, false], ['two2', 'check', 'failed', false, true], ['one1', 'Serve it', 'running', false, true]])
  assert.equal((await listTasks(path, false)).find(t => t.id === 'one1')!.state, 'ended')
  assert.equal(await readTask(path, 'one1'), 'ready\n')
  // A record that points elsewhere opens nothing.
  assert.equal(await readTask(path, 'two2'), undefined)
  assert.equal(await readTask(path, 'nope'), undefined)
})

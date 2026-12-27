import assert from 'node:assert/strict'
import { appendFileSync, closeSync, mkdtempSync, openSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { projectOf } from '../src/server/chats'
import { cleanPrompt, parseLine } from '../src/server/parse'
import { Follower, readImage, readLine, readPage } from '../src/server/transcript'
import type { Chat, Item } from '../src/shared/types'
import { familyOf, inOrder, openQuestion, readAnswer, toProjects, toRows, treeOf } from '../src/web/rows'
import { bookkeeping, calls, picture, prompt, queued, returns, says, toText, withImages } from './lines'

const dir = mkdtempSync(join(tmpdir(), 'phone-t-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const parse = (value: object) => parseLine(Buffer.from(JSON.stringify(value)), 0)?.items ?? []

async function readAll(path: string, limit: number) {
  const items: Item[] = []
  let before: number | undefined
  for (;;) {
    const page = await readPage(path, before, limit)
    items.unshift(...page.items)
    if (!page.more) return items
    assert.ok(before === undefined || page.start < before, 'paging must move on')
    before = page.start
  }
}

test('pages of any size add up to the whole chat, once each', async () => {
  const rows: object[] = []
  for (let i = 0; i < 400; i++) {
    rows.push(prompt(`q${i} é漢🙂`), says(`a${i} ${'long '.repeat((i * 37) % 900)}`))
    if (i % 9 === 0) rows.push(bookkeeping(i * 4000))
    // One line far longer than a chunk.
    if (i === 200) rows.push(returns('big', 'y'.repeat(1_700_000)))
  }
  const path = join(dir, 'pages.jsonl')
  writeFileSync(path, toText(rows))
  const all = await readAll(path, 200)
  assert.equal(all.length, 801)
  assert.equal(new Set(all.map(i => i.at)).size, 801)
  assert.deepEqual(all.filter(i => i.k === 'user').map(i => (i.k === 'user' ? i.text : '')), Array.from({ length: 400 }, (_, i) => `q${i} é漢🙂`))
  for (const limit of [1, 7, 60]) assert.deepEqual(await readAll(path, limit), all, `limit ${limit}`)
})

test('empty, one-line and unfinished files', async () => {
  const path = join(dir, 'small.jsonl')
  writeFileSync(path, '')
  assert.deepEqual(await readPage(path, undefined, 60), { items: [], cuts: [], start: 0, end: 0, more: false })
  writeFileSync(path, '{"parentUuid":null,"unfin')
  assert.equal((await readPage(path, undefined, 60)).end, 0)
  const whole = toText([says('one')])
  writeFileSync(path, `${whole}{"parentUuid":null,"type":"us`)
  const page = await readPage(path, undefined, 60)
  assert.equal(page.items.length, 1)
  assert.equal(page.end, Buffer.byteLength(whole))
})

test('following gives every line once, however the writes are split', async () => {
  const path = join(dir, 'live.jsonl')
  writeFileSync(path, toText([says('before')]))
  const page = await readPage(path, undefined, 60)
  let follower = new Follower(path, page.end)
  const bytes = Buffer.from(toText(Array.from({ length: 40 }, (_, i) => says(`${i} 漢🙂`))))
  const got: string[] = []
  for (let i = 0; i < bytes.length; i += 97) {
    appendFileSync(path, bytes.subarray(i, i + 97))
    const next = await follower.next()
    for (const item of next!.items) if (item.k === 'text') got.push(item.text)
    // The phone slept: a new connection resumes from the last position.
    if (i % 5 === 0) follower = new Follower(path, next!.end)
  }
  assert.deepEqual(got, Array.from({ length: 40 }, (_, i) => `${i} 漢🙂`))
  writeFileSync(path, '')
  assert.equal(await follower.next(), undefined)
})

test('a rewound part of the chat disappears, in a page and live', async () => {
  const path = join(dir, 'rewind.jsonl')
  const [q1, a1, q2, a2] = [prompt('first'), says('answer'), prompt('wrong turn'), says('lost')]
  const q3 = prompt('better', a1.uuid)
  writeFileSync(path, toText([q1, a1, { ...q2, parentUuid: a1.uuid }, a2]))
  const before = await readPage(path, undefined, 60)
  const follower = new Follower(path, before.end)
  appendFileSync(path, toText([q3]))
  const next = await follower.next()
  const texts = (items: Item[], cuts: typeof before.cuts) => toRows(items, cuts).map(r => ('item' in r && 'text' in r.item ? r.item.text : ''))
  assert.deepEqual(texts([...before.items, ...next!.items], next!.cuts), ['first', 'answer', 'better'])
  const page = await readPage(path, undefined, 60)
  assert.deepEqual(texts(page.items, page.cuts), ['first', 'answer', 'better'])
})

test('a 400 MB transcript opens at once', { timeout: 60_000 }, async () => {
  const path = join(dir, 'huge.jsonl')
  const block = Buffer.from(toText([says('old'), ...Array.from({ length: 40 }, () => bookkeeping(100_000)), prompt('p')]))
  const file = openSync(path, 'w')
  for (let written = 0; written < 400e6; written += block.length) writeSync(file, block)
  closeSync(file)
  const memory = process.memoryUsage().rss
  const started = performance.now()
  const page = await readPage(path, undefined, 60)
  const took = performance.now() - started
  console.log(`opened in ${took.toFixed(0)} ms with ${page.items.length} items, ${((process.memoryUsage().rss - memory) / 1e6).toFixed(0)} MB more memory`)
  assert.ok(page.items.length > 0 && page.more)
  assert.ok(took < 1000, `took ${took} ms`)
})

test('one line in full, and only from a real line start', async () => {
  const path = join(dir, 'line.jsonl')
  const text = 'z'.repeat(50_000)
  writeFileSync(path, toText([says('a'), returns('t', text)]))
  const at = (await readPage(path, undefined, 60)).items[1]!
  assert.ok(at.k === 'result' && at.cut && at.text.length < text.length)
  const [full] = await readLine(path, at.at)
  assert.ok(full?.k === 'result' && !full.cut && full.text === text)
  assert.deepEqual(await readLine(path, at.at + 1), [])
  assert.deepEqual(await readLine(path, 1e9), [])
})

test('what people typed shows without the machinery around it', () => {
  assert.equal(cleanPrompt('<system-reminder>\nx\n</system-reminder>\nHello'), 'Hello')
  assert.equal(cleanPrompt('<command-name>/compact</command-name><command-args>now</command-args>'), '/compact now')
  assert.equal(cleanPrompt('<local-command-stdout>ok</local-command-stdout>'), '')
  assert.deepEqual(parse(prompt('x', null, { isMeta: true })), [])
  assert.deepEqual(parse(prompt('x', null, { origin: { kind: 'task-notification' } })), [])
  assert.deepEqual(parse({ ...says('inner'), isSidechain: true }), [])
  assert.equal(parse(prompt('[Request interrupted by user]'))[0]!.k, 'note')
  const queued = (origin: object, commandMode = 'prompt') => ({ parentUuid: null, type: 'attachment', attachment: { type: 'queued_command', prompt: 'also this', commandMode, origin } })
  assert.equal(parse(queued({ kind: 'human' }))[0]!.k, 'user')
  assert.deepEqual(parse(queued({ kind: 'task-notification' }, 'task-notification')), [])
  assert.deepEqual(parse(queued({ kind: 'peer' })), [])
})

test('odd or broken lines never throw', () => {
  for (const value of [{ parentUuid: null }, { parentUuid: null, type: 'user' }, { parentUuid: null, type: 'assistant', message: { content: [null, 5, { type: 'tool_use' }] } }, { type: 'user', message: { content: [{ type: 'tool_result' }] } }])
    assert.doesNotThrow(() => parse(value))
  assert.equal(parseLine(Buffer.from('{"parentUuid":nul'), 0), undefined)
})

test('calls join their results, and edits show the real patch', () => {
  const patch = { structuredPatch: [{ oldStart: 1, newStart: 1, lines: [' same', '-old', '+new', '\\ No newline at end of file'] }] }
  const lines = [calls('1', 'Read', { file_path: 'C:\\a\\b.ts' }), returns('1', 'text'), calls('2', 'Bash', { command: 'npm test' }), returns('2', 'no', undefined, true), calls('3', 'Edit', { file_path: '/a/c.ts', old_string: 'old', new_string: 'new' }), returns('3', 'ok', patch)]
  const rows = toRows(lines.flatMap((l, at) => parseLine(Buffer.from(JSON.stringify(l)), at)!.items), [])
  assert.deepEqual(rows.map(r => r.k), ['tools', 'edit'])
  assert.ok(rows[0]!.k === 'tools' && rows[0]!.calls[0]!.tool.label === 'Read b.ts' && rows[0]!.calls[1]!.result?.error)
  assert.ok(rows[1]!.k === 'edit')
  assert.deepEqual(rows[1]!.call.result?.diff?.map(d => d.kind), ['same', 'del', 'add'])
})

test('images are named by their place, and only real pictures come out', async () => {
  const png = Buffer.from('89504e470d0a1a0a0001', 'hex')
  const jpg = Buffer.from('ffd8ffe000', 'hex')
  const script = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
  const path = join(dir, 'images.jsonl')
  writeFileSync(path, toText([
    withImages('Look', [picture(png), picture(jpg, 'image/jpeg')]),
    withImages('', [picture(png)]),
    queued('And this', [picture(jpg)]),
    returns('t1', [{ type: 'text', text: 'Saved' }, picture(png)]),
    withImages('Bad', [picture(script), { type: 'image', source: { type: 'url', url: 'https://evil.example/x.png' } }]),
  ]))
  const { items } = await readPage(path, undefined, 50)
  assert.deepEqual(items.map((i: any) => [i.k, i.text, i.images]), [
    ['user', 'Look', [0, 1]], ['user', '', [0]], ['user', 'And this', [0]], ['result', 'Saved', [0]], ['user', 'Bad', [0]],
  ])
  assert.ok(!JSON.stringify(items).includes(png.toString('base64')), 'pages carry no image data')
  assert.deepEqual(await readImage(path, items[0]!.at, 1), { type: 'image/jpeg', body: jpg })
  // The transcript called it a PNG.
  assert.equal((await readImage(path, items[2]!.at, 0))?.type, 'image/jpeg')
  assert.deepEqual(await readImage(path, items[3]!.at, 0), { type: 'image/png', body: png })
  for (const [at, i] of [[items[4]!.at, 0], [items[0]!.at, 2], [items[0]!.at + 1, 0], [1e9, 0]] as const) assert.equal(await readImage(path, at, i), undefined)
})

const colors = { questions: [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue', description: '' }] }] }

test('a question keeps its choices and what was answered, on a line of its own', () => {
  const items = [
    calls('b', 'Bash', { command: 'ls' }), returns('b', 'x'),
    calls('q', 'AskUserQuestion', colors), returns('q', 'Answered.', { ...colors, answers: { 'Which color?': 'Blue' } }),
    calls('c', 'Bash', { command: 'ls' }),
  ].flatMap((line, at) => parse(line).map(i => ({ ...i, at })))
  const rows = toRows(items, [])
  assert.deepEqual(rows.map(r => r.k), ['tools', 'question', 'tools'])
  const row = rows[1]
  assert.ok(row?.k === 'question')
  assert.deepEqual(row.call.tool.questions?.[0]?.options, colors.questions[0]!.options)
  assert.deepEqual(row.call.result?.answers, { 'Which color?': 'Blue' })
  // Other tools, and shapes nobody knows, stay ordinary.
  assert.equal((parse(calls('x', 'AskUserQuestion', { questions: 'odd' }))[0] as any).questions, undefined)
  assert.equal((parse(returns('x', 'y', { answers: ['odd'] }))[0] as any).answers, undefined)
})

test('a question is open until it is answered or the chat goes on', () => {
  const open = (...lines: object[]) => openQuestion(lines.flatMap(parse))
  const ask = calls('q', 'AskUserQuestion', colors)
  assert.equal(open(prompt('Hi'), ask), 'q')
  assert.equal(open(ask, returns('q', 'Interrupted', undefined, true)), 'q')
  assert.equal(open(ask, returns('q', 'Answered.')), undefined)
  assert.equal(open(ask, prompt('Never mind')), undefined)
  assert.equal(open(ask, returns('q', 'No', undefined, true), says('Then I will choose.')), undefined)
  assert.equal(open(calls('b', 'Bash', { command: 'ls' })), undefined)
  assert.equal(open(), undefined)
})

test('answers are matched to their options', () => {
  const q = (multi: boolean, ...labels: string[]) => ({ question: '', header: '', multi, options: labels.map(label => ({ label, description: '' })) })
  assert.deepEqual(readAnswer(q(false, 'Red', 'Blue'), 'Blue'), { picked: ['Blue'], own: '' })
  assert.deepEqual(readAnswer(q(false, 'Red', 'Blue'), 'Red, but dark'), { picked: [], own: 'Red, but dark' })
  assert.deepEqual(readAnswer(q(true, 'A', 'A, B', 'C'), 'A, B, C'), { picked: ['A, B', 'C'], own: '' })
  assert.deepEqual(readAnswer(q(true, 'Small', 'Large'), 'Large, and $& more'), { picked: ['Large'], own: 'and $& more' })
})

test('a worktree belongs to its project', () => {
  assert.equal(projectOf('C:\\code\\shop\\.claude\\worktrees\\brave-otter'), 'C:\\code\\shop')
  assert.equal(projectOf('/home/x/shop/.claude/worktrees/a/src'), '/home/x/shop')
  assert.equal(projectOf('C:\\x\\AppData\\Roaming\\Claude\\scratch-workspaces\\a1\\b2\\scratch-2026-10-12-ef7ed8'), '')
  for (const path of ['C:\\code\\shop', 'C:\\code\\worktrees\\a', 'C:\\code\\scratch-pad', '']) assert.equal(projectOf(path), path)
})

test('chats are sorted into projects', () => {
  const chat = (id: string, project: string, at: number, state: Chat['state'] = 'closed'): Chat => ({ id, title: id, folder: project.split('\\').at(-1)!, project, path: project, at, state, isPhone: false })
  const projects = toProjects([
    chat('a', 'C:\\code\\shop', 1), chat('b', 'c:\\Code\\Shop', 9), chat('c', 'C:\\code\\shop', 5, 'working'),
    chat('d', 'C:\\old\\shop', 2, 'waiting'), chat('e', 'C:\\code\\api', 20),
  ])
  // One that needs an answer comes first, then the latest.
  assert.deepEqual(projects.map(p => [p.name, p.hint, p.state, p.chats.map(c => c.id)]), [
    ['shop', 'in old', 'waiting', ['d']],
    ['api', undefined, 'closed', ['e']],
    ['Shop', 'in Code', 'working', ['c', 'b', 'a']],
  ])
})

test('sessions are listed under the chat they were started from', () => {
  const chat = (id: string, at: number, parent?: string, state: Chat['state'] = 'closed', project = 'C:\\code\\shop'): Chat =>
    ({ id, title: id, folder: project.split('\\').at(-1)!, project, path: project, at, state, isPhone: false, ...(parent ? { parent } : {}) })
  const all = [chat('a', 9), chat('b', 1), chat('c', 2, 'b', 'waiting', 'C:\\code\\api'), chat('d', 3, 'c'), chat('e', 4, 'gone'), chat('f', 5, 'g'), chat('g', 6, 'f')]
  const [shop, ...others] = toProjects(all)
  assert.equal(others.length, 0)
  assert.equal(shop!.name, 'shop')
  // What needs an answer brings up its whole family.
  assert.deepEqual(shop!.families.map(f => [f.chat.id, f.nested.map(c => c.id)]), [['b', ['d', 'c']], ['a', []], ['g', []], ['f', []], ['e', []]])
  const byId = new Map(all.map(c => [c.id, c]))
  for (const id of ['b', 'c', 'd']) assert.deepEqual(familyOf(id, byId).map(c => c.id), ['b', 'c', 'd'])
  assert.deepEqual(familyOf('a', byId).map(c => c.id), ['a'])
})

test('the session switcher is a tree, the last used first', () => {
  const chat = (id: string, at: number, parent?: string): Chat => ({ id, title: id, folder: '', project: '', path: '', at, state: 'closed', isPhone: false, ...(parent ? { parent } : {}) })
  const tree = treeOf([chat('main', 1), chat('a', 2, 'main'), chat('b', 9, 'main'), chat('a1', 5, 'a'), chat('lost', 3, 'gone')])
  assert.deepEqual(tree.map(t => [t.chat.id, t.depth]), [['main', 0], ['b', 1], ['a', 1], ['a1', 2], ['lost', 1]])
  assert.deepEqual(treeOf([]), [])
})

test('an order made by hand holds, and what is new comes on top', () => {
  const all = [{ id: 'new', at: 20 }, { id: 'a', at: 9 }, { id: 'b', at: 8 }, { id: 'c', at: 7 }, { id: 'old', at: 1 }]
  const sorted = (ids: string[] | undefined) => inOrder(all, ids && { at: 10, ids }, x => x.id, x => x.at).map(x => x.id)
  assert.deepEqual(sorted(undefined), ['new', 'a', 'b', 'c', 'old'])
  assert.deepEqual(sorted(['c', 'gone', 'a', 'b']), ['new', 'c', 'a', 'b', 'old'])
})

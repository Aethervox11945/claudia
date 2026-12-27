import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { Auth } from '../src/server/auth'
import { Started } from '../src/server/started'
import { draw, lastUsed } from '../src/server/window'
import type { Look } from '../src/server/window'

const dir = mkdtempSync(join(tmpdir(), 'phone-w-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const now = new Date(2026, 5, 10, 12).getTime()
const url = 'https://my-pc.example.ts.net'
const show = (look: Partial<Look>) => draw({ phones: [], local: 'http://localhost:4517', isLocalOnly: false, width: 110, isPlain: true, ...look }, now)
const phone = { id: 'a', name: 'Android', seenAt: now - 3_600_000, isOpen: false }
const code = { text: 'ABCDE23456', endsAt: now + 9.5 * 60_000 }

test('the window says whether there is anything to pair', () => {
  const paired = show({ url, phones: [phone] })
  assert.match(paired, /Your phone is paired[\s\S]*Android +last used today[\s\S]*Nothing to scan/)
  assert.ok(!paired.includes('▄▄▄▄▄ █') && !paired.includes('ABCDE'))
  const first = show({ url, code })
  assert.match(first, /Pair your phone[\s\S]*ABCDE-23456[\s\S]*10 more minutes/)
  assert.match(show({ url, code, phones: [phone] }), /Pair another phone[\s\S]*Phones paired before stay paired/)
  assert.match(show({ url, phones: [phone], news: 'Android is paired.' }), /✓ Android is paired/)
  assert.match(show({ url, phones: [phone], news: 'Android is paired.', isNew: true }), /✓ Android is paired[\s\S]*Next: tap Install/)
  assert.ok(!show({ phones: [phone], isLocalOnly: true, isNew: true }).includes('tap Install'))
  assert.match(first, /Install Tailscale/)
  assert.match(show({ url, isSignedOut: true }), /Claude Code isn't signed in\. Open a terminal, type claude/)
  assert.ok(!show({ url }).includes('signed in'))
  assert.match(show({ url, isExpired: true }), /no longer valid\. Press P/)
  assert.match(show({ phones: [phone], problem: 'Tailscale is off.' }), /can't connect yet[\s\S]*Tailscale is off/)
  assert.match(show({ url, phones: [{ ...phone, isOpen: true }] }), /open now/)
})

test('it fits the window, and a name cannot steer the terminal', () => {
  for (const width of [60, 80, 120]) for (const line of show({ url, code, phones: [phone], isNew: true, isSignedOut: true, width, problem: 'x '.repeat(200) }).split('\n')) assert.ok(line.length <= Math.max(width, 44), `${width}: ${line}`)
  assert.ok(!show({ url, phones: [{ ...phone, name: 'a\u001b[2Jb\u202e' }] }).includes('\u001b'))
  assert.equal(lastUsed(undefined, now), 'not used yet')
  assert.equal(lastUsed(now - 86_400_000, now), 'last used yesterday')
})

test('pairing, wrong tries and removals are heard of', () => {
  const auth = new Auth(join(dir, 'devices.json'))
  const heard: (string | undefined)[] = []
  auth.onChange = news => void heard.push(news?.paired)
  const first = auth.newCode()
  assert.ok(auth.codeEndsAt! > Date.now())
  auth.pair(first, 'My phone')
  assert.deepEqual(heard, ['My phone'])
  assert.equal(auth.codeEndsAt, undefined)
  auth.newCode()
  for (let i = 0; i < 5; i++) auth.pair('WRONGWRONG', 'x')
  assert.equal(auth.codeEndsAt, undefined)
  auth.remove(auth.list()[0]!.id)
  assert.deepEqual(heard, ['My phone', undefined, undefined])
})

test('sessions the Claude app started are found, and nothing else is kept', async () => {
  const folder = join(dir, 'app')
  mkdirSync(join(folder, 'one', 'two'), { recursive: true })
  const save = (id: string, chat: string, from?: string) => writeFileSync(join(folder, 'one', 'two', `local_${id}.json`), JSON.stringify({ sessionId: `local_${id}`, cliSessionId: chat, title: 'x', ...(from ? { spawnedFrom: { sessionId: `local_${from}` } } : {}) }))
  save('1', 'chat-1')
  save('2', 'chat-2', '1')
  save('3', 'chat-3', 'gone')
  writeFileSync(join(folder, 'one', 'two', 'local_4.json'), '{"half')
  // Put away twice over, and once where a twin of it is still in use.
  const put = (name: string, value: object) => writeFileSync(join(folder, 'one', `local_${name}.json`), JSON.stringify({ sessionId: `local_${name}`, ...value }))
  put('5', { cliSessionId: 'chat-5', title: 'Away', isArchived: true, forkedFromSessionId: 'local_1' })
  put('6', { cliSessionId: 'chat-6', title: ' ', isArchived: true })
  put('7', { cliSessionId: 'chat-6', isArchived: false })
  const file = join(dir, 'started.json')
  const started = new Started(file, async () => [folder, join(dir, 'missing')])
  await started.refresh()
  assert.deepEqual(['chat-1', 'chat-2', 'chat-3'].map(c => started.of(c)), [undefined, { parent: 'chat-1', appId: 'local_2' }, undefined])
  assert.deepEqual(started.of('chat-5'), { parent: 'chat-1', appId: 'local_5' })
  assert.deepEqual(started.inApp('chat-5'), { title: 'Away', isArchived: true })
  assert.deepEqual(started.inApp('chat-6'), { title: undefined, isArchived: false })
  assert.equal(started.inApp('chat-9'), undefined)
  started.add('mine', 'chat-1')
  assert.deepEqual(new Started(file).of('mine'), { parent: 'chat-1' })
})

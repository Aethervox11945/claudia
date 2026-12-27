import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'

import { Accounts } from '../src/server/accounts'
import { ChatIndex } from '../src/server/chats'
import { Runs } from '../src/server/runs'
import { isolatedEnv, startMockApi } from './mock-api'
import { prompt, says, toText } from './lines'

// Made-up logins in a temporary folder. Nothing here reaches Anthropic.
const root = mkdtempSync(join(tmpdir(), 'phone-a-'))
const config = join(root, 'config')
process.env.CLAUDE_CONFIG_DIR = config
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }))

const ANN = '11111111-1111-4111-8111-111111111111'
const BOB = '22222222-2222-4222-8222-222222222222'
const store = join(config, 'account-switcher')
const credentials = join(config, '.credentials.json')
const global = join(config, '.claude.json')
const savedAt = (id: string) => join(store, 'cli', `${id}.json`)
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const write = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value))
const login = (name: string, more = {}) => ({ accessToken: `SECRET-a-${name}`, refreshToken: `SECRET-r-${name}`, expiresAt: Date.now() + 1e8, subscriptionType: 'max', ...more })
const profile = (id: string, name: string) => ({ accountUuid: id, emailAddress: `${name}@example.com`, organizationName: `${name}'s org`, extra: 1 })
const mcp = { 'plugin:x|1': { accessToken: 'SECRET-mcp', serverUrl: 'https://x.example' } }

let asked: string[] = []
let answer: { uuid: string; email?: string; orgName?: string; orgUuid?: string } | undefined
const accounts = new Accounts(async token => (asked.push(token), answer))
const stray = () => [...readdirSync(config), ...readdirSync(store), ...readdirSync(join(store, 'cli'))].filter(f => f.endsWith('.tmp'))

beforeEach(() => {
  rmSync(config, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  mkdirSync(join(store, 'cli'), { recursive: true })
  asked = []
  answer = undefined
  // Ann is in use, with newer tokens than her saved copy; Bob is saved.
  write(credentials, { mcpOAuth: mcp, claudeAiOauth: login('ann-new', { accountUuid: ANN }), other: true })
  write(global, { numStartups: 5, oauthAccount: profile(ANN, 'ann'), projects: { a: 1 } })
  write(savedAt(ANN), { claudeAiOauth: login('ann-old'), oauthAccount: profile(ANN, 'ann'), savedAt: 1 })
  write(savedAt(BOB), { claudeAiOauth: login('bob'), oauthAccount: profile(BOB, 'bob'), savedAt: 1 })
  write(join(store, 'accounts.json'), { accounts: { [ANN]: { email: 'ann@example.com', orgName: 'Home' }, [BOB]: { email: 'bob@example.com' } } })
})

test('the phone gets names and never a token', async () => {
  write(join(store, 'labels.json'), { [BOB]: 'Work' })
  const list = await accounts.list()
  assert.deepEqual(list.map(a => [a.name, a.email, a.org, a.plan, a.state]), [
    ['ann@example.com', undefined, 'Home', 'max', 'current'],
    ['Work', 'bob@example.com', undefined, 'max', 'saved'],
  ])
  assert.doesNotMatch(JSON.stringify(list), /SECRET/)
  assert.deepEqual(asked, [])
})

test('a switch saves the login in use, and keeps everything beside it', async () => {
  const tokens = read(credentials).claudeAiOauth
  await accounts.switchTo(BOB)
  assert.deepEqual(read(credentials), { mcpOAuth: mcp, claudeAiOauth: read(savedAt(BOB)).claudeAiOauth, other: true })
  assert.deepEqual(read(global), { numStartups: 5, oauthAccount: profile(BOB, 'bob'), projects: { a: 1 } })
  const ann = read(savedAt(ANN))
  assert.deepEqual([ann.claudeAiOauth, ann.oauthAccount], [tokens, profile(ANN, 'ann')])
  assert.ok(ann.savedAt > 1)
  assert.equal((await accounts.list())[0]!.id, BOB)
  await accounts.switchTo(ANN)
  assert.deepEqual(read(credentials).claudeAiOauth, tokens)
  assert.deepEqual(stray(), [])
})

test('choosing the one in use never puts back its older tokens', async () => {
  const before = readFileSync(credentials, 'utf8')
  await accounts.switchTo(ANN)
  assert.equal(readFileSync(credentials, 'utf8'), before)
})

test('a login nobody can name is kept too, once', async () => {
  write(credentials, { claudeAiOauth: login('who') })
  assert.equal((await accounts.list())[0]!.name, 'Unidentified CLI login')
  await accounts.switchTo(BOB)
  const kept = readdirSync(join(store, 'cli')).filter(f => f.startsWith('unidentified-'))
  assert.equal(kept.length, 1)
  assert.equal(read(join(store, 'cli', kept[0]!)).claudeAiOauth.refreshToken, 'SECRET-r-who')
  await accounts.switchTo(kept[0]!.slice(0, -5))
  await accounts.switchTo(BOB)
  assert.equal(readdirSync(join(store, 'cli')).filter(f => f.startsWith('unidentified-')).length, 1)
})

test('a new login is named by Anthropic, asked once', async () => {
  const eve = '33333333-3333-4333-8333-333333333333'
  answer = { uuid: eve, email: 'eve@example.com' }
  write(credentials, { claudeAiOauth: login('eve') })
  await accounts.list()
  assert.equal((await accounts.list())[0]!.name, 'eve@example.com')
  assert.deepEqual(asked, ['SECRET-a-eve'])
  await accounts.switchTo(BOB)
  assert.equal(read(savedAt(eve)).oauthAccount.emailAddress, 'eve@example.com')
  assert.equal(read(join(store, 'accounts.json')).accounts[eve].email, 'eve@example.com')
  assert.equal(read(join(store, 'accounts.json')).accounts[ANN].email, 'ann@example.com')
})

const HOME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WORK = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ANN_WORK = `${ANN}.${WORK}`
const inOrg = (org: string, name: string) => ({ ...profile(ANN, 'ann'), organizationUuid: org, organizationName: name })

// Ann is in two organizations, and uses the one at home.
function twoOrgs() {
  write(global, { oauthAccount: inOrg(HOME, 'Home') })
  write(savedAt(ANN), { claudeAiOauth: login('ann-old', { expiresAt: 1 }), oauthAccount: inOrg(HOME, 'Home'), savedAt: 1 })
  write(savedAt(ANN_WORK), { claudeAiOauth: login('work'), oauthAccount: inOrg(WORK, 'Work'), savedAt: 1 })
  answer = { uuid: ANN, email: 'ann@example.com', orgName: 'Home', orgUuid: HOME }
}

test('logins to two organizations of one account are listed and switched apart', async () => {
  twoOrgs()
  assert.deepEqual((await accounts.list()).map(a => [a.id, a.name, a.state]), [
    [ANN, 'ann@example.com (Home)', 'current'],
    [ANN_WORK, 'ann@example.com (Work)', 'saved'],
    [BOB, 'bob@example.com', 'saved'],
  ])
  await accounts.switchTo(ANN_WORK)
  assert.equal(read(credentials).claudeAiOauth.refreshToken, 'SECRET-r-work')
  assert.equal(read(global).oauthAccount.organizationUuid, WORK)
  assert.equal(read(savedAt(ANN)).claudeAiOauth.refreshToken, 'SECRET-r-ann-new')
  assert.equal((await accounts.list())[0]!.id, ANN_WORK)
  await accounts.switchTo(ANN)
  assert.equal(read(credentials).claudeAiOauth.refreshToken, 'SECRET-r-ann-new')
  assert.equal(read(savedAt(ANN_WORK)).claudeAiOauth.refreshToken, 'SECRET-r-work')
})

test("a renewed login never takes another organization's place", async () => {
  twoOrgs()
  write(credentials, { claudeAiOauth: login('work-renewed', { accountUuid: ANN }) })
  // Even where the profile beside it still names the other one.
  answer = { uuid: ANN, email: 'ann@example.com', orgName: 'Work', orgUuid: WORK }
  await accounts.switchTo(BOB)
  assert.equal(read(savedAt(ANN)).claudeAiOauth.refreshToken, 'SECRET-r-ann-old')
  const work = read(savedAt(ANN_WORK))
  assert.deepEqual([work.claudeAiOauth.refreshToken, work.oauthAccount.organizationUuid], ['SECRET-r-work-renewed', WORK])
})

test('a second organization is saved beside the first', async () => {
  twoOrgs()
  rmSync(savedAt(ANN_WORK))
  write(global, { oauthAccount: inOrg(WORK, 'Work') })
  write(credentials, { claudeAiOauth: login('work-first', { accountUuid: ANN }) })
  answer = { uuid: ANN, email: 'ann@example.com', orgName: 'Work', orgUuid: WORK }
  await accounts.switchTo(ANN)
  assert.equal(read(credentials).claudeAiOauth.refreshToken, 'SECRET-r-ann-old')
  assert.equal(read(savedAt(ANN_WORK)).claudeAiOauth.refreshToken, 'SECRET-r-work-first')
  assert.equal(read(join(store, 'accounts.json')).accounts[ANN_WORK].orgName, 'Work')
})

test('offline, a guess keeps what it replaces, and an unknown one is kept apart', async () => {
  twoOrgs()
  answer = undefined
  // One that has not heard from Anthropic yet.
  const offline = new Accounts(async () => undefined)
  await offline.switchTo(BOB)
  assert.equal(read(savedAt(ANN)).claudeAiOauth.refreshToken, 'SECRET-r-ann-new')
  assert.equal(read(join(store, 'replaced', `${ANN}.json`)).claudeAiOauth.refreshToken, 'SECRET-r-ann-old')
  // The profile is Bob's, so nothing says which of Ann's this is.
  write(credentials, { claudeAiOauth: login('ann-lost', { accountUuid: ANN }) })
  await offline.switchTo(BOB)
  assert.equal(read(savedAt(ANN)).claudeAiOauth.refreshToken, 'SECRET-r-ann-new')
  const kept = readdirSync(join(store, 'cli')).filter(f => f.startsWith('unidentified-'))
  assert.deepEqual(kept.map(f => read(join(store, 'cli', f)).claudeAiOauth.refreshToken), ['SECRET-r-ann-lost'])
})

test('when a file cannot be read, nothing changes', async () => {
  writeFileSync(credentials, '{"mcpOAuth": {"half')
  await assert.rejects(accounts.switchTo(BOB), /nothing was changed/)
  assert.equal(readFileSync(credentials, 'utf8'), '{"mcpOAuth": {"half')
  // The second file fails after the first was written: the first goes back.
  const before = { mcpOAuth: mcp, claudeAiOauth: login('ann-new', { accountUuid: ANN }) }
  write(credentials, before)
  writeFileSync(global, 'not json')
  await assert.rejects(accounts.switchTo(BOB), /nothing was changed/)
  assert.deepEqual(read(credentials), before)
  assert.equal(readFileSync(global, 'utf8'), 'not json')
  assert.deepEqual(stray(), [])
})

test('only a saved CLI login can be chosen', async () => {
  const app = '44444444-4444-4444-8444-444444444444'
  mkdirSync(join(store, 'desktop', app), { recursive: true })
  write(join(store, 'desktop', app, 'auth.json'), {})
  write(savedAt(BOB), { claudeAiOauth: login('bob', { refreshTokenExpiresAt: 1 }) })
  assert.deepEqual((await accounts.list()).map(a => a.state), ['current', 'expired', 'app-only'])
  for (const id of [app, '../../x', '', 'unknown']) await assert.rejects(accounts.switchTo(id), /No (such account|CLI login)/)
})

test('no switch while a message from the phone runs, and no message during a switch', async () => {
  const api = await startMockApi(() => [{ type: 'text', text: 'word '.repeat(60), slowly: true }])
  const cwd = join(root, 'project')
  mkdirSync(cwd, { recursive: true })
  const id = randomUUID()
  const dir = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const first = { ...prompt('Hi'), cwd, sessionId: id }
  writeFileSync(join(dir, `${id}.jsonl`), toText([first, { ...says('Hello'), parentUuid: first.uuid, cwd, sessionId: id }]))
  const index = new ChatIndex()
  const runs = new Runs(index, () => isolatedEnv(config, api.url), () => true)
  await index.refresh()
  const before = read(credentials).claudeAiOauth
  await runs.send(id, { id: randomUUID(), text: 'talk' })
  await assert.rejects(runs.whileIdle(() => accounts.switchTo(BOB)), /still running/)
  assert.deepEqual(read(credentials).claudeAiOauth, before)
  while (runs.isBusy) await new Promise(r => setTimeout(r, 20))

  let finish!: () => void
  const switching = runs.whileIdle(() => new Promise<void>(done => (finish = done)))
  await assert.rejects(runs.send(id, { id: randomUUID(), text: 'talk' }), /being switched/)
  await assert.rejects(runs.whileIdle(async () => undefined), /already/)
  while (!finish) await new Promise(r => setTimeout(r, 10))
  finish()
  await switching
  await runs.whileIdle(() => accounts.switchTo(BOB))
  assert.equal(read(credentials).claudeAiOauth.refreshToken, 'SECRET-r-bob')
  assert.ok(existsSync(savedAt(ANN)))
  api.close()
})

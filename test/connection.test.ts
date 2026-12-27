import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'

// A browser, as far as the live connection uses it. Nothing answers by itself.
class Source {
  static all: Source[] = []
  heard = new Map<string, (e: unknown) => void>()
  isClosed = false
  onerror?: () => void
  constructor(readonly url: string) { Source.all.push(this) }
  addEventListener(name: string, act: (e: unknown) => void) { this.heard.set(name, act) }
  close() { this.isClosed = true }
  says(name: string, data: object = {}) { this.heard.get(name)?.({ data: JSON.stringify(data) }) }
}
const page = new Map<string, () => void>()
const document = { visibilityState: 'visible', addEventListener: (name: string, act: () => void) => page.set(name, act), getAnimations: () => [] }
type Ask = { path: string; answer: (status: number, body?: object) => void; fail: () => void }
let asks: Ask[] = []
const fetch = (path: string, { signal }: { signal: AbortSignal }) => new Promise<Response>((yes, no) => {
  signal.addEventListener('abort', () => no(signal.reason))
  asks.push({ path, answer: (status, body = {}) => yes(Response.json(body, { status })), fail: () => no(new TypeError('Failed to fetch')) })
})
Object.assign(globalThis, { window: globalThis, document, EventSource: Source, fetch, addEventListener: (name: string, act: () => void) => page.set(name, act) })
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })

const { Connection, loadPage } = await import('../src/web/api')
const rest = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise(done => setImmediate(done)) }
const wait = async (ms: number) => {
  for (let left = ms; left > 0; left -= 250) {
    mock.timers.tick(250)
    await rest()
  }
}
const show = (state: 'visible' | 'hidden') => { document.visibilityState = state; page.get('visibilitychange')!() }
const last = () => Source.all.at(-1)!

function start() {
  const told: string[] = []
  const nothing = () => undefined
  const connection = new Connection({ chats: nothing, append: nothing, reset: nothing, run: nothing, delta: nothing, online: is => told.push(is ? 'on' : 'off'), unpaired: () => told.push('unpaired') })
  return { connection, told }
}
beforeEach(() => { Source.all = []; asks = []; document.visibilityState = 'visible' })

test('a connection that gets stuck on waking up is tried again within seconds', async () => {
  const { connection, told } = start()
  connection.follow('a', 100)
  last().says('open')
  last().says('chats')
  show('hidden')
  await wait(60_000)
  show('visible')
  const stuck = last()
  await wait(5000)
  assert.ok(stuck.isClosed)
  assert.ok(!last().isClosed)
  assert.equal(last().url, '/api/events?chat=a&from=100')
  assert.equal(told.at(-1), 'off')
  last().says('open')
  last().says('chats')
  assert.equal(told.at(-1), 'on')
  // One that has opened is left alone, however long the PC takes to say more.
  const good = last()
  await wait(20_000)
  assert.equal(last(), good)
  connection.close()
})

test('coming back does not wait for what was tried before', async () => {
  const { connection, told } = start()
  connection.follow('a', 100)
  // Away from home: every try fails, further and further apart.
  for (let i = 0; i < 6; i++) {
    last().onerror!()
    await wait(8000)
    asks.at(-1)!.fail()
    await rest()
  }
  last().onerror!()
  await wait(8000)
  const old = asks.at(-1)!
  show('hidden')
  show('visible')
  const now = last()
  now.says('open')
  now.says('chats')
  // The question from before must not disturb the new connection.
  old.fail()
  await rest()
  assert.equal(last(), now)
  assert.ok(!now.isClosed)
  now.onerror!()
  await wait(500)
  asks.at(-1)!.answer(200)
  await rest()
  assert.notEqual(last(), now)
  // A phone that was removed hears so.
  last().onerror!()
  await wait(1000)
  asks.at(-1)!.answer(401)
  await rest()
  assert.equal(told.at(-1), 'unpaired')
  connection.close()
})

test('the messages of a chat are asked for again when nothing answers', async () => {
  const page = loadPage('a')
  await wait(5000)
  assert.equal(asks.length, 2)
  asks[1]!.answer(200, { items: [], end: 7 })
  assert.equal((await page).end, 7)

  // An answer is an answer, and a line that is down says so at once.
  asks = []
  const gone = assert.rejects(loadPage('b'), { status: 404 })
  asks[0]!.answer(404)
  await gone
  const down = assert.rejects(loadPage('c'), TypeError)
  asks[1]!.fail()
  await down
  assert.equal(asks.length, 2)
})

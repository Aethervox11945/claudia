import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

import type { Chat } from '../src/shared/types'

// What a browser keeps, as far as the page and sw.js use it.
const stores = new Map<string, Map<string, unknown>>()
const urlOf = (r: string | { url: string }) => new URL(typeof r === 'string' ? r : r.url, 'https://pc.example').href
const caches = {
  keys: async () => [...stores.keys()],
  delete: async (name: string) => stores.delete(name),
  open: async (name: string) => {
    const kept = stores.get(name) ?? new Map<string, unknown>()
    stores.set(name, kept)
    return { keys: async () => [...kept.keys()].map(url => ({ url })), put: async (r: string, v: unknown) => void kept.set(urlOf(r), v), delete: async (r: { url: string }) => kept.delete(urlOf(r)) }
  },
}
const local = new Map<string, string>()
Object.assign(globalThis, { caches, localStorage: { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) } })

const heard = new Map<string, (e: unknown) => void>()
const told: unknown[] = []
runInNewContext(readFileSync('src/web/static/sw.js', 'utf8'), {
  caches, URL, Response, Promise, navigator: {}, location: { origin: 'https://pc.example' },
  addEventListener: (name: string, act: (e: unknown) => void) => heard.set(name, act),
  registration: { showNotification: async () => undefined, getNotifications: async () => [] },
  clients: { claim: async () => undefined, matchAll: async () => [{ postMessage: (m: unknown) => told.push(m) }] },
})
const happens = async (name: string, more = {}) => {
  let done: Promise<unknown> = Promise.resolve()
  heard.get(name)!({ ...more, waitUntil: (p: Promise<unknown>) => (done = p) })
  await done
}
const push = (news: object) => happens('push', { data: { json: () => news } })

test('a notification marks its chat until it is opened', async () => {
  const { collectUnread, unread } = await import('../src/web/unread')
  await push({ chat: 'a', title: 'A' })
  await push({ chat: 'b', title: 'B' })
  await push({ title: 'Claudia', body: 'Only a test' })
  assert.equal(told.length, 2)
  // A new version of the app throws its old files away, but not these.
  stores.set('app-old', new Map())
  await happens('activate')
  assert.ok(!stores.has('app-old'))
  await collectUnread()
  assert.deepEqual(unread.get(), ['a', 'b'])
  assert.deepEqual(JSON.parse(local.get('unread')!), ['a', 'b'])
  await collectUnread('a')
  assert.deepEqual(unread.get(), ['b'])
  // One that comes in for the chat on screen is read already.
  await push({ chat: 'b' })
  await Promise.all([collectUnread('b'), collectUnread()])
  assert.deepEqual(unread.get(), [])
  await push({ chat: 'a' })
  await collectUnread()
  assert.deepEqual(unread.get(), ['a'])
})

test('a chat that finishes is news, one that only changes is not', async () => {
  const { finishedIn } = await import('../src/web/unread')
  const chat = (id: string, state: Chat['state']) => ({ id, state }) as Chat
  const before = new Map([chat('done', 'working'), chat('idle', 'closed'), chat('asks', 'working'), chat('goes', 'working')].map(c => [c.id, c]))
  assert.deepEqual(finishedIn(before, [chat('done', 'closed'), chat('idle', 'open'), chat('asks', 'waiting'), chat('goes', 'working'), chat('new', 'closed')]), ['done'])
})

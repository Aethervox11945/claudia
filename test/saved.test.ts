import assert from 'node:assert/strict'
import { test } from 'node:test'

test('pins and orders are there again after the app was closed', async () => {
  const kept = new Map<string, string>()
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } })
  const { orders, pins, setOrder, togglePin } = await import('../src/web/pins')
  const { saved } = await import('../src/web/saved')
  setOrder('C:\\shop', ['b', 'a'])
  togglePin('x')
  togglePin('y')
  togglePin('x')
  assert.deepEqual(orders.get().get('C:\\shop')!.ids, ['b', 'a'])
  assert.deepEqual(JSON.parse(kept.get('order')!)['C:\\shop'].ids, ['b', 'a'])
  assert.deepEqual(JSON.parse(kept.get('pins')!), ['y'])
  assert.deepEqual(pins.get(), ['y'])
  kept.set('broken', '{')
  assert.equal(saved('broken', raw => raw ?? 'none').get(), 'none')
})

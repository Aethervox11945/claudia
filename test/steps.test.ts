import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { readSteps } from '../src/server/transcript'
import { doingNow } from '../src/web/progress'
import type { Item } from '../src/shared/types'
import { calls, prompt, returns, says, toText } from './lines'

const dir = mkdtempSync(join(tmpdir(), 'phone-steps-'))
after(() => rmSync(dir, { recursive: true, force: true }))
const file = join(dir, 'chat.jsonl')
async function steps(rows: object[], to = Infinity) {
  writeFileSync(file, toText(rows))
  return (await readSteps(file, to)).all.map(s => `${s.text}: ${s.state}`)
}
const plan = (input: object) => calls('x', 'mcp__some_app__update_plan', input)
const three = { items: [{ content: 'A', status: 'in_progress' }, { content: 'B', status: 'pending' }, { content: 'C', status: 'pending' }] }

test('a plan that only tells what is next is played back', async () => {
  assert.deepEqual(await steps([prompt('Go'), plan(three), plan({ advance: true })]), ['A: completed', 'B: in_progress', 'C: pending'])
  assert.deepEqual(await steps([plan(three), plan({ done: [1, 2], start: 3 })]), ['A: completed', 'B: completed', 'C: in_progress'])
  assert.deepEqual(await steps([plan(three), plan({ advance: true }), plan({ advance: true }), plan({ advance: true }), plan({ advance: true })]), ['A: completed', 'B: completed', 'C: completed'])
  assert.deepEqual(await steps([plan(three), plan({ items: [{ content: 'New', status: 'pending' }] })]), ['New: pending'])
  assert.deepEqual(await steps([plan(three), plan({ done: 'x', start: 99 }), plan({ items: 'x' }), plan({ items: [null] })]), ['Step: pending'])
  const first = toText([plan(three)]).length
  assert.equal((await steps([plan(three), plan({ items: [] })], first)).length, 3)
})

test('tasks with numbers, and the older list', async () => {
  const made = (id: string, subject: string) => [calls(`c${id}`, 'TaskCreate', { subject }), returns(`c${id}`, 'ok', { task: { id, subject } })]
  assert.deepEqual(await steps([...made('1', 'A'), ...made('2', 'B'), ...made('3', 'C'), calls('u', 'TaskUpdate', { taskId: '1', status: 'completed' }), calls('v', 'TaskUpdate', { taskId: '2', status: 'in_progress', subject: 'B2' }), calls('w', 'TaskUpdate', { taskId: '3', status: 'deleted' })]), ['A: completed', 'B2: in_progress'])
  assert.deepEqual(await steps([calls('t', 'TodoWrite', { todos: [{ content: 'A', status: 'completed', activeForm: 'Doing A' }] })]), ['A: completed'])
  // Only named in a text, it is none.
  assert.deepEqual(await steps([says('"TodoWrite" and "TaskCreate"')]), [])
})

test('what Claude does right now', () => {
  let n = 0
  const user: Item = { k: 'user', at: n++, n: 0, text: 'Go', images: [] }
  const tool = (id: string, name: string, label: string): Item => ({ k: 'tool', at: n++, n: 0, id, name, label, detail: '', cut: false })
  const result = (id: string): Item => ({ k: 'result', at: n++, n: 0, id, text: '', cut: false, error: false, images: [] })
  assert.equal(doingNow([user]), undefined)
  assert.equal(doingNow([user, tool('1', 'Read', 'Read a.ts')]), 'Reading a.ts')
  assert.equal(doingNow([user, tool('1', 'Read', 'Read a.ts'), tool('2', 'Bash', 'Read the log'), result('1')]), 'Read the log')
  assert.equal(doingNow([user, tool('1', 'Edit', 'Edited a.ts'), tool('2', 'Bash', 'Test')]), 'Editing a.ts, and 1 more')
  assert.equal(doingNow([user, tool('1', 'Bash', 'Ran a command')]), 'Running a command')
  // Never answered, and long over.
  assert.equal(doingNow([user, tool('1', 'Bash', 'Test'), user]), undefined)
})

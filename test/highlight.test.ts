import assert from 'node:assert/strict'
import { test } from 'node:test'

import { highlight } from '../src/web/highlight'

const kinds = (code: string, language?: string) => highlight(code, language).filter(p => p.kind).map(p => [p.kind, p.text])

test('colouring never changes the code', () => {
  const samples = ['const a = "x\\"y" // it\'s\n/* open', "it's 'fine", '# note\necho "$HOME" # end', '`a ${b} c', '<!-- x --><a href="b">', '', '"""doc\nmore"""', '0x1F 12.5 a1 $x']
  for (const code of samples) for (const language of ['ts', 'python', 'sql', 'html', 'text', '', 'made-up']) assert.equal(highlight(code, language).map(p => p.text).join(''), code)
})

test('comments, strings, numbers and keywords', () => {
  assert.deepEqual(kinds('const n = 5 // return', 'ts'), [['word', 'const'], ['number', '5'], ['note', '// return']])
  assert.deepEqual(kinds('def a(): # "no"\n  return "https://x"', 'python'), [['word', 'def'], ['note', '# "no"'], ['word', 'return'], ['text', '"https://x"']])
  assert.deepEqual(kinds('SELECT 1 FROM t', 'sql'), [['word', 'SELECT'], ['number', '1'], ['word', 'FROM']])
  assert.deepEqual(kinds('return 5'), [])
})

test('long and awkward code is quick', () => {
  const start = performance.now()
  highlight('"\\'.repeat(9000), 'ts')
  highlight('/*'.repeat(9000), 'ts')
  highlight('`'.repeat(19_999), 'ts')
  assert.ok(performance.now() - start < 1500)
})

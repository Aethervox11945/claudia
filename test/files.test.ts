import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { isSecret, listFiles, namedIn, openFile } from '../src/server/files'
import { pathsIn } from '../src/shared/paths'
import { answerWith, choicesIn } from '../src/web/pick'
import { calls, prompt, says } from './lines'

const home = mkdtempSync(join(tmpdir(), 'phone-files-'))
process.env.CLAUDE_CONFIG_DIR = join(home, 'config')
const work = join(home, 'work')
mkdirSync(join(work, 'out'), { recursive: true })
mkdirSync(join(home, 'config', 'plans'), { recursive: true })
writeFileSync(join(work, 'out', 'a b.csv'), 'x,y')
writeFileSync(join(work, 'photo.png'), Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1'))
writeFileSync(join(work, 'fake.png'), '<script>1</script>')
writeFileSync(join(work, 'page.html'), '<script>1</script>')
writeFileSync(join(work, 'tool.zip'), Buffer.from([80, 75, 0, 0]))
writeFileSync(join(work, '.env'), 'KEY=1')
writeFileSync(join(home, 'config', '.credentials.json'), '{}')
writeFileSync(join(home, 'config', 'plans', 'plan.md'), '# Plan')
after(() => rmSync(home, { recursive: true, force: true }))

test('paths are found in what Claude writes', () => {
  const text = 'See `out/chart.png`, [the page](<out/my page.html>), [code](src/a.ts:12), C:\\work\\b.py and **notes.md**. Run `npm test`, open https://x.com/pic.png or [this](https://x.com/a.pdf).'
  assert.deepEqual(pathsIn(text).sort(), ['C:\\work\\b.py', 'notes.md', 'out/chart.png', 'out/my page.html', 'src/a.ts'])
  assert.deepEqual(pathsIn('\`\\\\\\\\evil\\\\share\\\\a.png\` and [x](//evil/share/a.png) and [y](file://evil/a.png)'), [])
  assert.deepEqual(pathsIn('Version 2.1 is done. Nothing to see, e.g. here.'), [])
})

test('files are listed by what they are, not by their name', async () => {
  const line = says('`photo.png`, `fake.png`, `page.html`, `tool.zip`, `out/a b.csv`, `gone.png`')
  assert.deepEqual((await listFiles(line, work)).map(f => [f.i, f.name, f.kind]), [[0, 'photo.png', 'image'], [1, 'fake.png', 'text'], [2, 'page.html', 'text'], [3, 'tool.zip', 'other'], [4, 'a b.csv', 'text']])
  assert.equal(await openFile(line, work, 5), undefined)
  assert.equal(await openFile(line, work, 99), undefined)
  const found = await openFile(line, work, 1)
  assert.equal(found!.type, 'text/plain; charset=utf-8')
  await found!.file.close()
})

test('only what Claude names counts', () => {
  assert.deepEqual(namedIn(prompt('`photo.png`')), [])
  assert.deepEqual(namedIn(calls('1', 'Write', { file_path: 'C:\\x\\a.ts', content: '`b.png`' })), ['C:\\x\\a.ts'])
  assert.deepEqual(namedIn(calls('1', 'SendUserFile', { files: ['a.pdf', 'b.png', 3] })), ['a.pdf', 'b.png'])
})

test('logins, keys and other computers are never opened', async () => {
  const config = join(home, 'config')
  for (const path of [join(work, '.env'), join(work, '.env.local'), join(config, '.credentials.json'), join(config, 'claudia', 'devices.json'), join(config, 'projects', 'x', 'y.jsonl'), join(work, 'server.pem'), join(work, '.ssh', 'config.txt'), join(work, '.npmrc')]) assert.ok(isSecret(path), path)
  assert.ok(!isSecret(join(work, 'photo.png')))
  const line = calls('1', 'Read', { files: ['.env', join(config, '.credentials.json'), '../config/.credentials.json', '\\\\localhost\\c$\\a.txt', '//localhost/c$/a.txt', join(config, 'plans', 'plan.md')] })
  assert.deepEqual((await listFiles(line, work)).map(f => f.name), ['plan.md'])
  assert.deepEqual(await listFiles(says('`photo.png`'), '\\\\localhost\\c$'), [])
  // A link that leads to a login.
  let isLinked = true
  try {
    symlinkSync(config, join(work, 'innocent'), 'junction')
  } catch {
    isLinked = false
  }
  if (isLinked) assert.deepEqual(await listFiles(says('`innocent/.credentials.json` and `innocent/plans/plan.md`'), work).then(all => all.map(f => f.name)), ['plan.md'])
})

test('written choices can be tapped', () => {
  const one = choicesIn('Three ways:\n\n**A) One column:** calm\n**B) Cards:** more\n**C) List**\n\nWhich one do you want?')
  assert.deepEqual(one[0]!.options.map(o => [o.key, o.label]), [['A', 'One column'], ['B', 'Cards'], ['C', 'List']])
  assert.equal(answerWith(one, [[1]]), 'B) Cards')
  assert.deepEqual(choicesIn('Which database should I use?\n\n1. **Postgres** - safe\n2. SQLite - simple')[0]!.options.map(o => o.label), ['Postgres', 'SQLite'])
  assert.equal(choicesIn('- **Option A**: keep\n- **Option B**: drop\n\nA or B?')[0]!.options.length, 2)
  assert.equal(choicesIn('Which should I fix? Pick all that apply:\n1. Login\n2. Search\n3. Cart')[0]!.isMulti, true)
  const two = choicesIn('Two things:\n\n1. Which version?\n   A. 2.4\n   B. 3.0\n2. Where to?\n   A. Test site\n   B. Everyone')
  assert.deepEqual(two.map(a => [a.question, a.options.length]), [['Which version?', 2], ['Where to?', 2]])
  assert.equal(answerWith(two, [[0], [1]]), 'Which version?\nA) 2.4\n\nWhere to?\nB) Everyone')
})

test('a plain request to choose is enough', () => {
  const list = '\n\n1. Postgres\n2. SQLite\n\n'
  for (const ask of ['Which one?', 'Which would you like?', 'Which should I build first?', 'Tell me which one you want.', 'Reply with 1 or 2.', '1 or 2?', "I'd go with 1. Which do you prefer?", 'Let me know which option fits.', 'Just say the number.', 'Pick one and I start.'])
    assert.equal(choicesIn(`Two ways:${list}${ask}`).length, 1, ask)
  for (const ask of ['Pick one:', 'What should I do next?', 'Where should it be kept?', 'Do you want Postgres or SQLite?'])
    assert.equal(choicesIn(ask + list).length, 1, ask)
})

test('ordinary lists are not choices', () => {
  for (const text of [
    'What changed:\n\n1. The index is built at startup\n2. Searches read it\n\nShould I restart now?',
    'Try this:\n1. Open Settings\n2. Tap About',
    'Why was it slow?\n\n1. The index was rebuilt\n2. The cache was cold',
    'Before I start:\n1. Which version is it?\n2. Who is it for?',
    '```\nA) one\nB) two\n```\nWhich one is it?',
    'Done. Anything else?',
    // Steps, with an offer to hear about problems.
    '1. Open Claudia and give it about 10 seconds.\n2. Close it fully and open it again.\n3. Tap the three dots, then try **Files**.\n\nIf any movement still feels off, tell me which screen and what you tapped.',
    'Fixed:\n1. Login\n2. Search\n\nIf one of them still fails, tell me which one.',
    'Fixed:\n1. Login\n2. Search\n\nTell me which phone you use.',
    'Which files did I change?\n\n1. a.ts\n2. b.ts',
    'Which options are there?\n\n1. Postgres\n2. SQLite\n\nI chose Postgres because it is safe.',
    'Two options were possible:\n\nA) Cache it\nB) Rebuild it\n\nI went with A. Do you want me to commit it?',
    "What's the difference?\n\nA) keeps the file\nB) deletes it\n\nBoth are safe.",
    'How it works:\n\n1. You pick a folder\n2. You choose an option\n3. It starts\n\nShould I push it?',
    'Fixed:\n1. Login\n2. Search\n\nLet me know if one of them still fails.',
    'Fixed:\n1. Login\n2. Search\n\nWhat would you like me to do next?',
    'Fixed:\n1. Login\n2. Search\n\nDo you want me to commit or keep testing?',
    'What do you need to do?\n1. Restart\n2. Open it again',
    'Next steps:\n1. Tests\n2. Docs\n\nWant me to start?',
    'It has two modes:\n1. Fast\n2. Safe\n\nYou can select either one in Settings.',
  ]) assert.deepEqual(choicesIn(text), [], text)
})

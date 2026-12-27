import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Auth } from '../src/server/auth'
import { ChatIndex } from '../src/server/chats'
import { Accounts } from '../src/server/accounts'
import { createHelper } from '../src/server/http'
import { Live } from '../src/server/live'
import { Notifier } from '../src/server/notify'
import { Push } from '../src/server/push'
import { Runs } from '../src/server/runs'
import { Started } from '../src/server/started'
import { calls, prompt, returns, says, toText, picture, withImages } from './lines'
// @ts-expect-error A plain script.
import { png } from '../icons.mjs'
import { isolatedEnv, startMockApi } from './mock-api'
import type { Block } from './mock-api'

// Made-up chats in a temporary folder, to try the app without real ones. Real
// Claude Code answers, but from a script. Say "question", "plan", "edit", "start"
// or "talk"; anything else asks to run a command.
//   npm run demo
const config = mkdtempSync(join(tmpdir(), 'phone-demo-'))
// Apart, as real projects are: what is in Claude's own folder is never opened.
const code = mkdtempSync(join(tmpdir(), 'phone-demo-code-'))
process.on('exit', () => {
  // Git writes files that can't be deleted as they are.
  for (const path of readdirSync(code, { recursive: true }) as string[]) try { chmodSync(join(code, path), 0o666) } catch { /* Gone already. */ }
  for (const dir of [config, code]) rmSync(dir, { recursive: true, force: true })
})
mkdirSync(join(config, 'sessions'))

// A program that is there to be closed. It also ends with the demo.
const standIn = () => spawn(process.execPath, ['-e', "process.stdin.resume().on('end', () => process.exit())"], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }).pid
let n = 0

function chat(title: string, folder: string, minutesAgo: number, rows: object[], status?: string) {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`
  const cwd = join(code, folder)
  mkdirSync(cwd, { recursive: true })
  const dir = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `${id}.jsonl`)
  writeFileSync(file, toText([...rows.map(r => ({ ...r, cwd, sessionId: id })), { type: 'custom-title', customTitle: title, sessionId: id }]))
  const at = new Date(Date.now() - minutesAgo * 60_000)
  utimesSync(file, at, at)
  const pid = status && standIn()
  if (pid) writeFileSync(join(config, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd, startedAt: Date.now() + 1000, status }))

  return file
}

// Made-up screenshots: a page with a list, and a bar chart.
const flat = (r: number, g: number, b: number) => [r, g, b, 255]
const page: Buffer = png(780, 1400, (x: number, y: number) => y < 120 ? flat(30, 70, 120) : x > 60 && x < 220 && y % 220 > 40 && y % 220 < 180 ? flat(210, 150, 90) : x > 260 && x < 680 && [60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 110, 111, 112, 113, 114].includes(y % 220) ? flat(90, 95, 100) : flat(250, 250, 248))
const chart: Buffer = png(1200, 700, (x: number, y: number) => x > 80 && x % 180 > 70 && y < 640 && y > 640 - [520, 430, 460, 300, 180, 90, 60][Math.floor(x / 180)]! ? flat(60, 130, 170) : y > 640 && y < 645 ? flat(80, 80, 80) : flat(255, 255, 255))

const patch = (lines: string[]) => ({ structuredPatch: [{ oldStart: 12, newStart: 12, lines }] })
const answer = `The index is rebuilt on the **first request after a restart**, so that request waits for it.

I moved the work to startup and kept the old index until the new one is ready.

| Request | Before | After |
|---|---:|---:|
| First search | 4,210 ms | 38 ms |
| Later searches | 35 ms | 34 ms |

What changed:

1. \`buildIndex()\` runs once at startup
2. Searches read the last finished index
   - the old one stays until the new one is ready

\`\`\`ts
export async function start() {
  index = await buildIndex(await loadProducts())
  server.listen(port)
}
\`\`\`

The [Node documentation](https://nodejs.org/api/) covers startup order. <script>alert(1)</script> stays text.`

const read = (i: number, file: string) => [calls(`r${i}`, 'Read', { file_path: `C:\\code\\storefront\\src\\${file}` }), returns(`r${i}`, `1  import { db } from './db'\n2  // ${file}`)]

chat('Fix invoice rounding', 'billing-api', 0, [
  prompt('Invoices are off by a cent sometimes. Can you find out why?'),
  says('The totals round each line before adding them. I want to run the invoice tests before I change it.'),
  calls('w1', 'Bash', { command: 'npm test -- invoices --reporter=verbose && node scripts/compare-totals.js --from 2026-01-01 --to 2026-12-31', description: 'Run the invoice tests and compare totals' }),
], 'waiting')
const nested = ['Check the old bucket for leftovers', 'Write the upload tests', 'Update the docs', 'Measure upload speed'].map((title, i) => chat(title, 'storefront', 5 + i, [prompt(title), says('Done with that.')], i === 1 ? 'busy' : undefined))
const live = chat('Migrate image uploads', 'storefront', 0, [prompt('Move the uploads to the new bucket'), says('Starting with the upload handler.')], 'busy')
const storage = { questions: [{ question: 'Where should the thumbnails be kept?', header: 'Storage', multiSelect: false, options: [{ label: 'In the same bucket', description: 'Nothing new to set up' }, { label: 'In their own bucket', description: 'Can be emptied without risk' }] }] }
const sizes = { questions: [{ question: 'Which sizes do you need?', header: 'Sizes', multiSelect: true, options: [{ label: 'Small', description: '' }, { label: 'Medium', description: '' }, { label: 'Large', description: '' }] }] }
const askedRows = [
  prompt('Make thumbnails for the uploads'),
  calls('q1', 'AskUserQuestion', sizes), returns('q1', 'Your questions have been answered.', { ...sizes, answers: { 'Which sizes do you need?': 'Small, Large, and one for email' } }),
  says('Three sizes then. One more thing before I start.'),
  calls('q2', 'AskUserQuestion', storage),
]
chat('Thumbnails for uploads', 'storefront', 3, askedRows)
chat('Thumbnails, asked on the PC', 'storefront', 2, askedRows, 'waiting')
for (const [i, [title, name]] of [['Try the new checkout', 'brave-otter-1a2b'], ['Fix flaky cart test', 'calm-heron-3c4d'], ['Sketch a dark theme', 'quick-lynx-5e6f']].entries()) chat(title!, `storefront/.claude/worktrees/${name}`, 40 + i * 300, [prompt('Hi'), says('Hello.')])
const docs = join(code, 'docs-site')
mkdirSync(join(docs, 'out'), { recursive: true })
writeFileSync(join(docs, 'out', 'visits.png'), chart)
writeFileSync(join(docs, 'out', 'home page.png'), page)
writeFileSync(join(docs, 'out', 'report.pdf'), Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(240_000)]))
writeFileSync(join(docs, 'out', 'summary.md'), '# Visits in December\n\nMost people came through **search**.\n\n- 5,200 on the home page\n- 4,300 on the guides\n')
writeFileSync(join(docs, 'out', 'visits.csv'), 'page,visits\nhome,5200\nguides,4300\n')
writeFileSync(join(docs, 'build.ts'), "export const pages = ['home', 'guides']\n")
writeFileSync(join(docs, '.env'), 'SECRET=1\n')
chat('Chart of the visits', 'docs-site', 140, [prompt('Make a chart of the visits, and a report'), says(`The chart is in \`out/visits.png\` and the new page in [home page.png](<out/home page.png>). I wrote it up in out/summary.md, with the numbers in **out/visits.csv** and everything as ${join(docs, 'out', 'report.pdf')}.\n\nThe script is [build.ts](build.ts:1); it reads \`.env\`.`)])
chat('Pick a layout', 'docs-site', 150, [prompt('How could the start page look?'), says('Three layouts would work:\n\n**A) One column:** calm, and quick to read\n**B) Cards:** more on one screen\n**C) A list with pictures:** best for the guides\n\nWhich one do you want?')])
chat('Before the release', 'docs-site', 160, [prompt('What do you need to know?'), says('Two things before I start:\n\n1. Which version is it?\n   A. 2.4\n   B. 3.0\n2. Where should it go first?\n   A. The test site\n   B. Straight to everyone')])
chat('Preview the site', 'docs-site', 120, [
  prompt('Start the preview and check the links'),
  calls('b1', 'Bash', { command: 'node serve.mjs', description: 'Serve the site for a look', run_in_background: true }), returns('b1', 'Command running in background with ID: serve01.', { backgroundTaskId: 'serve01' }),
  calls('b2', 'Bash', { command: 'node links.mjs', description: 'Check every link', run_in_background: true }), returns('b2', 'Command running in background with ID: links01.', { backgroundTaskId: 'links01' }),
  { type: 'queue-operation', operation: 'enqueue', content: '<task-notification>\n<task-id>links01</task-id>\n<status>failed</status>\n</task-notification>' },
  says('The preview is running. Two links are broken.'),
  calls('p1', 'mcp__app__update_plan', { items: [{ content: 'Start the preview', status: 'completed' }, { content: 'Check every link', status: 'in_progress' }, { content: 'Fix the two broken links', status: 'pending' }, { content: 'Look at all pages once more, also on a narrow screen', status: 'pending' }] }), returns('p1', 'Shown'),
  calls('p2', 'mcp__app__update_plan', { advance: true }), returns('p2', 'Updated'),
  calls('p3', 'Read', { file_path: join(docs, 'pages', 'home.md') }),
], 'busy')
{
  const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=Demo', '-c', 'user.email=demo@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: docs, windowsHide: true })
  mkdirSync(join(docs, 'pages'), { recursive: true })
  writeFileSync(join(docs, '.gitignore'), '.env\n')
  writeFileSync(join(docs, 'pages', 'home.md'), '# Welcome\n\nRead the guides.\n\nAsk us anything.\n')
  writeFileSync(join(docs, 'pages', 'old.md'), 'An old page.\n')
  git('init', '-b', 'main'); git('add', '.gitignore', 'pages'); git('commit', '-m', 'First pages'); git('switch', '-c', 'new-home')
  writeFileSync(join(docs, 'pages', 'search.md'), '# Search\n'); git('add', 'pages'); git('commit', '-m', 'Search page')
  writeFileSync(join(docs, 'pages', 'home.md'), '# Welcome back\n\nRead the guides, or search them.\n\nAsk us anything.\n')
  rmSync(join(docs, 'pages', 'old.md'))
}
chat('Release notes draft', 'docs-site', 130, [prompt('Draft the release notes'), says('Here is a first draft.')], 'idle')
const long: object[] = []
for (let i = 1; i <= 400; i++) long.push(prompt(`Question ${i}`), says(`Answer ${i}. ${'This one explains a little more. '.repeat(i % 7)}`))
chat('Speed up search index', 'storefront', 60 * 26, [
  ...long,
  withImages('Two pages look wrong, before and after:', [picture(page), picture(chart), picture(page)]),
  calls('p1', 'mcp__browser__take_screenshot', {}), returns('p1', [{ type: 'text', text: 'Took a screenshot' }, picture(chart)]),
  withImages('Why is the first search so slow after a deploy?', [picture(chart)]),
  ...read(1, 'index.ts'), ...read(2, 'search.ts'), ...read(3, 'db.ts'),
  calls('b1', 'Bash', { command: 'npm run bench', description: 'Run the search benchmark' }), returns('b1', 'first search: 4210 ms\nlater: 35 ms'),
  calls('b2', 'Bash', { command: 'npm run lint', description: 'Check the code style' }), returns('b2', 'src/search.ts:14 unused variable', undefined, true),
  calls('e1', 'Edit', { file_path: 'C:\\code\\storefront\\src\\index.ts', old_string: 'let index = null', new_string: 'const index = build()' }),
  returns('e1', 'ok', patch([' import { build } from "./search"', ' ', '-let index = null', '+let index = await build(await loadProducts())', ' ', ' export function search(words: string[]) {', '-  index ??= build()', '   return index.find(words)', ' }', ' ', ' export function refresh() {', '+  return build().then(next => { index = next })', ' }'])),
  says(answer),
])
chat('Backup script for photos', 'home-tools', 60 * 24 * 4, [prompt('Write a backup script'), says('Done.')])
chat('A very long title that keeps going well past the width of any phone screen', 'a-project-with-quite-a-long-folder-name', 60 * 24 * 5, [prompt('Hi'), says('Hello.')])
for (let i = 0; i < 600; i++) chat(`Older chat number ${i + 1}`, ['storefront', 'billing-api', 'home-tools'][i % 3]!, 60 * 24 * (8 + i), [prompt('Hi'), says('Hello.')])

let step = 0
setInterval(() => {
  step++
  appendFileSync(live, toText([says(`Step ${step}: moved another batch of images and checked that each one opens.`), calls(`s${step}`, 'Bash', { command: `npm run migrate -- --batch ${step}`, description: `Move batch ${step}` }), returns(`s${step}`, '200 images moved')]))
}, 3000).unref()

const use = (name: string, input: unknown): Block => ({ type: 'tool_use', id: `toolu_${Math.random().toString(36).slice(2)}`, name, input })
function writePlan(body: any): Block[] {
  const file = /[^\s"'`]+[\\/]plans[\\/][^\s"'`]+\.md/.exec(JSON.stringify(body).replace(/\\\\/g, '\\'))?.[0]
  return file ? [use('Write', { file_path: file, content: '## Keep the index warm\n\n1. Build it at startup\n2. Swap in a new one every hour\n3. Add a test for the first request\n\nNothing changes for people who search.' })] : [use('EnterPlanMode', {})]
}

const api = await startMockApi(body => {
  const last = body.messages.filter((m: any) => m.role === 'user').at(-1)
  const all: any[] = Array.isArray(last.content) ? last.content : [{ type: 'text', text: last.content }]
  // What was interrupted comes along with the message after it.
  const blocks = all.slice(all.findLastIndex(b => b.text?.startsWith('[Request interrupted')) + 1)
  const text = JSON.stringify(blocks)
  if (blocks.some(b => b.type === 'tool_result')) {
    if (/plans.+\.md/.test(text) && !/approved/i.test(text) && !/plan mode/i.test(text)) return [use('ExitPlanMode', {})]
    if (/plan mode/i.test(text) && !/approved/i.test(text)) return writePlan(body)
    return [{ type: 'text', slowly: true, text: 'That worked. The **first search** now takes the same time as the others, and nothing else changed.' }]
  }
  if (/question/i.test(text)) return [use('AskUserQuestion', { questions: [
    { question: 'Where should the finished index be kept?', header: 'Storage', multiSelect: false, options: [{ label: 'In memory (Recommended)', description: 'Fastest, and rebuilt at every start' }, { label: 'On disk', description: 'Starts sooner, needs about 40 MB' }] },
    { question: 'Which searches should use it?', header: 'Scope', multiSelect: true, options: [{ label: 'Products', description: '' }, { label: 'Orders', description: '' }, { label: 'Customers', description: '' }] },
    { question: 'When should it be rebuilt?', header: 'Timing', multiSelect: false, options: [{ label: 'At every start', description: '' }, { label: 'Once a night', description: '' }] },
  ] })]
  if (/edit/i.test(text)) return [use('Write', { file_path: join(code, 'storefront', 'warm.ts'), content: "import { build } from './search'\n\n// Runs once, before the first request.\nexport const index = await build()\n" })]
  if (/start/i.test(text)) return [use('mcp__phone__start_session', { title: 'Write the search tests', prompt: 'Talk through the tests that the search index needs. Look at src/search.ts and list every case that has no test yet.' })]
  if (/plan/i.test(text)) return writePlan(body)
  if (/talk/i.test(text)) return [{ type: 'text', slowly: true, text: answer }]
  return [{ type: 'text', slowly: true, text: 'I will clear the old index and time the first search again.' }, use('Bash', { command: 'rm -rf ./cache/search-index && npm run bench -- --only first-search --repeat 20 --output ./reports/first-search.json', description: 'Clear the old index and time the first search' })]
})

process.env.CLAUDE_CONFIG_DIR = config

// Made-up logins, which open nothing.
const store = join(config, 'account-switcher')
const people = [
  { id: '11111111-1111-4111-8111-111111111111', email: 'sam@example.com', orgName: 'Personal', plan: 'max' },
  { id: '22222222-2222-4222-8222-222222222222', email: 'sam.rivera@studio.example', orgName: 'Rivera Studio', plan: 'team' },
  { id: '33333333-3333-4333-8333-333333333333', email: 'old@example.com', orgName: 'Old account', plan: 'pro', isExpired: true },
]
mkdirSync(join(store, 'cli'), { recursive: true })
writeFileSync(join(store, 'accounts.json'), JSON.stringify({ accounts: { ...Object.fromEntries(people.map(p => [p.id, { email: p.email, orgName: p.orgName }])), '44444444-4444-4444-8444-444444444444': { email: 'app@example.com' } } }))
writeFileSync(join(store, 'labels.json'), JSON.stringify({ [people[1]!.id]: 'Work' }))
for (const p of people) {
  const claudeAiOauth = { accessToken: `a-${p.id}`, refreshToken: `r-${p.id}`, expiresAt: Date.now() + 1e8, refreshTokenExpiresAt: Date.now() + (p.isExpired ? -1 : 1e9), subscriptionType: p.plan }
  const oauthAccount = { accountUuid: p.id, emailAddress: p.email, organizationName: p.orgName }
  writeFileSync(join(store, 'cli', `${p.id}.json`), JSON.stringify({ claudeAiOauth, oauthAccount, savedAt: Date.now() }))
  if (p === people[0]) {
    writeFileSync(join(config, '.credentials.json'), JSON.stringify({ claudeAiOauth }))
    writeFileSync(join(config, '.claude.json'), JSON.stringify({ oauthAccount }))
  }
}
const port = Number(process.env.PORT) || 4518
const auth = new Auth(join(config, 'claudia', 'devices.json'))
for (const name of ['iPhone', 'Android phone']) auth.pair(auth.newCode(), name)
const idOf = (file: string) => file.slice(-42, -6)
const started = new Started(join(config, 'claudia', 'started.json'))
for (const file of nested) started.add(idOf(file), idOf(live))
const index = new ChatIndex(started)
const runs = new Runs(index, () => isolatedEnv(config, api.url), () => true)
// Limits come from Anthropic, so these are made up too.
const hour = 3_600_000
runs.plan = async () => ({ name: 'max', hasLimits: true, limits: [{ name: '5 hours', used: 42, resetsAt: Date.now() + 2.3 * hour }, { name: 'Week, all models', used: 93, resetsAt: Date.now() + 60 * hour }, { name: 'Week, Fable', used: 18, resetsAt: Date.now() + 60 * hour }] })
runs.tokens = async () => ({
    days: Array.from({ length: 30 }, (_, i) => ({ date: new Date(Date.now() - (29 - i) * 24 * hour).toISOString().slice(0, 10), tokens: i % 7 > 4 ? 0 : 90_000 + ((i * 37) % 11) * 61_000 })),
    models: [{ id: 'claude-opus-5-6', tokens: 6_240_000 }, { id: 'claude-haiku-5-5', tokens: 812_000 }],
  })
const watchers = new Live(index, runs)
const push = new Push(join(config, 'claudia', 'push.json'))
const notifier = new Notifier(auth, push, index, watchers, runs)
createHelper({ auth, index, runs, accounts: new Accounts(async () => undefined), push, notifier, live: watchers, webDir: 'dist/web', port }).listen(port, '127.0.0.1', () => {
  console.log(`Demo with made-up chats: http://localhost:${port}/#pair=${auth.newCode()}`)
  console.log('Press Ctrl+C to stop.')
})
process.on('SIGINT', () => {
  runs.close()
  process.exit(0)
})

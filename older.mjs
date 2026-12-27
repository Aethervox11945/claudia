// Finds the Claudia that this folder's start.cmd runs, and ends it with its
// window. start.cmd runs this file, so that a new start takes over from an older one.
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const sleep = ms => new Promise(done => setTimeout(done, ms))

export function processes() {
  const script = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ id = $_.ProcessId; parent = $_.ParentProcessId; name = $_.Name; command = $_.CommandLine; at = if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() } else { 0 } } } | ConvertTo-Json -Compress'
  const list = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }))
  const byId = new Map(list.map(p => [p.id, p]))
  // Process ids are reused: a real parent is never younger than its child.
  const parentOf = p => {
    const parent = byId.get(p.parent)
    return parent && parent.at <= p.at ? parent : undefined
  }
  return { list, byId, parentOf, childrenOf: p => list.filter(c => c.id !== p.id && parentOf(c) === p) }
}

const runs = (p, file) => p?.name === 'cmd.exe' && p.command?.toLowerCase().includes(join(here, file).toLowerCase()) === true

// Only what this folder's start.cmd runs. `shells` are what its window runs, outermost first.
export function findHelper(all) {
  for (const helper of all.list) {
    if (helper.name !== 'node.exe' || !/dist[\\/]server\.mjs/.test(helper.command ?? '')) continue
    const start = all.parentOf(helper)
    if (!runs(start, 'start.cmd')) continue
    const shells = [start]
    // A window that restart.cmd opened has two more around it.
    const script = all.parentOf(start)
    const outer = script && all.parentOf(script)
    if (script?.name === 'node.exe' && /restart\.mjs/.test(script.command ?? '') && runs(outer, 'restart.cmd')) shells.unshift(outer, script)
    return { helper, shells }
  }
}

const isSame = (a, b) => a !== undefined && b !== undefined && a.id === b.id && a.at === b.at
const isAlive = id => {
  try {
    return process.kill(id, 0)
  } catch {
    return false
  }
}

// Claude Code marks what it runs. Git Bash hides who started it, so both count.
export function isInClaude(all) {
  if (process.env.CLAUDECODE) return true
  for (let p = all.byId.get(process.pid); p; p = all.parentOf(p)) if (p.name === 'claude.exe') return true
  return false
}

// Whether Claude is answering a phone right now.
export const isAnswering = (found, now) => {
  const helper = now.byId.get(found.helper.id)
  return isSame(helper, found.helper) && now.childrenOf(helper).some(c => c.name === 'claude.exe')
}

export async function end(found) {
  const { id } = found.helper
  let now = processes()
  if (isSame(now.byId.get(id), found.helper)) {
    const serve = now.childrenOf(now.byId.get(id)).filter(c => c.name === 'tailscale.exe')
    // Asked to, it ends by itself and its window closes. See main.ts.
    const note = join(here, 'node_modules', `.claudia-stop-${id}`)
    writeFileSync(note, '')
    for (let i = 0; i < 30 && isAlive(id); i++) await sleep(100)
    rmSync(note, { force: true })
    if (isAlive(id)) {
      // The window first, or it would stay open with an error.
      for (const p of [...found.shells, found.helper, ...serve]) {
        try {
          if (isSame(processes().byId.get(p.id), p)) process.kill(p.id)
        } catch {
          // It ended by itself.
        }
      }
    }
  }
  for (let i = 0; i < 50 && isAlive(id); i++) await sleep(100)
  if (isAlive(id)) throw new Error("The older Claudia couldn't be ended. Close its window and start this again.")
}

async function takeOver() {
  const all = processes()
  const found = findHelper(all)
  if (!found) return
  if (isAnswering(found, all)) {
    // It would wait for itself.
    if (isInClaude(all)) throw new Error('Claudia is running already, and this chat may run on it. Use restart.cmd instead.')
    console.log('\n  An older Claudia is still answering. This one takes over when it is finished.\n  Press Enter to end the older one now, which stops the answer.')
    let isNow = false
    process.stdin.once('data', () => (isNow = true))
    for (let quiet = 0; quiet < 2 && !isNow; ) {
      for (let i = 0; i < 15 && !isNow; i++) await sleep(100)
      quiet = isAnswering(found, processes()) ? 0 : quiet + 1
    }
  }
  await end(found)
  console.log('  The older Claudia was closed.')
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase()) {
  takeOver().then(() => process.exit(0), e => {
    console.error(`\n  ${e.message}`)
    process.exit(1)
  })
}

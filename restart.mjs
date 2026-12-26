// Restarts Claude Phone from anywhere, also from a chat that runs on it: tries
// the new version first, lets running answers finish, then swaps them.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const asked = join(here, 'node_modules', '.claude-phone-restart')
const TRY = join('node_modules', '.claude-phone-try')
const WAIT = 30 * 60_000
const sleep = ms => new Promise(done => setTimeout(done, ms))

function processes() {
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

// Only what this folder's start.cmd runs.
function findHelper(all) {
  const start = join(here, 'start.cmd').toLowerCase()
  for (const p of all.list) {
    if (p.name !== 'node.exe' || !/dist[\\/]server\.mjs/.test(p.command ?? '')) continue
    const shell = all.parentOf(p)
    if (shell?.name === 'cmd.exe' && shell.command?.toLowerCase().includes(start)) return { helper: p, shell }
  }
}

const isSame = (a, b) => a !== undefined && b !== undefined && a.id === b.id && a.at === b.at
// Claude Code marks what it runs. Git Bash hides who started it, so both count.
const isInClaude = all => {
  if (process.env.CLAUDECODE) return true
  for (let p = all.byId.get(process.pid); p; p = all.parentOf(p)) if (p.name === 'claude.exe') return true
  return false
}

// Starts it for a moment, with a port and a folder of its own.
async function tryNew() {
  execFileSync(process.execPath, ['build.mjs', '--try'], { cwd: here, stdio: ['ignore', 'ignore', 'inherit'] })
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise(done => probe.once('listening', done))
  const { port } = probe.address()
  await new Promise(done => probe.close(done))
  const config = mkdtempSync(join(tmpdir(), 'phone-try-'))
  const child = spawn(process.execPath, [join(TRY, 'server.mjs'), '--local', '--port', String(port)], { cwd: here, env: { ...process.env, CLAUDE_CONFIG_DIR: config }, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
  let said = ''
  child.stderr.on('data', d => (said += d))
  const ended = new Promise(done => child.once('close', done))
  let isUp = false
  for (let i = 0; i < 75 && !isUp && child.exitCode === null; i++) {
    await sleep(200)
    isUp = await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1000) }).then(r => r.ok, () => false)
  }
  child.kill()
  await ended
  for (const dir of [config, join(here, TRY)]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  if (!isUp) throw new Error(said.trim() || 'It did not answer.')
}

async function main() {
  const all = processes()
  const wasAsked = existsSync(asked) && Date.now() - statSync(asked).mtimeMs < 60_000
  rmSync(asked, { force: true })
  if (!wasAsked) {
    console.log('  Trying the new version first.')
    try {
      await tryNew()
    } catch (e) {
      console.error(`  The new version does not start, so nothing was changed.\n  ${e.message}`)
      return 1
    }
  }
  if (isInClaude(all)) {
    if (wasAsked) throw new Error("Couldn't get out of the Claude session. Run restart.cmd on the PC instead.")
    // Everything Claude starts can end with it. What Explorer opens stays.
    writeFileSync(asked, '')
    // Start-Process hands on none of our output, which would keep Claude waiting.
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Start-Process explorer.exe -ArgumentList ('\"' + $env:PHONE_RESTART + '\"')"], { env: { ...process.env, PHONE_RESTART: join(here, 'restart.cmd') }, stdio: 'ignore', windowsHide: true })
    for (let i = 0; i < 75 && existsSync(asked); i++) await sleep(200)
    if (existsSync(asked)) {
      rmSync(asked, { force: true })
      console.error('  The restart window did not open. Nothing was changed.')
      return 1
    }
    console.log('  Claude Phone restarts as soon as all running answers are finished.')
    return 0
  }

  const found = findHelper(all)
  let args = []
  if (found) {
    const said = found.helper.command.split(/dist[\\/]server\.mjs"?/)[1].match(/[^\s"]+/g) ?? []
    // On to a command line again, so only what is plainly harmless.
    args = said.filter(a => /^[\w:/.=-]+$/.test(a))
    console.log('  Waiting for running answers to finish. Close this window to call the restart off.')
    let quiet = 0
    for (const end = Date.now() + WAIT; quiet < 2; await sleep(1500)) {
      if (Date.now() > end) {
        console.error('  Claude is still working or waiting for you after 30 minutes. Nothing was changed.')
        return 1
      }
      const now = processes()
      const helper = now.byId.get(found.helper.id)
      if (!isSame(helper, found.helper)) break
      quiet = now.childrenOf(helper).some(c => c.name === 'claude.exe') ? 0 : quiet + 1
    }
    const now = processes()
    const helper = now.byId.get(found.helper.id)
    const shell = now.byId.get(found.shell.id)
    const serve = isSame(helper, found.helper) ? now.childrenOf(helper).filter(c => c.name === 'tailscale.exe') : []
    // The old window first, or it would stay open with an error.
    for (const p of [isSame(shell, found.shell) && shell, isSame(helper, found.helper) && helper, ...serve]) {
      try {
        if (p) process.kill(p.id)
      } catch {
        // It ended by itself.
      }
    }
    for (let i = 0; i < 50 && isAlive(found.helper.id); i++) await sleep(100)
  }

  console.log('  Starting Claude Phone.')
  const child = spawn('cmd.exe', [`/d /c ""${join(here, 'start.cmd')}" ${args.join(' ')}"`], { stdio: 'inherit', windowsVerbatimArguments: true })
  return new Promise(done => child.once('close', code => done(code ?? 0)))
}

function isAlive(id) {
  try {
    return process.kill(id, 0)
  } catch {
    return false
  }
}

main().then(code => process.exit(code), e => {
  console.error(`  ${e.message}`)
  process.exit(1)
})

// Restarts Claudia from anywhere, also from a chat that runs on it: tries
// the new version first, lets running answers finish, then swaps them.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { end, findHelper, isAnswering, isInClaude, processes, sleep } from './older.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const asked = join(here, 'node_modules', '.claudia-restart')
const TRY = join('node_modules', '.claudia-try')
const WAIT = 30 * 60_000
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
    console.log('  Claudia restarts as soon as all running answers are finished.')
    return 0
  }

  const found = findHelper(all)
  let args = []
  if (found) {
    const said = found.helper.command.split(/dist[\\/]server\.mjs"?/)[1].match(/[^\s"]+/g) ?? []
    // On to a command line again, so only what is plainly harmless.
    args = said.filter(a => /^[\w:/.=-]+$/.test(a))
    console.log('\n  Claudia restarts when running answers are finished.\n  Your phone stays paired. Close this window to call it off.')
    let quiet = 0
    for (const last = Date.now() + WAIT; quiet < 2; await sleep(1500)) {
      if (Date.now() > last) {
        console.error('  Claude is still working or waiting for you after 30 minutes. Nothing was changed.')
        return 1
      }
      quiet = isAnswering(found, processes()) ? 0 : quiet + 1
    }
    await end(found)
  }

  const child = spawn('cmd.exe', [`/d /c ""${join(here, 'start.cmd')}" ${args.join(' ')}"`], { stdio: 'inherit', windowsVerbatimArguments: true })
  return new Promise(done => child.once('close', code => done(code ?? 0)))
}

main().then(code => process.exit(code), e => {
  console.error(`  ${e.message}`)
  process.exit(1)
})

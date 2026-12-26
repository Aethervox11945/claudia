import { cpSync, existsSync, renameSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

const isFree = (port: number) =>
  new Promise<boolean>(done => {
    const probe = createServer()
    probe.once('error', () => done(false))
    probe.listen(port, '127.0.0.1', () => probe.close(() => done(true)))
  })

// Before it was Claudia, its files were in `claude-phone`. They move once, but
// never from under an older one that is still running.
export async function moveOldData(config: string, port: number): Promise<void> {
  const [from, to] = [join(config, 'claude-phone'), join(config, 'claudia')]
  if (!existsSync(from) || existsSync(to) || !(await isFree(port))) return
  try {
    renameSync(from, to)
  } catch {
    // Something has a file in it open. The old ones then stay as well.
    cpSync(from, to, { recursive: true })
  }
}

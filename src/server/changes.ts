import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import type { Change, Changes, DiffLine } from '../shared/types'
import { isSecret } from './files'
import { claudeEnv, RunRefusal } from './runs'

// What changed in a chat's folder, as git tells it. Only reads.

const NOTHING = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const MAX_FILES = 500
const MAX_LINES = 4000
const MAX_NEW = 512 * 1024

function git(cwd: string, ...args: string[]): Promise<string> {
  return new Promise((done, fail) => {
    // Nothing the project's settings name is started for it.
    execFile('git', ['--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], {
      cwd, windowsHide: true, timeout: 15_000, maxBuffer: 32 * 1024 * 1024, env: { ...claudeEnv(), GIT_TERMINAL_PROMPT: '0' } as NodeJS.ProcessEnv,
    }, (e, out) => (e ? fail(e) : done(out)))
  })
}
const tryGit = (cwd: string, ...args: string[]) => git(cwd, ...args).then(out => out.trim(), () => undefined)
const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color']

// What to compare with: the last commit, or where this branch began.
async function baseOf(root: string, isBranch: boolean): Promise<string | undefined> {
  const head = await tryGit(root, 'rev-parse', '--verify', '-q', 'HEAD')
  if (!isBranch) return head ?? NOTHING
  if (!head) return undefined
  for (const main of ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master']) {
    const start = await tryGit(root, 'merge-base', 'HEAD', main)
    if (start) return start === head ? undefined : start
  }

  return undefined
}

async function linesIn(path: string): Promise<string[] | undefined> {
  try {
    if ((await stat(path)).size > MAX_NEW) return undefined
    const body = await readFile(path)
    return body.includes(0) ? undefined : body.toString('utf8').replace(/\r?\n$/, '').split(/\r?\n/)
  } catch {
    return undefined
  }
}

export async function listChanges(cwd: string, isBranch: boolean): Promise<Changes> {
  const root = await tryGit(cwd, 'rev-parse', '--show-toplevel')
  if (!root) return { isRepo: false, files: [], hasBranch: false }
  const [branch, start] = await Promise.all([tryGit(root, 'branch', '--show-current'), baseOf(root, true)])
  const base = isBranch ? start : await baseOf(root, false)
  if (!base) return { isRepo: true, branch, files: [], hasBranch: false }
  const [diff, fresh] = await Promise.all([git(root, 'diff', ...PLAIN, '--raw', '--numstat', '-z', base, '--'), git(root, 'ls-files', '--others', '--exclude-standard', '-z')])
  const parts = diff.split('\0')
  const kinds = new Map<string, Change['kind']>()
  const files: Change[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!
    if (part.startsWith(':')) {
      const letter = part.at(-1)
      kinds.set(parts[++i]!, letter === 'A' ? 'new' : letter === 'D' ? 'gone' : 'edited')
      continue
    }
    const [, added, removed, path] = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(part) ?? []
    if (path) files.push({ path, kind: kinds.get(path) ?? 'edited', added: Number(added) || 0, removed: Number(removed) || 0 })
  }
  const names = fresh.split('\0').filter(Boolean)
  files.push(...await Promise.all(names.slice(0, MAX_FILES).map(async (path): Promise<Change> => ({ path, kind: 'new', added: isSecret(join(root, path)) ? 0 : ((await linesIn(join(root, path)))?.length ?? 0), removed: 0 }))))
  files.sort((a, b) => a.path.localeCompare(b.path))

  return { isRepo: true, branch, hasBranch: start !== undefined, files: files.slice(0, MAX_FILES), left: Math.max(0, files.length - MAX_FILES, names.length - MAX_FILES) }
}

export function toLines(patch: string): DiffLine[] {
  const lines: DiffLine[] = []
  let isIn = false
  for (const line of patch.replace(/\n$/, '').split('\n')) {
    if (line.startsWith('@@')) {
      if (isIn) lines.push({ kind: 'gap', text: '' })
      isIn = true
    } else if (isIn && !line.startsWith('\\')) {
      lines.push({ kind: line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : 'same', text: line.slice(1).replace(/\r$/, '') })
    }
  }

  return lines
}

export async function readChange(cwd: string, isBranch: boolean, path: string): Promise<{ lines: DiffLine[]; left: number }> {
  const root = await tryGit(cwd, 'rev-parse', '--show-toplevel')
  const base = root && (await baseOf(root, isBranch))
  if (!root || !base) throw new RunRefusal('There is nothing to compare with any more.')
  if (isSecret(join(root, path))) throw new RunRefusal('This file can hold logins or keys, so it is not shown.')
  // One file that git lists, by its exact name. A folder, or no name at all,
  // would bring everything in it, also what is not to be shown.
  const own = `:(literal,top)${path}`
  const isOnly = (names: string) => names === `${path}\0`
  let lines: DiffLine[] = []
  if (path !== '' && isOnly(await git(root, 'diff', ...PLAIN, '--name-only', '-z', base, '--', own))) lines = toLines(await git(root, 'diff', ...PLAIN, base, '--', own))
  else if (path !== '' && isOnly(await git(root, 'ls-files', '--others', '--exclude-standard', '-z', '--', own))) lines = (await linesIn(join(root, path)))?.map(text => ({ kind: 'add', text })) ?? []

  return { lines: lines.slice(0, MAX_LINES), left: Math.max(0, lines.length - MAX_LINES) }
}

import { statSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { getSessionInfo, listSessions, renameSession } from '@anthropic-ai/claude-agent-sdk'
import type { SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'

import type { Chat, ChatState, Folder } from '../shared/types'
import { Started } from './started'

export const configDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

const CHAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type Running = { pid: number; sessionId: string; startedAt: number; procStart?: string; status?: string; entrypoint?: string }

type Known = { path: string; size: number; mtime: number; info?: SDKSessionInfo }

function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

// Records left behind by a crash, whose process id another program has now.
const leftOver = new Set<string>()
const nameOf = (r: Running) => `${r.pid} ${r.startedAt}`
export const markLeftOver = (r: Running) => void leftOver.add(nameOf(r))

export async function readRunning(): Promise<Running[]> {
  const dir = join(configDir(), 'sessions')
  const names = (await readdir(dir).catch(() => [])).filter(name => /^\d+\.json$/.test(name))
  const records = await Promise.all(
    names.map(async name => {
      try {
        const r = JSON.parse(await readFile(join(dir, name), 'utf8')) as Running
        return Number.isInteger(r.pid) && typeof r.sessionId === 'string' && isAlive(r.pid) && !leftOver.has(nameOf(r)) ? r : undefined
      } catch {
        // Mid-write, or just gone.
        return undefined
      }
    }),
  )

  return records.filter(r => r !== undefined)
}

const RANK: Record<ChatState, number> = { waiting: 3, working: 2, open: 1, closed: 0 }

const stateOf = (r: Running): ChatState => (r.status === 'waiting' ? 'waiting' : r.status === 'busy' ? 'working' : 'open')

// What the phone's own runs tell the list.
export type PhoneRuns = {
  stateOf(id: string): ChatState | undefined
  isOurs(pid: number): boolean
  // Chats begun on the phone that Claude Code has not written down yet.
  fresh: Map<string, FreshChat>
}

// `name` is a title it keeps, `like` how to run it.
export type FreshChat = { path: string; title: string; at: number; name?: string; like?: { model?: string; effort?: string } }

const nameOfFolder = (path: string) => basename(path.replace(/[\\/]+$/, '')) || path

// Claude Code makes worktrees for single tasks inside the project they are for.
// The Claude app gives every chat without a project an empty folder of its own.
const SCRATCH = /[\\/]scratch-workspaces[\\/](?:[^\\/]+[\\/])*scratch-[^\\/]+(?:[\\/]|$)/
export const projectOf = (path: string) => SCRATCH.test(path) ? '' : /^(.+?)[\\/]\.claude[\\/]worktrees[\\/]/.exec(path)?.[1] ?? path

const folderOf = (path: string) => nameOfFolder(projectOf(path)) || 'No project'

function isFolder(path: string) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

export class ChatIndex {
  phone: PhoneRuns | undefined
  private known = new Map<string, Known>()
  private chats = new Map<string, Chat>()
  private loading: Promise<Chat[]> | undefined
  private hasListed = false

  constructor(readonly started = new Started(join(configDir(), 'claudia', 'started.json'))) {}

  pathOf(id: string) {
    return CHAT_ID.test(id) ? this.known.get(id)?.path : undefined
  }

  get(id: string) {
    return this.chats.get(id)
  }

  // The way Claude Code does it itself: a line at the end of the transcript.
  async rename(id: string, title: string) {
    if (this.pathOf(id) === undefined) return false
    await renameSession(id, title)
    await this.refresh()

    return true
  }

  // Where a new chat may start, latest used first.
  folders(): Folder[] {
    const found = new Map<string, Folder>()
    for (const { project: path, at } of this.chats.values()) {
      if (!path) continue
      const key = process.platform === 'win32' ? path.toLowerCase().replace(/[\\/]+/g, '\\') : path
      const known = found.get(key)
      if (!known || known.at < at) found.set(key, { path, name: nameOfFolder(path), at })
    }

    return [...found.values()].filter(f => isFolder(f.path)).sort((a, b) => b.at - a.at)
  }

  // Looks at the folder and answers every chat, newest first. Only chats whose
  // file changed are read again.
  refresh(): Promise<Chat[]> {
    this.loading ??= this.load().finally(() => (this.loading = undefined))

    return this.loading
  }

  private async load(): Promise<Chat[]> {
    const projects = join(configDir(), 'projects')
    const folders = await readdir(projects, { withFileTypes: true }).catch(() => [])
    const found = new Map<string, Known>()
    await Promise.all(
      folders.filter(f => f.isDirectory()).map(async folder => {
        const dir = join(projects, folder.name)
        for (const name of await readdir(dir).catch(() => [])) {
          const id = name.slice(0, -6)
          if (!name.endsWith('.jsonl') || !CHAT_ID.test(id)) continue
          const path = join(dir, name)
          const s = await stat(path).catch(() => undefined)
          const twin = found.get(id)
          if (s && (!twin || twin.mtime < s.mtimeMs)) found.set(id, { path, size: s.size, mtime: s.mtimeMs })
        }
      }),
    )

    const changed: string[] = []
    for (const [id, now] of found) {
      const before = this.known.get(id)
      if (before && before.size === now.size && before.mtime === now.mtime && before.path === now.path) now.info = before.info
      else changed.push(id)
    }
    if (!this.hasListed) {
      for (const info of await listSessions()) {
        const chat = found.get(info.sessionId)
        if (chat) chat.info = info
      }
      this.hasListed = true
    } else {
      await Promise.all(
        changed.map(async id => {
          found.get(id)!.info = (await getSessionInfo(id).catch(() => undefined)) ?? this.known.get(id)?.info
        }),
      )
    }
    this.known = found

    const states = new Map<string, ChatState>()
    for (const r of await readRunning()) {
      if (this.phone?.isOurs(r.pid)) continue
      const state = stateOf(r)
      const other = states.get(r.sessionId)
      if (!other || RANK[other] < RANK[state]) states.set(r.sessionId, state)
    }

    await this.started.refresh().catch(() => undefined)
    this.chats = new Map()
    for (const [id, { info, mtime }] of found) {
      // Without a title there is no conversation in it, only bookkeeping.
      if (!info) continue
      const path = info.cwd ?? ''
      const phone = this.phone?.stateOf(id)
      const app = this.started.inApp(id)
      const state = phone ?? states.get(id) ?? 'closed'
      this.chats.set(id, {
        id,
        title: (info.customTitle ?? app?.title ?? info.summary).replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled chat',
        folder: folderOf(path),
        project: projectOf(path),
        path,
        at: Math.round(info.lastModified || mtime),
        state,
        // One in use again is shown, wherever it was put away.
        ...(app?.isArchived && state === 'closed' ? { isArchived: true } : {}),
        isPhone: phone !== undefined,
        ...this.started.of(id),
      })
    }

    for (const [id, { path, title, at }] of this.phone?.fresh ?? []) {
      if (this.chats.has(id)) this.phone!.fresh.delete(id)
      else this.chats.set(id, { id, title, folder: folderOf(path), project: projectOf(path), path, at, state: this.phone!.stateOf(id) ?? 'closed', isPhone: this.phone!.stateOf(id) !== undefined, ...this.started.of(id) })
    }

    return [...this.chats.values()].sort((a, b) => b.at - a.at)
  }
}

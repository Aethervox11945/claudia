// What the helper sends to the phone.

import type { StepChange } from './steps'

export type ChatState = 'working' | 'waiting' | 'open' | 'closed'

export type Chat = {
  id: string
  title: string
  // The project's name and place. `path` is where the chat itself runs: the
  // same, or a worktree of it.
  folder: string
  project: string
  path: string
  at: number
  state: ChatState
  // A message from the phone is running, rather than a session on the PC.
  isPhone: boolean
  // Put away in the Claude app.
  isArchived?: boolean
  // The chat Claude started this one from, and what the Claude app calls this one.
  parent?: string
  appId?: string
}

// `at` is the byte offset of the transcript line an item came from. With `n`,
// its place in that line, it names the item for good: transcripts only grow.
type Base = { at: number; n: number; time?: number }

export type DiffLine = { kind: 'add' | 'del' | 'same' | 'gap'; text: string }

export type Item = Base &
  (
    | { k: 'user'; id?: string; text: string; images: number[]; files?: string[] }
    | { k: 'text'; id?: string; text: string }
    | { k: 'tool'; id: string; name: string; label: string; detail: string; cut: boolean; diff?: DiffLine[]; path?: string; questions?: Question[]; step?: StepChange }
    | { k: 'result'; id: string; text: string; cut: boolean; error: boolean; diff?: DiffLine[]; images: number[]; answers?: Record<string, string>; step?: StepChange }
    | { k: 'note'; text: string }
  )

// A file on the PC that a line of the chat names. `i` is its place among those.
export type ChatFile = { i: number; path: string; name: string; size: number; kind: 'image' | 'text' | 'other' }

// Conversation between `after` and `before` was rewound and no longer counts.
export type Cut = { after: number; before: number }

export type Page = { items: Item[]; cuts: Cut[]; start: number; end: number; more: boolean }

export type Append = { chat: string; items: Item[]; cuts: Cut[]; end: number }

export type Question = { question: string; header: string; multi: boolean; options: { label: string; description: string }[] }

// Something Claude may not go on without.
export type Ask = { id: string } & (
  | {
      kind: 'tool'
      title: string
      // What Claude says it is for. Its own words, not a fact.
      purpose: string
      // The exact command or input, never shortened.
      detail: string
      notes: string[]
      diff?: DiffLine[]
      hidden: number
      // What "Allow for this run" would cover; without it there is no such choice.
      scope?: string
      isRisky: boolean
    }
  | { kind: 'question'; questions: Question[] }
  | { kind: 'plan'; plan: string }
)

export type Choice = 'allow' | 'run' | 'deny'

// Text still being written. `id` arrives when it is whole, and names the
// transcript item that takes its place.
export type Partial = { key: string; id?: string; text: string }

// `files` are the names of what was sent along.
export type Sent = { id: string; text: string; files: string[]; isHeld: boolean }

export type RunView = {
  state: 'working' | 'waiting' | 'stopping' | 'failed'
  messages: Sent[]
  partials: Partial[]
  asks: Ask[]
  error?: string
  // Messages Claude never got.
  unsent: string[]
}

export type RunChange = { chat: string; run: RunView | null }

export type Delta = { chat: string; key: string; text: string }

export type Account = {
  id: string
  name: string
  // Only where the name isn't the address already.
  email?: string
  org?: string
  plan?: string
  // `app-only`: saved for the Claude app, with no CLI login to switch to.
  state: 'current' | 'saved' | 'expired' | 'app-only'
}

// A project folder that some chat already uses.
export type Folder = { path: string; name: string; at: number }

export type Device = { id: string; name: string; addedAt: number; seenAt?: number; isCurrent: boolean }

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type Effort = (typeof EFFORTS)[number]

// How much Claude may do without asking the phone.
export const APPROVALS = ['ask', 'edits', 'auto'] as const
export type Approval = (typeof APPROVALS)[number]

// `id` is what the transcript calls it, `value` what to ask for.
export type Model = { value: string; id?: string; name: string; about: string; efforts: Effort[] }

// One of the plan's limits: how much of it is used, in percent.
export type Limit = { name: string; used: number; resetsAt?: number }
export type Plan = { name?: string; hasLimits: boolean; limits: Limit[] }

export type Tokens = { days: { date: string; tokens: number }[]; models: { id: string; tokens: number }[] }

// How a chat last ran.
export type Settings = { model?: string; effort?: Effort }

// What goes from the phone to a chat. Without `model` and `effort` it runs as before.
export type Outgoing = { id: string; text: string; files?: string[]; model?: string; effort?: Effort }

// One command in the terminal. Without `code` it still runs.
export type TerminalRun = { id: string; command: string; cwd: string; text: string; isCut?: boolean; at: number; code?: number; isStopped?: boolean; endedAt?: number }
export type TerminalEvent =
  | { k: 'all'; cwd: string; runs: TerminalRun[] }
  | { k: 'run'; run: TerminalRun }
  | { k: 'out'; id: string; text: string }
  | { k: 'closed' }
  | { k: 'end'; id: string; code: number; isStopped: boolean; endedAt: number; cwd: string }
export const MAX_TERMINALS = 4

export type Change = { path: string; kind: 'new' | 'edited' | 'gone'; added: number; removed: number }
// `hasBranch` tells whether there is more to see than what isn't committed.
export type Changes = { isRepo: boolean; branch?: string; hasBranch: boolean; files: Change[]; left?: number }

// `path` leads there from the chat's folder.
export type Entry = { name: string; path: string; isFolder: boolean; size: number }

export type Task = { id: string; label: string; command?: string; isAgent: boolean; at: number; state: 'running' | 'done' | 'failed' | 'stopped' | 'ended'; hasOutput?: boolean }
export type Tasks = { tasks: Task[]; terminals: { n: number; command: string; at: number }[] }

export const MAX_FILES = 10
export const MAX_UPLOAD = 25 * 1024 * 1024

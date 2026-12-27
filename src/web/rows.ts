import type { Chat, ChatState, Cut, Item, Question } from '../shared/types'

export type Tool = Extract<Item, { k: 'tool' }>
export type Result = Extract<Item, { k: 'result' }>
export type Call = { tool: Tool; result?: Result }

export type Row =
  | { k: 'user' | 'text' | 'note'; key: string; item: Item }
  | { k: 'edit'; key: string; call: Call }
  | { k: 'question'; key: string; call: Call }
  | { k: 'files'; key: string; call: Call }
  | { k: 'session'; key: string; call: Call }
  | { k: 'tools'; key: string; calls: Call[] }

export const keyOf = (item: Item) => `${item.at}.${item.n}`

const isEdit = (tool: Tool) => tool.diff !== undefined && tool.diff.length > 0

// The conversation as the screen shows it: calls joined with their results,
// and neighbouring calls folded into one line.
export function toRows(items: Item[], cuts: Cut[]): Row[] {
  const kept = cuts.length === 0 ? items : items.filter(i => !cuts.some(c => i.at > c.after && i.at < c.before))
  const results = new Map<string, Result>()
  for (const item of kept) if (item.k === 'result') results.set(item.id, item)
  const rows: Row[] = []
  for (const item of kept) {
    // A result whose call is on an older page waits for that page.
    // Steps have a list of their own.
    if (item.k === 'result' || (item.k === 'tool' && item.step)) continue
    if (item.k !== 'tool') {
      rows.push({ k: item.k, key: keyOf(item), item })
      continue
    }
    const call = { tool: item, result: results.get(item.id) }
    const last = rows.at(-1)
    if (isEdit(item)) rows.push({ k: 'edit', key: keyOf(item), call })
    else if (/^mcp__.+__start_session$/.test(item.name)) rows.push({ k: 'session', key: keyOf(item), call })
    else if (item.name === 'SendUserFile') rows.push({ k: 'files', key: keyOf(item), call })
    else if (item.questions?.length) rows.push({ k: 'question', key: keyOf(item), call })
    else if (last?.k === 'tools') last.calls.push(call)
    else rows.push({ k: 'tools', key: keyOf(item), calls: [call] })
  }

  return rows
}

// The question everything stopped at, if nothing has been said since.
export function openQuestion(items: Item[]): string | undefined {
  const last = items.findLast(i => i.k !== 'result' && i.k !== 'note')
  if (last?.k !== 'tool' || !last.questions?.length) return undefined
  const result = items.find((i): i is Result => i.k === 'result' && i.id === last.id)

  return !result || result.error ? last.id : undefined
}

// Which options an answer names, and what it says beyond them.
export function readAnswer(q: Question, answer: string): { picked: string[]; own: string } {
  if (!q.multi) return q.options.some(o => o.label === answer) ? { picked: [answer], own: '' } : { picked: [], own: answer }
  let rest = `, ${answer}, `
  const picked: string[] = []
  // Longest first: one label can be a part of another.
  for (const { label } of [...q.options].sort((a, b) => b.label.length - a.label.length)) {
    if (!label || !rest.includes(`, ${label}, `)) continue
    rest = rest.replace(`, ${label}, `, () => ', ')
    picked.push(label)
  }

  return { picked, own: rest.replace(/^[, ]+|[, ]+$/g, '') }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function summarize(calls: Call[]): string {
  if (calls.length === 1) return calls[0]!.tool.label
  let files = 0
  let commands = 0
  let searches = 0
  let agents = 0
  let other = 0
  for (const { tool } of calls) {
    if (tool.name === 'Read') files++
    else if (tool.name === 'Bash' || tool.name === 'PowerShell') commands++
    else if (/^(Grep|Glob|WebSearch|ToolSearch)$/.test(tool.name)) searches++
    else if (tool.name === 'Agent' || tool.name === 'Task') agents++
    else other++
  }
  const parts = [
    files && `read ${count(files, 'file', 'files')}`,
    commands && `ran ${count(commands, 'command', 'commands')}`,
    searches && `searched ${count(searches, 'time', 'times')}`,
    agents && `used ${count(agents, 'agent', 'agents')}`,
    other && `used ${count(other, 'other tool', 'other tools')}`,
  ].filter(Boolean)
  const text = parts.join(', ')

  return text.charAt(0).toUpperCase() + text.slice(1)
}

export type Project = {
  key: string
  name: string
  // The folder it is in, where two projects have the same name.
  hint?: string
  path: string
  at: number
  // The most pressing state of its chats.
  state: ChatState
  chats: Chat[]
  // The same, each with the sessions that were started from it.
  families: Family[]
}

export type Family = { chat: Chat; nested: Chat[] }

const URGENCY: Record<ChatState, number> = { waiting: 0, working: 1, open: 2, closed: 3 }

// The chat it all began with. One that isn't there any more counts for nothing.
function firstOf(chat: Chat, chats: Map<string, Chat>): Chat {
  const seen = new Set([chat.id])
  for (let at = chat; ; ) {
    const parent = at.parent === undefined ? undefined : chats.get(at.parent)
    if (!parent) return at
    // Records that lead in a circle.
    if (seen.has(parent.id)) return chat
    seen.add(parent.id)
    at = parent
  }
}

// A chat with all it belongs to. Their order stays, whatever they are doing.
export function familyOf(id: string, chats: Map<string, Chat>): Chat[] {
  const chat = chats.get(id)
  if (!chat) return []
  const first = firstOf(chat, chats)
  const rest = [...chats.values()].filter(c => c.id !== first.id && c.parent !== undefined && (!c.isArchived || c.id === id) && firstOf(c, chats).id === first.id)

  return [first, ...rest.sort((a, b) => (a.id < b.id ? -1 : 1))]
}

// The same as a tree, one after the other: the last used first.
export function treeOf([first, ...others]: Chat[]): { chat: Chat; depth: number }[] {
  if (!first) return []
  const out = [{ chat: first, depth: 0 }]
  const left = new Set(others.sort((a, b) => b.at - a.at))
  const under = (parent: string, depth: number) => {
    for (const chat of [...left]) {
      if (chat.parent !== parent || !left.delete(chat)) continue
      out.push({ chat, depth })
      under(chat.id, depth + 1)
    }
  }
  under(first.id, 1)

  return [...out, ...[...left].map(chat => ({ chat, depth: 1 }))]
}

export type Order = { at: number; ids: string[] }

// A list in the order someone gave it. What has come or moved since is on top,
// and what was further down than anyone arranged stays below.
export function inOrder<T>(all: T[], order: Order | undefined, idOf: (one: T) => string, atOf: (one: T) => number): T[] {
  if (!order) return all
  const place = new Map(order.ids.map((id, i) => [id, i]))
  const known = all.filter(one => place.has(idOf(one))).sort((a, b) => place.get(idOf(a))! - place.get(idOf(b))!)
  const others = all.filter(one => !place.has(idOf(one)))

  return [...others.filter(one => atOf(one) > order.at), ...known, ...others.filter(one => atOf(one) <= order.at)]
}

export const lastOf = ({ chat, nested }: Family) => Math.max(chat.at, ...nested.map(c => c.at))
export const needsAnswer = ({ chat, nested }: Family) => [chat, ...nested].some(c => c.state === 'waiting')

// Chats in their projects: what needs an answer first, then the latest.
export function toProjects(chats: Chat[]): Project[] {
  const found = new Map<string, Chat[]>()
  const byId = new Map(chats.map(c => [c.id, c]))
  for (const chat of chats) {
    // Where it began, wherever it went to work.
    const { project } = firstOf(chat, byId)
    // Windows doesn't tell upper from lower case.
    const key = /^[a-z]:|\\/i.test(project) ? project.toLowerCase().replace(/[\\/]+/g, '\\') : project
    const known = found.get(key)
    if (known) known.push(chat)
    else found.set(key, [chat])
  }
  const projects = [...found].map(([key, all]): Project => {
    const at = Math.max(...all.map(c => c.at))
    // One working elsewhere doesn't name the project.
    const latest = all.filter(c => firstOf(c, byId) === c).reduce((a, b) => (b.at > a.at ? b : a))
    all.sort((a, b) => URGENCY[a.state] - URGENCY[b.state] || b.at - a.at)
    const families = new Map<string, Family>()
    // In this order, whichever of a family is the most pressing brings it up.
    for (const chat of all) {
      const first = firstOf(chat, byId)
      if (!families.has(first.id)) families.set(first.id, { chat: first, nested: [] })
      if (chat !== first) families.get(first.id)!.nested.push(chat)
    }
    for (const { nested } of families.values()) nested.sort((a, b) => b.at - a.at)
    return { key, name: latest.folder || 'No project', path: latest.project, at, state: all[0]!.state, chats: all, families: [...families.values()] }
  })
  const names = new Map<string, number>()
  for (const { name } of projects) names.set(name.toLowerCase(), (names.get(name.toLowerCase()) ?? 0) + 1)
  for (const p of projects) if (p.path && names.get(p.name.toLowerCase())! > 1) p.hint = `in ${p.path.split(/[\\/]/).filter(Boolean).at(-2) ?? p.path}`

  return projects.sort((a, b) => Number(b.state === 'waiting') - Number(a.state === 'waiting') || b.at - a.at)
}

export function whenText(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  const date = new Date(at)
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  if (at >= midnight) return `${Math.floor(minutes / 60)} h`
  if (at >= midnight - 86_400_000) return 'Yesterday'
  if (at >= midnight - 6 * 86_400_000) return date.toLocaleDateString(undefined, { weekday: 'long' })

  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) })
}

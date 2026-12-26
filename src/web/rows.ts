import type { Chat, ChatState, Cut, Item, Question } from '../shared/types'

export type Tool = Extract<Item, { k: 'tool' }>
export type Result = Extract<Item, { k: 'result' }>
export type Call = { tool: Tool; result?: Result }

export type Row =
  | { k: 'user' | 'text' | 'note'; key: string; item: Item }
  | { k: 'edit'; key: string; call: Call }
  | { k: 'question'; key: string; call: Call }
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
    if (item.k === 'result') continue
    if (item.k !== 'tool') {
      rows.push({ k: item.k, key: keyOf(item), item })
      continue
    }
    const call = { tool: item, result: results.get(item.id) }
    const last = rows.at(-1)
    if (isEdit(item)) rows.push({ k: 'edit', key: keyOf(item), call })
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
}

const URGENCY: Record<ChatState, number> = { waiting: 0, working: 1, open: 2, closed: 3 }

// Chats in their projects: what needs an answer first, then the latest.
export function toProjects(chats: Chat[]): Project[] {
  const found = new Map<string, Chat[]>()
  for (const chat of chats) {
    // Windows doesn't tell upper from lower case.
    const key = /^[a-z]:|\\/i.test(chat.project) ? chat.project.toLowerCase().replace(/[\\/]+/g, '\\') : chat.project
    const known = found.get(key)
    if (known) known.push(chat)
    else found.set(key, [chat])
  }
  const projects = [...found].map(([key, all]): Project => {
    const latest = all.reduce((a, b) => (b.at > a.at ? b : a))
    all.sort((a, b) => URGENCY[a.state] - URGENCY[b.state] || b.at - a.at)
    return { key, name: latest.folder || 'No folder', path: latest.project, at: latest.at, state: all[0]!.state, chats: all }
  })
  const names = new Map<string, number>()
  for (const { name } of projects) names.set(name.toLowerCase(), (names.get(name.toLowerCase()) ?? 0) + 1)
  for (const p of projects) if (names.get(p.name.toLowerCase())! > 1) p.hint = `in ${p.path.split(/[\\/]/).filter(Boolean).at(-2) ?? p.path}`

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

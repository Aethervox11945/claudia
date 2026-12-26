import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'

import type { Ask, Question } from '../shared/types'
import { base, inputDiff } from './parse'
import type { Json } from './parse'

const MAX_DIFF = 3000

// Characters that hide, or reorder what is on screen, are spelled out: what
// someone approves must be what they see.
export const reveal = (text: string) =>
  text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202f\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\uffff]|[\u{e0000}-\u{e0fff}]/gu, c =>
    c === '\r' ? '' : `\\u{${c.codePointAt(0)!.toString(16)}}`)

// What "Allow for this run" may grant. Claude Code suggests rules meant for a
// settings file; here they only ever last as long as the run.
export function forThisRun(suggestions: PermissionUpdate[] | undefined): PermissionUpdate[] {
  return (suggestions ?? []).flatMap((s): PermissionUpdate[] => {
    if (s.type === 'addRules' && s.behavior === 'allow') return [{ ...s, destination: 'session' }]
    if (s.type === 'setMode' && s.mode === 'acceptEdits') return [{ ...s, destination: 'session' }]
    if (s.type === 'addDirectories') return [{ ...s, destination: 'session' }]

    return []
  })
}

export function describeScope(updates: PermissionUpdate[]): string {
  return reveal(
    updates
      .flatMap(u => {
        if (u.type === 'addRules') return u.rules.map(r => (r.ruleContent ? r.ruleContent.replace(/:\*$/, ' (with anything after it)') : `every use of ${r.toolName}`))
        if (u.type === 'setMode') return ['every file edit in this project']
        if (u.type === 'addDirectories') return u.directories.map(d => `files in ${d}`)
        return []
      })
      .join('\n'),
  )
}

function titleOf(name: string, input: Json): string {
  const file = base(String(input.file_path ?? input.notebook_path ?? ''))
  if (name === 'Bash' || name === 'PowerShell') return 'Run this command?'
  if (name === 'Write') return `Write ${file}?`
  if (name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') return `Edit ${file}?`
  if (name === 'Read') return `Read ${file}?`
  if (name === 'WebFetch') return 'Open this web page?'
  if (name === 'WebSearch') return 'Search the web?'
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name)

  return mcp ? `Use ${mcp[2]} from ${mcp[1]}?` : `Use ${name}?`
}

export type AskContext = {
  requestId: string
  suggestions?: PermissionUpdate[]
  blockedPath?: string
  decisionReason?: string
  description?: string
  defaultToNo?: boolean
  suppressAlwaysAllowRule?: boolean
}

export function toAsk(name: string, input: Json, about: AskContext): Ask {
  const id = about.requestId
  if (name === 'AskUserQuestion' && Array.isArray(input.questions)) {
    const questions = (input.questions as Json[]).map((q): Question => ({
      question: String(q?.question ?? ''),
      header: String(q?.header ?? ''),
      multi: q?.multiSelect === true,
      options: (Array.isArray(q?.options) ? q.options : []).map((o: Json) => ({ label: String(o?.label ?? ''), description: String(o?.description ?? '') })),
    }))
    return { id, kind: 'question', questions }
  }
  if (name === 'ExitPlanMode') return { id, kind: 'plan', plan: String(input.plan ?? '') }

  const diff = inputDiff(name, input)
  const path = input.file_path ?? input.notebook_path
  const isCommand = name === 'Bash' || name === 'PowerShell'
  // Everything the call carries is shown: what has no place of its own is listed.
  let detail: string
  let rest: Json
  if (isCommand) {
    const { command, description: _said, ...others } = input
    detail = String(command ?? '')
    rest = others
  } else if (diff && typeof path === 'string') {
    const { file_path: _f, notebook_path: _n, content: _c, old_string: _o, new_string: _s, edits: _e, ...others } = input
    detail = path
    rest = others
  } else {
    detail = JSON.stringify(input, null, 2)
    rest = {}
  }
  const notes = Object.entries(rest).filter(([, v]) => v !== undefined && v !== false).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
  if (about.blockedPath) notes.push(`Outside the project: ${about.blockedPath}`)
  if (about.decisionReason) notes.push(about.decisionReason)
  const updates = forThisRun(about.suggestions)
  const purpose = isCommand ? String(input.description ?? '') : ''
  const mayAlways = !about.suppressAlwaysAllowRule && !about.defaultToNo

  return {
    id,
    kind: 'tool',
    title: reveal(titleOf(name, input)),
    purpose: reveal(purpose),
    detail: reveal(detail),
    notes: notes.map(reveal),
    diff: diff?.slice(0, MAX_DIFF).map(l => ({ ...l, text: reveal(l.text) })),
    hidden: Math.max(0, (diff?.length ?? 0) - MAX_DIFF),
    scope: mayAlways ? (updates.length > 0 ? describeScope(updates) : 'exactly this, again') : undefined,
    isRisky: about.defaultToNo === true,
  }
}

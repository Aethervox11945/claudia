import { changeIn } from '../shared/steps'
import type { Cut, DiffLine, Item, Question } from '../shared/types'
import { imagesIn } from './image'
import { splitFiles } from './uploads'

// Turns transcript lines into what the phone shows. The format is Claude
// Code's own and changes between versions, so anything unknown is left out.

const MAX_TEXT = 60_000
const MAX_DETAIL = 6_000
const MAX_DIFF = 400

// Most of a transcript is bookkeeping, some of it megabytes a line. These are
// told apart by their first bytes, without parsing them.
const SHOWN = /^\{"(?:parentUuid|type":"(?:user|assistant|system|attachment)")/

export const isWorthParsing = (line: Buffer) => SHOWN.test(line.toString('latin1', 0, 40))

export type Row = { at: number; uuid?: string; items: Item[]; promptParent?: string; model?: string; effort?: string; mode?: string }

export type Json = Record<string, any>

const clip = (text: string, max: number) => (text.length > max ? { text: text.slice(0, max), cut: true } : { text, cut: false })

export const base = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

export function cleanPrompt(text: string): string {
  const command = /<command-name>([^<]*)<\/command-name>/.exec(text)
  if (command) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? ''
    return `${command[1]} ${args}`.trim()
  }
  if (/^\s*<local-command-/.test(text)) return ''

  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<\/?pasted_content\b[^>]*>/g, '')
    .trim()
}

function patchLines(patch: unknown): DiffLine[] | undefined {
  if (!Array.isArray(patch) || patch.length === 0) return undefined
  const lines: DiffLine[] = []
  patch.forEach((hunk: Json, i) => {
    if (i > 0) lines.push({ kind: 'gap', text: '' })
    for (const line of Array.isArray(hunk?.lines) ? hunk.lines : []) {
      const text = String(line)
      if (text.startsWith('\\')) continue
      lines.push({ kind: text[0] === '+' ? 'add' : text[0] === '-' ? 'del' : 'same', text: text.slice(1) })
    }
  })

  return lines.length === 0 ? undefined : lines
}

const allLines = (text: unknown, kind: 'add' | 'del'): DiffLine[] =>
  typeof text === 'string' && text !== '' ? text.replace(/\n$/, '').split('\n').map(line => ({ kind, text: line })) : []

// What an edit asks for, until its result brings the real patch.
export function inputDiff(name: string, input: Json): DiffLine[] | undefined {
  const edits: Json[] = name === 'MultiEdit' && Array.isArray(input.edits) ? input.edits : [input]
  if (name === 'Write') return allLines(input.content, 'add')
  if (name === 'Edit' || name === 'MultiEdit') return edits.flatMap(e => [...allLines(e.old_string, 'del'), ...allLines(e.new_string, 'add')])

  return undefined
}

export function questionsIn(name: string, input: Json): Question[] | undefined {
  if (name !== 'AskUserQuestion' || !Array.isArray(input.questions)) return undefined

  return (input.questions as Json[]).map(q => ({
    question: String(q?.question ?? ''),
    header: String(q?.header ?? ''),
    multi: q?.multiSelect === true,
    options: (Array.isArray(q?.options) ? q.options : []).map((o: Json) => ({ label: String(o?.label ?? ''), description: String(o?.description ?? '') })),
  }))
}

function answersIn(result: unknown): Record<string, string> | undefined {
  const answers = (result as Json | undefined)?.answers
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) return undefined

  return Object.fromEntries(Object.entries(answers).map(([question, answer]) => [question, Array.isArray(answer) ? answer.join(', ') : String(answer)]))
}

function describeTool(name: string, input: Json): { label: string; detail: string; path?: string } {
  const file = String(input.file_path ?? input.notebook_path ?? input.path ?? '')
  const json = () => (Object.keys(input).length === 0 ? '' : JSON.stringify(input, null, 2))
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return { label: String(input.description ?? 'Ran a command'), detail: String(input.command ?? '') }
    case 'Read':
      return { label: `Read ${base(file)}`, detail: file, path: file }
    case 'Write':
      return { label: `Wrote ${base(file)}`, detail: file, path: file }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { label: `Edited ${base(file)}`, detail: file, path: file }
    case 'Grep':
    case 'Glob':
      return { label: `Searched for ${String(input.pattern ?? '')}`, detail: json() }
    case 'WebFetch':
      return { label: 'Read a web page', detail: String(input.url ?? '') }
    case 'WebSearch':
      return { label: 'Searched the web', detail: String(input.query ?? '') }
    case 'Agent':
    case 'Task':
      return { label: `Agent: ${String(input.description ?? 'working')}`, detail: String(input.prompt ?? '') }
    case 'AskUserQuestion':
      return {
        label: 'Asked you a question',
        detail: (Array.isArray(input.questions) ? input.questions : [])
          .map((q: Json) => [q?.question, ...(Array.isArray(q?.options) ? q.options.map((o: Json) => `- ${o?.label}`) : [])].join('\n'))
          .join('\n\n'),
      }
    case 'SendUserFile':
      return { label: 'Sent you files', detail: (Array.isArray(input.files) ? input.files : []).join('\n') }
    case 'EnterPlanMode':
      return { label: 'Started planning', detail: '' }
    case 'ExitPlanMode':
      return { label: 'Proposed a plan', detail: String(input.plan ?? '') }
    default: {
      if (/^mcp__.+__start_session$/.test(name) && (input.title || input.prompt)) return { label: `New session: ${String(input.title ?? 'Untitled')}`, detail: String(input.prompt ?? '') }
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
      return { label: mcp ? `Used ${mcp[2]!.replace(/[_-]+/g, ' ')}` : `Used ${name}`, detail: json() }
    }
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''

  return content
    .map((b: Json) => (b?.type === 'text' ? String(b.text ?? '') : b?.type === 'image' && b.source?.type !== 'base64' ? '[Image]' : ''))
    .filter(Boolean)
    .join('\n')
}

// `full` lifts the length limits, for the one line someone opened.
export function parseLine(line: Buffer, at: number, full = false): Row | undefined {
  if (!isWorthParsing(line)) return undefined
  let j: Json
  try {
    j = JSON.parse(line.toString('utf8'))
  } catch {
    return undefined
  }
  const row: Row = { at, uuid: typeof j.uuid === 'string' ? j.uuid : undefined, items: [] }
  if (j.isSidechain === true) return row
  const time = Date.parse(j.timestamp) || undefined
  const maxDetail = full ? 1_000_000 : MAX_DETAIL
  const maxDiff = full ? 20_000 : MAX_DIFF
  const place = () => ({ at, n: row.items.length, time })
  const all = imagesIn(j)
  const placesOf = (blocks: unknown) => (Array.isArray(blocks) ? blocks.map(b => all.indexOf(b)).filter(i => i !== -1) : [])
  const note = (text: string) => row.items.push({ ...place(), k: 'note', text })

  const addPrompt = (text: string, images: number[]) => {
    const { text: clean, files } = splitFiles(cleanPrompt(text))
    if (/^\[Request interrupted by user/.test(clean)) note('Stopped')
    else if (clean !== '' || images.length > 0 || files.length > 0) row.items.push({ ...place(), k: 'user', id: row.uuid, text: clip(clean, MAX_TEXT).text, images, ...(files.length > 0 ? { files } : {}) })
  }

  if (j.type === 'system') {
    if (j.subtype === 'compact_boundary') note('Earlier messages were summarized')
    else if (j.subtype === 'api_error') note('Claude could not be reached and is retrying')
    return row
  }

  if (j.type === 'attachment') {
    // A message sent while Claude was busy.
    const a = j.attachment ?? {}
    if (a.type !== 'queued_command' || a.isMeta === true || (a.origin && a.origin.kind !== 'human')) return row
    if (a.commandMode !== undefined && a.commandMode !== 'prompt') return row
    if (typeof a.prompt === 'string') addPrompt(a.prompt, [])
    else if (Array.isArray(a.prompt)) addPrompt(resultText(a.prompt.filter((b: Json) => b?.type === 'text')), placesOf(a.prompt))
    return row
  }

  const content = j.message?.content
  if (j.type === 'user') {
    if (typeof j.permissionMode === 'string') row.mode = j.permissionMode
    const blocks: Json[] = Array.isArray(content) ? content : [{ type: 'text', text: content }]
    const results = blocks.filter(b => b?.type === 'tool_result')
    for (const b of results) {
      const { text, cut } = clip(resultText(b.content), maxDetail)
      const answers = results.length === 1 ? answersIn(j.toolUseResult) : undefined
      const task = results.length === 1 && /^[\w-]{1,40}$/.test(String(j.toolUseResult?.task?.id ?? '')) ? String(j.toolUseResult.task.id) : undefined
      const patch = results.length === 1 ? patchLines(j.toolUseResult?.structuredPatch) : undefined
      row.items.push({
        ...place(), k: 'result', id: String(b.tool_use_id), text, error: b.is_error === true, images: placesOf(b.content),
        cut: cut || (patch?.length ?? 0) > maxDiff, diff: patch?.slice(0, maxDiff), ...(answers ? { answers } : {}), ...(task ? { step: { do: 'name', call: String(b.tool_use_id), id: task } as const } : {}),
      })
    }
    if (results.length > 0 || j.isMeta === true || j.isCompactSummary === true || j.isVisibleInTranscriptOnly === true) return row
    if (j.origin && j.origin.kind !== 'human') return row
    row.promptParent = typeof j.parentUuid === 'string' ? j.parentUuid : undefined
    addPrompt(
      blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n'),
      placesOf(blocks),
    )
    return row
  }

  if (j.type === 'assistant' && Array.isArray(content)) {
    const model = j.requestedModel ?? j.message.model
    if (typeof model === 'string' && model.startsWith('claude-')) row.model = model
    if (typeof j.effort === 'string') row.effort = j.effort
    // Claude Code's own filler after a stopped turn.
    if (j.message.model === '<synthetic>' && content[0]?.text === 'No response requested.') return row
    for (const b of content as Json[]) {
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '') {
        row.items.push({ ...place(), k: 'text', id: row.uuid, text: clip(b.text, MAX_TEXT).text })
      } else if (b?.type === 'tool_use') {
        const input: Json = b.input ?? {}
        const { label, detail, path } = describeTool(String(b.name), input)
        const shown = clip(detail, maxDetail)
        const diff = inputDiff(String(b.name), input)
        const questions = questionsIn(String(b.name), input)
        const step = changeIn(String(b.name), input, String(b.id))
        row.items.push({
          ...place(), k: 'tool', id: String(b.id), name: String(b.name), label: clip(label, 160).text, detail: shown.text, path,
          cut: shown.cut || (diff?.length ?? 0) > maxDiff, diff: diff?.slice(0, maxDiff), ...(questions ? { questions } : {}), ...(step ? { step } : {}),
        })
      }
    }
  }

  return row
}

// A prompt that answers an earlier line than the newest one rewound the chat.
export class CutFinder {
  private where = new Map<string, number>()
  private last = -1

  add(rows: Row[]): Cut[] {
    const cuts: Cut[] = []
    for (const row of rows) {
      if (row.promptParent !== undefined) {
        const parentAt = this.where.get(row.promptParent)
        if (parentAt !== undefined && parentAt < this.last) cuts.push({ after: parentAt, before: row.at })
      }
      if (row.uuid !== undefined) {
        this.where.set(row.uuid, row.at)
        if (row.items.length > 0) this.last = row.at
      }
    }
    if (this.where.size > 5000) this.where = new Map([...this.where].slice(-2500))

    return cuts
  }
}

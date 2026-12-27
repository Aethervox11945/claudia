import { open, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, relative } from 'node:path'

import type { Task } from '../shared/types'
import type { Json } from './parse'
import { readRecords } from './transcript'

// What Claude left running beside a chat: commands and agents in the background.

const TAIL = 64 * 1024
const MOST = 50
type Found = Task & { output?: string }

const isOf = (line: Buffer) => line.includes('"tool_use"') || line.includes('backgroundTaskId') || line.includes('async_launched') || line.includes('<task-notification>')
const ENDS: Record<string, Task['state']> = { completed: 'done', failed: 'failed', killed: 'stopped', stopped: 'stopped' }

export function tasksIn(records: Json[], isLive: boolean): Found[] {
  const calls = new Map<string, Json>()
  const tasks = new Map<string, Found>()
  for (const j of records) {
    if (j.isSidechain === true) continue
    const note = j.type === 'queue-operation' ? j.content : j.type === 'attachment' ? j.attachment?.prompt : j.type === 'user' && j.origin?.kind === 'task-notification' ? j.message?.content : undefined
    if (typeof note === 'string' && note.trimStart().startsWith('<task-notification>')) {
      const task = tasks.get(/<task-id>([\w-]+)<\/task-id>/.exec(note)?.[1] ?? '')
      const state = ENDS[/<status>(\w+)<\/status>/.exec(note)?.[1] ?? '']
      if (task && state) task.state = state
      continue
    }
    for (const b of Array.isArray(j.message?.content) ? (j.message.content as Json[]) : []) {
      if (j.type === 'assistant' && b?.type === 'tool_use') {
        calls.set(String(b.id), b)
        const stopped = b.name === 'TaskStop' && tasks.get(String(b.input?.task_id))
        if (stopped && stopped.state === 'running') stopped.state = 'stopped'
      }
      if (j.type !== 'user' || b?.type !== 'tool_result') continue
      const result: Json = j.toolUseResult ?? {}
      const id = result.backgroundTaskId ?? (result.status === 'async_launched' ? result.agentId : undefined)
      if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id)) continue
      const { name, input = {} } = calls.get(String(b.tool_use_id)) ?? {}
      const output = result.backgroundOutputPath ?? result.outputFile
      tasks.set(id, {
        id, state: 'running', at: Date.parse(j.timestamp) || 0, isAgent: name === 'Agent' || name === 'Task',
        label: String(input.description ?? input.command ?? 'Background task').replace(/\s+/g, ' ').trim().slice(0, 160),
        command: typeof input.command === 'string' ? input.command.slice(0, 2000) : undefined,
        ...(typeof output === 'string' ? { output } : {}),
      })
    }
  }
  // They end with the chat's session, which writes nothing down about it.
  if (!isLive) for (const task of tasks.values()) if (task.state === 'running') task.state = 'ended'

  return [...tasks.values()].reverse().slice(0, MOST)
}

const find = async (path: string, isLive: boolean) => tasksIn(await readRecords(path, isOf), isLive)

export const listTasks = async (path: string, isLive: boolean): Promise<Task[]> =>
  (await find(path, isLive)).map(({ output, ...task }) => ({ ...task, hasOutput: output !== undefined && !task.isAgent }))

// The end of what a background command has written, from Claude Code's own file for it.
export async function readTask(path: string, id: string): Promise<string | undefined> {
  const task = (await find(path, true)).find(t => t.id === id)
  if (!task?.output || task.isAgent || /^[\\/]{2}/.test(task.output) || basename(task.output) !== `${id}.output`) return undefined
  try {
    const real = await realpath(task.output)
    const way = relative(await realpath(tmpdir()), real)
    if (way.startsWith('..') || isAbsolute(way) || basename(real) !== `${id}.output`) return undefined
    const file = await open(real, 'r')
    try {
      const { size } = await file.stat()
      const from = Math.max(0, size - TAIL)
      const { buffer, bytesRead } = await file.read(Buffer.alloc(size - from), 0, size - from, from)
      return buffer.toString('utf8', 0, bytesRead).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    } finally {
      await file.close()
    }
  } catch {
    return undefined
  }
}

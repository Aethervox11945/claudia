import { randomUUID } from 'node:crypto'

// Transcript lines in the shapes Claude Code 2.1.358 writes.
let clock = Date.parse('2026-12-20T09:00:00Z')
const row = (type: string, rest: object, parentUuid: string | null = null) => ({
  parentUuid, isSidechain: false, type, uuid: randomUUID() as string, timestamp: new Date((clock += 1000)).toISOString(), ...rest,
})

export const prompt = (text: string, parent: string | null = null, extra: object = {}) =>
  row('user', { message: { role: 'user', content: [{ type: 'text', text }] }, promptSource: 'sdk', origin: { kind: 'human' }, ...extra }, parent)

export const says = (text: string) => row('assistant', { message: { role: 'assistant', content: [{ type: 'text', text }] } })

export const calls = (id: string, name: string, input: object) =>
  row('assistant', { message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } })

export const returns = (id: string, content: unknown, toolUseResult?: object, is_error = false) =>
  row('user', { message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] }, toolUseResult })

export const bookkeeping = (size: number) => ({ type: 'api-request-blob', sessionId: 'x', hash: 'h', message: 'x'.repeat(size) })

export const toText = (rows: object[]) => rows.map(r => `${JSON.stringify(r)}\n`).join('')

export const picture = (data: Buffer, media_type = 'image/png') => ({ type: 'image', source: { type: 'base64', media_type, data: data.toString('base64') } })

export const withImages = (text: string, images: object[]) =>
  row('user', { message: { role: 'user', content: [...(text ? [{ type: 'text', text }] : []), ...images] }, origin: { kind: 'human' } })

export const queued = (text: string, images: object[]) =>
  row('attachment', { attachment: { type: 'queued_command', commandMode: 'prompt', prompt: [{ type: 'text', text }, ...images] } })

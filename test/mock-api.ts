import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

// A stand-in for the Claude API. `reply` gets the request body and answers the
// content blocks to stream back.
export type Block = { type: 'text'; text: string; slowly?: boolean } | { type: 'tool_use'; id: string; name: string; input: unknown }

export async function startMockApi(reply: (body: any) => Block[]) {
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', d => (raw += d))
    req.on('end', async () => {
      if (!req.url?.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
        res.writeHead(req.url?.includes('count_tokens') ? 200 : 404, { 'content-type': 'application/json' })
        res.end('{"input_tokens":10}')
        return
      }
      const body = JSON.parse(raw)
      const blocks = reply(body)
      const usage = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
      const stop_reason = blocks.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn'
      const message = { id: `msg_${Date.now()}${Math.random().toString(36).slice(2)}`, type: 'message', role: 'assistant', model: body.model, usage }
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ...message, content: blocks, stop_reason, stop_sequence: null }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`)
      send('message_start', { message: { ...message, content: [], stop_reason: null, stop_sequence: null } })
      for (const [index, block] of blocks.entries()) {
        if (block.type === 'text') {
          send('content_block_start', { index, content_block: { type: 'text', text: '' } })
          for (const text of block.slowly ? block.text.match(/\S+\s*/g)! : [block.text]) {
            if (block.slowly) await new Promise(r => setTimeout(r, 25))
            if (res.destroyed) return
            send('content_block_delta', { index, delta: { type: 'text_delta', text } })
          }
        } else {
          send('content_block_start', { index, content_block: { ...block, input: {} } })
          send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } })
        }
        send('content_block_stop', { index })
      }
      send('message_delta', { delta: { stop_reason, stop_sequence: null }, usage })
      send('message_stop', {})
      res.end()
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))

  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) }
}

// Real Claude Code, kept away from this PC's own logins, chats and settings.
export function isolatedEnv(configDir: string, apiUrl: string) {
  const env: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC)/i.test(key)) env[key] = value

  return {
    ...env,
    CLAUDE_CONFIG_DIR: configDir,
    ANTHROPIC_BASE_URL: apiUrl,
    ANTHROPIC_API_KEY: 'test-key',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  }
}

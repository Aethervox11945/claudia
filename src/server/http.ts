import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'

import type { Auth } from './auth'
import type { ChatIndex } from './chats'
import type { Page } from '../shared/types'
import { AccountError } from './accounts'
import type { Accounts } from './accounts'
import type { Live } from './live'
import type { Notifier } from './notify'
import { toSubscription } from './push'
import type { Push } from './push'
import { RunRefusal } from './runs'
import type { Runs } from './runs'
import { readImage, readLine, readPage } from './transcript'

export type Options = {
  auth: Auth
  index: ChatIndex
  live: Live
  runs: Runs
  accounts: Accounts
  push: Push
  notifier: Notifier
  webDir: string
  port: number
  // The address the phone uses, such as https://my-pc.tailnet.ts.net, once there is one.
  publicUrl?: () => string | undefined
}

const COOKIE = 'claude_phone'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MAX_MESSAGE = 100_000

function checkMessage(id: unknown, text: unknown) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new Refusal(400, 'Bad message id.')
  if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_MESSAGE) throw new Refusal(400, 'The message is empty or too long.')

  return { id, text }
}

const YEAR = 365 * 24 * 3600

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
}

const SECURITY = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
}

const readCookie = (req: IncomingMessage) =>
  req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)

class Refusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0
  const parts: Buffer[] = []
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length
    if (size > 512 * 1024) throw new Refusal(413, 'Too large.')
    parts.push(part)
  }
  try {
    const value = JSON.parse(Buffer.concat(parts).toString('utf8'))
    if (value && typeof value === 'object') return value
  } catch {
    // Answered below.
  }
  throw new Refusal(400, 'Not valid JSON.')
}

export function createHelper({ auth, index, live, runs, accounts, push, notifier, webDir, port, publicUrl }: Options) {
  const origins = new Map<string, string>([
    [`localhost:${port}`, `http://localhost:${port}`],
    [`127.0.0.1:${port}`, `http://127.0.0.1:${port}`],
  ])
  const originOf = (host: string) => {
    const url = publicUrl?.()
    return url && new URL(url).host === host ? new URL(url).origin : origins.get(host)
  }

  // Only files that were there at the start are served, by exact name.
  const files = new Map<string, { body: Buffer; zipped: Buffer; type: string }>(
    readdirSync(webDir).map(name => {
      const body = readFileSync(join(webDir, name))
      return [`/${name}`, { body, zipped: gzipSync(body), type: TYPES[extname(name)] ?? 'application/octet-stream' }] as const
    }),
  )

  const json = (req: IncomingMessage, res: ServerResponse, status: number, value: unknown) => {
    const body = Buffer.from(JSON.stringify(value))
    const isZipped = body.length > 2048 && /\bgzip\b/.test(String(req.headers['accept-encoding']))
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(isZipped ? { 'Content-Encoding': 'gzip' } : {}) })
    res.end(isZipped ? gzipSync(body) : body)
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    for (const [name, value] of Object.entries(SECURITY)) res.setHeader(name, value)

    // A made-up host name that points here (DNS rebinding) gets nothing.
    const origin = originOf(req.headers.host ?? '')
    if (!origin) throw new Refusal(421, 'Unknown host.')
    // Tailscale marks what comes from the open internet. Nothing should, ever.
    if (req.headers['tailscale-funnel-request']) throw new Refusal(403, 'Not from the internet.')
    const url = new URL(req.url ?? '/', origin)
    const isRead = req.method === 'GET' || req.method === 'HEAD'

    if (!isRead) {
      // Other sites can't set this header, nor fake their Origin.
      if (req.headers.origin !== origin || req.headers['x-claude-phone'] !== '1') throw new Refusal(403, 'Cross-site request.')
      if (req.method === 'POST' && !/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new Refusal(415, 'JSON only.')
    }

    if (!url.pathname.startsWith('/api/')) {
      if (!isRead) throw new Refusal(405, 'Not allowed.')
      const file = files.get(url.pathname === '/' ? '/index.html' : url.pathname)
      if (!file) throw new Refusal(404, 'Not found.')
      const isZipped = /\bgzip\b/.test(String(req.headers['accept-encoding']))
      res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-cache', ...(isZipped ? { 'Content-Encoding': 'gzip' } : {}) })
      res.end(isZipped ? file.zipped : file.body)
      return
    }

    if (req.method === 'POST' && url.pathname === '/api/pair') {
      const { code, name } = await readBody(req)
      const key = auth.pair(String(code ?? ''), String(name ?? ''))
      if (!key) throw new Refusal(403, 'That code is wrong or has expired.')
      const secure = origin.startsWith('https:') ? '; Secure' : ''
      res.setHeader('Set-Cookie', `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${YEAR}${secure}`)
      json(req, res, 200, { ok: true })
      return
    }

    // Everything below needs a paired device.
    const device = auth.deviceOf(readCookie(req))
    if (!device) throw new Refusal(401, 'Not paired.')

    if (req.method === 'DELETE' && url.pathname === '/api/push') {
      auth.subscribe(device.id, undefined)
      json(req, res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/push') {
      const subscription = toSubscription(await readBody(req), push.isAllowed)
      if (!subscription) throw new Refusal(400, "This browser's notification service isn't supported.")
      auth.subscribe(device.id, subscription)
      json(req, res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/push/test') {
      const result = await notifier.test(device.id)
      if (result === 'gone') throw new Refusal(409, 'This device no longer takes notifications. Turn them off and on again.')
      if (result === 'failed') throw new Refusal(502, "Your PC couldn't send it. Check its internet connection.")
      json(req, res, 200, { ok: true })
      return
    }
    if (req.method === 'DELETE') {
      const id = /^\/api\/devices\/([\w-]+)$/.exec(url.pathname)?.[1]
      if (!id || !auth.remove(id)) throw new Refusal(404, 'No such device.')
      live.dropDevice(id)
      if (id === device.id) res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`)
      json(req, res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/accounts/switch') {
      const { id } = await readBody(req)
      await runs.whileIdle(() => accounts.switchTo(String(id)))
      json(req, res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/chats') {
      const { chat, folder, id, text } = await readBody(req)
      if (typeof chat !== 'string' || !UUID.test(chat)) throw new Refusal(400, 'Bad chat id.')
      const message = checkMessage(id, text)
      await runs.begin(chat, String(folder), message.id, message.text)
      json(req, res, 200, { ok: true })
      return
    }
    if (!isRead) {
      const [, chat, act] = /^\/api\/chats\/([\w-]+)\/(send|stop|answer|take)$/.exec(url.pathname) ?? []
      if (req.method !== 'POST' || !chat || !act) throw new Refusal(404, 'Not found.')
      const body = await readBody(req)
      if (!index.pathOf(chat)) await index.refresh()
      if (!index.get(chat)) throw new Refusal(404, 'This chat is no longer on the PC.')
      if (act === 'send') {
        const { id, text } = checkMessage(body.id, body.text)
        await runs.send(chat, id, text)
      } else if (act === 'stop') {
        await runs.stop(chat)
      } else if (act === 'take') {
        await runs.takeOver(chat, body.isBusyOk === true)
      } else {
        const { ask, choice, note, answers } = body
        if (choice !== 'allow' && choice !== 'run' && choice !== 'deny') throw new Refusal(400, 'Bad choice.')
        runs.answer(chat, String(ask), choice, typeof note === 'string' ? note.slice(0, 20_000) : '', answers && typeof answers === 'object' ? (answers as Record<string, unknown>) : {})
      }
      json(req, res, 200, { ok: true })
      return
    }

    if (url.pathname === '/api/accounts') {
      json(req, res, 200, { accounts: await accounts.list() })
      return
    }

    if (url.pathname === '/api/folders') {
      await index.refresh()
      json(req, res, 200, { folders: index.folders() })
      return
    }

    if (url.pathname === '/api/push') {
      json(req, res, 200, { key: push.key, isOn: auth.subscribers().some(d => d.id === device.id) })
      return
    }

    if (url.pathname === '/api/devices') {
      json(req, res, 200, { devices: auth.list().map(d => ({ ...d, isCurrent: d.id === device.id })) })
      return
    }

    if (url.pathname === '/api/events') {
      const chat = url.searchParams.get('chat') ?? undefined
      // After a break the browser says how far it got.
      const from = Number(req.headers['last-event-id'] ?? url.searchParams.get('from') ?? 0)
      if (chat !== undefined && (!Number.isSafeInteger(from) || from < 0)) throw new Refusal(400, 'Bad position.')
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
      res.flushHeaders()
      await live.add(res, device.id, chat, from)
      return
    }

    const [, id, what] = /^\/api\/chats\/([\w-]+)\/(messages|line|image)$/.exec(url.pathname) ?? []
    if (id && what) {
      if (!index.pathOf(id)) await index.refresh()
      const path = index.pathOf(id)
      if (!path && what === 'messages' && index.get(id)) {
        const page: Page = { items: [], cuts: [], start: 0, end: 0, more: false }
        json(req, res, 200, page)
        return
      }
      if (!path) throw new Refusal(404, 'This chat is no longer on the PC.')
      const param = (name: string) => {
        const text = url.searchParams.get(name)
        if (text === null) return undefined
        const value = Number(text)
        if (!Number.isSafeInteger(value) || value < 0) throw new Refusal(400, `Bad ${name}.`)
        return value
      }
      if (what === 'image') {
        const image = await readImage(path, param('at') ?? 0, param('i') ?? 0)
        if (!image) throw new Refusal(404, 'No such image.')
        // Kept nowhere on the phone, like the rest of a chat.
        res.writeHead(200, { 'Content-Type': image.type, 'Content-Length': image.body.length, 'Cache-Control': 'no-store' })
        res.end(image.body)
        return
      }
      if (what === 'line') json(req, res, 200, { items: await readLine(path, param('at') ?? 0) })
      else json(req, res, 200, await readPage(path, param('before'), Math.min(param('limit') ?? 60, 200)))
      return
    }

    throw new Refusal(404, 'Not found.')
  }

  return createServer((req, res) => {
    handle(req, res).catch((thrown: unknown) => {
      const e = thrown instanceof RunRefusal || thrown instanceof AccountError ? new Refusal(409, thrown.message) : thrown
      if (!(e instanceof Refusal)) console.error(`Request failed: ${(e as Error).message}`)
      if (res.headersSent) res.end()
      else json(req, res, e instanceof Refusal ? e.status : 500, { error: e instanceof Refusal ? e.message : 'Something went wrong on the PC.' })
    })
  })
}

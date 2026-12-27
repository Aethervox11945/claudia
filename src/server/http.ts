import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { qrRows } from './window'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'

import type { Auth } from './auth'
import type { ChatIndex } from './chats'
import { APPROVALS, EFFORTS, MAX_FILES, MAX_TERMINALS, MAX_UPLOAD } from '../shared/types'
import type { Outgoing, Page, Settings, Tasks } from '../shared/types'
import { AccountError } from './accounts'
import type { Accounts } from './accounts'
import type { Live } from './live'
import type { Notifier } from './notify'
import { toSubscription } from './push'
import type { Push } from './push'
import { RunRefusal } from './runs'
import type { Runs } from './runs'
import { lastSettings, readImage, readLine, readPage, readRecord, readSteps } from './transcript'
import { listChanges, readChange } from './changes'
import { listFiles, listFolder, openFile, openIn } from './files'
import { listTasks, readTask } from './tasks'
import { Terminals } from './terminal'
import { TooLarge } from './uploads'

export type Options = {
  auth: Auth
  index: ChatIndex
  live: Live
  runs: Runs
  terminals?: Terminals
  accounts: Accounts
  push: Push
  notifier: Notifier
  webDir: string
  port: number
  // The address the phone uses, such as https://my-pc.tailnet.ts.net, once there is one.
  publicUrl?: () => string | undefined
}

const COOKIE = 'claudia'
// Phones paired under the app's first name have this one, until they come by.
const OLD_COOKIE = 'claude_phone'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MAX_MESSAGE = 100_000

function checkMessage({ id, text, files = [], model, effort }: Record<string, unknown>): Outgoing {
  if (typeof id !== 'string' || !UUID.test(id)) throw new Refusal(400, 'Bad message id.')
  if (!Array.isArray(files) || files.length > MAX_FILES || !files.every(f => typeof f === 'string' && UUID.test(f))) throw new Refusal(400, `Up to ${MAX_FILES} files can go with one message.`)
  if (typeof text !== 'string' || (text.trim() === '' && files.length === 0) || text.length > MAX_MESSAGE) throw new Refusal(400, 'The message is empty or too long.')

  if (model !== undefined && (typeof model !== 'string' || !/^[\w.[\]:/-]{1,100}$/.test(model))) throw new Refusal(400, 'Bad model.')
  const level = EFFORTS.find(e => e === effort)
  if (effort !== undefined && !level) throw new Refusal(400, 'Bad effort level.')

  return { id, text, files, model, effort: level }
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

const readCookie = (req: IncomingMessage, name = COOKIE) =>
  req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`))?.slice(name.length + 1)

const toCookie = (key: string, origin: string) => `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${YEAR}${origin.startsWith('https:') ? '; Secure' : ''}`
const DROP_OLD = `${OLD_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`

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

async function sendFile(req: IncomingMessage, res: ServerResponse, found: NonNullable<Awaited<ReturnType<typeof openFile>>>, isSaved: boolean) {
  res.writeHead(200, {
    'Content-Type': isSaved ? 'application/octet-stream' : found.type,
    'Content-Length': found.size,
    'Cache-Control': 'no-store',
    // Whatever is in it, it can't do anything as a page.
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'Content-Disposition': `${isSaved || found.kind === 'other' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(found.name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}`,
  })
  if (req.method === 'HEAD' || found.size === 0) {
    await found.file.close()
    res.end()
    return
  }
  // No more than was promised, should it be growing.
  const stream = found.file.createReadStream({ start: 0, end: found.size - 1 })
  stream.on('error', () => res.destroy()).pipe(res)
  res.on('close', () => stream.destroy())
}

export function createHelper({ auth, index, live, runs, terminals = new Terminals(index), accounts, push, notifier, webDir, port, publicUrl }: Options) {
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
      if (req.headers.origin !== origin || (req.headers['x-claudia'] ?? req.headers['x-claude-phone']) !== '1') throw new Refusal(403, 'Cross-site request.')
      const kind = url.pathname.startsWith('/api/uploads/') ? /^application\/octet-stream$/ : /^application\/json\b/
      if (req.method === 'POST' && !kind.test(req.headers['content-type'] ?? '')) throw new Refusal(415, 'Wrong content type.')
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
      res.setHeader('Set-Cookie', toCookie(key, origin))
      json(req, res, 200, { ok: true })
      return
    }

    // Everything below needs a paired device.
    const oldKey = readCookie(req, OLD_COOKIE)
    const known = auth.deviceOf(readCookie(req))
    const device = known ?? auth.deviceOf(oldKey)
    if (!device) throw new Refusal(401, 'Not paired.')
    if (oldKey !== undefined) res.setHeader('Set-Cookie', [...(known ? [] : [toCookie(oldKey, origin)]), DROP_OLD])

    // A phone can bring in another. It could do anything on this PC already, and
    // the window here says so.
    if (req.method === 'POST' && url.pathname === '/api/pair/code') {
      const address = publicUrl?.() ?? origin
      const code = auth.newCode(device.name)
      json(req, res, 200, { code, endsAt: auth.codeEndsAt, url: address, qr: qrRows(`${address}/#pair=${code}`) })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/pair/stop') {
      auth.dropCode(String((await readBody(req)).code ?? ''))
      json(req, res, 200, { ok: true })
      return
    }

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
      terminals.dropDevice(id)
      if (id === device.id) res.setHeader('Set-Cookie', [`${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`, DROP_OLD])
      json(req, res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/accounts/switch') {
      const { id } = await readBody(req)
      await runs.whileIdle(() => accounts.switchTo(String(id)))
      json(req, res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/approval') {
      const { mode } = await readBody(req)
      const approval = APPROVALS.find(a => a === mode)
      if (!approval) throw new Refusal(400, 'Bad choice.')
      await runs.setApproval(approval)
      json(req, res, 200, { ok: true })
      return
    }
    if (req.method === 'POST' && url.pathname === '/api/chats') {
      const body = await readBody(req)
      const { chat, folder } = body
      if (typeof chat !== 'string' || !UUID.test(chat)) throw new Refusal(400, 'Bad chat id.')
      const message = checkMessage(body)
      // It gives the chat its name.
      if (message.text.trim() === '') throw new Refusal(400, 'Write a few words to start the chat.')
      await runs.begin(chat, String(folder), message)
      json(req, res, 200, { ok: true })
      return
    }
    const upload = /^\/api\/uploads\/([\w-]+)$/.exec(url.pathname)?.[1]
    if (upload) {
      if (!UUID.test(upload)) throw new Refusal(400, 'Bad file id.')
      if (req.method === 'POST') {
        const tooLarge = new Refusal(413, `Files can be up to ${MAX_UPLOAD / 1024 / 1024} MB.`)
        if (Number(req.headers['content-length']) > MAX_UPLOAD) throw tooLarge
        let name = ''
        try {
          name = decodeURIComponent(String(req.headers['x-name'] ?? ''))
        } catch {
          // It gets a plain name.
        }
        await runs.uploads.save(upload, name, req).catch(e => {
          throw e instanceof TooLarge ? tooLarge : e
        })
        json(req, res, 200, { ok: true })
        return
      }
      const found = await runs.uploads.get(upload)
      if (!isRead || !found?.image) throw new Refusal(404, 'No such image.')
      res.writeHead(200, { 'Content-Type': found.image, 'Content-Length': found.size, 'Cache-Control': 'no-store' })
      runs.uploads.read(found).on('error', () => res.destroy()).pipe(res)
      return
    }
    if (!isRead) {
      const [, chat, act] = /^\/api\/chats\/([\w-]+)\/(send|now|unsend|stop|answer|take|rename|side|terminal)$/.exec(url.pathname) ?? []
      if (req.method !== 'POST' || !chat || !act) throw new Refusal(404, 'Not found.')
      const body = await readBody(req)
      if (!index.pathOf(chat)) await index.refresh()
      if (!index.get(chat)) throw new Refusal(404, 'This chat is no longer on the PC.')
      if (act === 'send') {
        await runs.send(chat, checkMessage(body))
      } else if (act === 'side') {
        const message = checkMessage(body)
        if (message.text.trim() === '') throw new Refusal(400, 'Write a few words to start the side chat.')
        json(req, res, 200, { id: await runs.side(chat, message) })
        return
      } else if (act === 'terminal') {
        const { n, what, id, text } = body
        if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_TERMINALS) throw new Refusal(400, 'Bad terminal.')
        if (what === 'stop') terminals.stop(chat, n)
        else if (what === 'clear') terminals.clear(chat, n)
        else if (what === 'close') terminals.close(chat, n)
        else {
          if (typeof text !== 'string' || text.length > 8000 || text.includes('\0')) throw new Refusal(400, 'That is too long for the terminal.')
          if (what === 'type') terminals.type(chat, n, text)
          else if (what === 'run' && typeof id === 'string' && UUID.test(id) && text.trim() !== '') terminals.run(chat, n, id, text)
          else throw new Refusal(400, 'Bad request.')
        }
      } else if (act === 'now') {
        await runs.sendNow(chat, String(body.id))
      } else if (act === 'unsend') {
        runs.unsend(chat, String(body.id))
      } else if (act === 'stop') {
        await runs.stop(chat)
      } else if (act === 'rename') {
        const title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : ''
        if (!title || title.length > 120) throw new Refusal(400, 'A name needs 1 to 120 characters.')
        if (!(await index.rename(chat, title))) throw new Refusal(409, 'This chat has only just begun. Try again in a moment.')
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

    if (url.pathname === '/api/approval') {
      json(req, res, 200, { mode: runs.approval })
      return
    }

    if (url.pathname === '/api/models') {
      json(req, res, 200, { models: await runs.models() })
      return
    }

    if (url.pathname === '/api/plan') {
      json(req, res, 200, await runs.plan())
      return
    }

    if (url.pathname === '/api/tokens') {
      json(req, res, 200, await runs.tokens())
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

    const [, own, tool] = /^\/api\/chats\/([\w-]+)\/(terminal|changes|change|folder|open|tasks|task)$/.exec(url.pathname) ?? []
    if (own && tool) {
      if (!index.get(own)) await index.refresh()
      const chat = index.get(own)
      if (!chat) throw new Refusal(404, 'This chat is no longer on the PC.')
      const way = url.searchParams.get('path') ?? ''
      const isBranch = url.searchParams.has('branch')
      if (tool === 'terminal' && url.searchParams.has('open')) {
        json(req, res, 200, { open: terminals.open(own) })
      } else if (tool === 'terminal') {
        const n = Number(url.searchParams.get('n'))
        if (!Number.isInteger(n) || n < 1 || n > MAX_TERMINALS) throw new Refusal(400, 'Bad terminal.')
        if (!chat.path) throw new Refusal(409, 'This chat has no folder on the PC.')
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
        terminals.watch(res, device.id, own, n)
      } else if (tool === 'changes') {
        json(req, res, 200, await listChanges(chat.path, isBranch))
      } else if (tool === 'change') {
        json(req, res, 200, await readChange(chat.path, isBranch, way))
      } else if (tool === 'folder') {
        const entries = await listFolder(chat.path, way)
        if (!entries) throw new Refusal(404, "This folder is no longer there, or can't be opened from a phone.")
        json(req, res, 200, { entries })
      } else if (tool === 'open') {
        const found = await openIn(chat.path, way)
        if (!found) throw new Refusal(404, "This file is no longer there, or can't be opened from a phone.")
        if (url.searchParams.has('look')) {
          await found.file.close()
          json(req, res, 200, { i: 0, path: way, name: found.name, size: found.size, kind: found.kind })
        } else await sendFile(req, res, found, url.searchParams.has('save'))
      } else {
        const path = index.pathOf(own)
        if (tool === 'tasks') {
          const all: Tasks = { tasks: path ? await listTasks(path, chat.state !== 'closed') : [], terminals: terminals.running(own) }
          json(req, res, 200, all)
        } else {
          const text = path && (await readTask(path, url.searchParams.get('id') ?? ''))
          if (text === undefined) throw new Refusal(404, 'Its output is no longer on the PC.')
          json(req, res, 200, { text })
        }
      }
      return
    }

    const [, id, what] = /^\/api\/chats\/([\w-]+)\/(messages|line|image|files|file|settings|steps)$/.exec(url.pathname) ?? []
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
      if (what === 'files' || what === 'file') {
        const line = await readRecord(path, param('at') ?? 0)
        const cwd = typeof line?.cwd === 'string' ? line.cwd : (index.get(id)?.path ?? '')
        if (what === 'files') {
          json(req, res, 200, { files: line ? await listFiles(line, cwd) : [] })
          return
        }
        const found = line && (await openFile(line, cwd, param('i') ?? 0))
        if (!found) throw new Refusal(404, 'This file is no longer on the PC.')
        await sendFile(req, res, found, url.searchParams.has('save'))
        return
      }
      if (what === 'steps') {
        json(req, res, 200, await readSteps(path, param('to') ?? 0))
        return
      }
      if (what === 'settings') {
        const { model, effort } = await lastSettings(path)
        const settings: Settings = { model, effort: EFFORTS.find(e => e === effort) }
        json(req, res, 200, settings)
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

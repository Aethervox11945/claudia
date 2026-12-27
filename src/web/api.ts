import type { Approval, Account, Append, Changes, Chat, ChatFile, Choice, Delta, Device, DiffLine, Entry, Folder, Item, Model, Outgoing, Page, Plan, RunChange, Settings, Tasks, Tokens } from '../shared/types'

import type { Steps } from '../shared/steps'
import { buzz, settled } from './native'

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

// A phone that wakes up asks before its network is back, and what it asked then
// can stay unanswered for good. So asks again, with more patience each time.
async function insist(path: string, patience: number[]): Promise<Response> {
  for (const ms of patience) {
    const stop = new AbortController()
    let timer = setTimeout(() => stop.abort(), ms)
    try {
      const answer = await fetch(path, { signal: stop.signal })
      // It answers; a long chat on a slow line may take its time.
      clearTimeout(timer)
      timer = setTimeout(() => stop.abort(), 30_000)
      return answer
    } catch (e) {
      clearTimeout(timer)
      if (!stop.signal.aborted) throw e
    }
  }
  throw new Error('No answer.')
}

async function call<T>(path: string, init?: RequestInit, patience?: number[]): Promise<T> {
  const answer = await (patience ? insist(path, patience) : fetch(path, { ...init, signal: AbortSignal.timeout(30_000) }))
  // Before it is even unpacked, which takes a moment for a long chat.
  if (!init) await settled()
  const body = await answer.json().catch(() => ({}))
  if (!answer.ok) throw new ApiError(answer.status, body.error ?? 'Something went wrong.')

  return body as T
}

// What someone asked for and didn't get can be felt.
const post = (path: string, body: object) =>
  call<unknown>(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-claudia': '1' }, body: JSON.stringify(body) }).catch(e => {
    buzz('error')
    throw e
  })

export const checkPaired = () => call<unknown>('/api/devices', undefined, [5000])

export const loadDevices = () => call<{ devices: Device[] }>('/api/devices').then(d => d.devices)

export const removeDevice = (id: string) => call<unknown>(`/api/devices/${id}`, { method: 'DELETE', headers: { 'x-claudia': '1' } })

export type PairCode = { code: string; endsAt: number; url: string; qr: string[] }
export const newPairCode = () =>
  call<PairCode>('/api/pair/code', { method: 'POST', headers: { 'content-type': 'application/json', 'x-claudia': '1' }, body: '{}' })
export const dropPairCode = (code: string) => call<unknown>('/api/pair/stop', { method: 'POST', headers: { 'content-type': 'application/json', 'x-claudia': '1' }, body: JSON.stringify({ code }) })

export const loadPush = () => call<{ key: string; isOn: boolean }>('/api/push')

export const savePush = (subscription: PushSubscription | undefined) =>
  subscription ? post('/api/push', subscription.toJSON()) : call<unknown>('/api/push', { method: 'DELETE', headers: { 'x-claudia': '1' } })

export const testPush = () => post('/api/push/test', {})

export const pair = (code: string, name: string) =>
  post('/api/pair', { code, name })

export const loadAccounts = () => call<{ accounts: Account[] }>('/api/accounts').then(a => a.accounts)

export const switchAccount = (id: string) => post('/api/accounts/switch', { id })

export const sendMessage = (chat: string, message: Outgoing) => post(`/api/chats/${chat}/send`, message)

export const loadFolders = () => call<{ folders: Folder[] }>('/api/folders').then(f => f.folders)

export const beginChat = (chat: string, folder: string, message: Outgoing) => post('/api/chats', { ...message, chat, folder })

export const loadApproval = () => call<{ mode: Approval }>('/api/approval').then(a => a.mode)

export const saveApproval = (mode: Approval) => post('/api/approval', { mode })

export const loadModels = () => call<{ models: Model[] }>('/api/models').then(m => m.models)

export const loadPlan = () => call<Plan>('/api/plan')

export const loadTokens = () => call<Tokens>('/api/tokens')

export const loadSettings = (chat: string) => call<Settings>(`/api/chats/${chat}/settings`)

// Not fetch(), which can't tell how far an upload is.
export function upload(id: string, name: string, body: Blob, onProgress: (part: number) => void) {
  const request = new XMLHttpRequest()
  const done = new Promise<void>((ok, no) => {
    request.upload.onprogress = e => e.lengthComputable && onProgress(e.loaded / e.total)
    request.onload = () => {
      if (request.status === 200) return ok()
      let error = 'Not uploaded'
      try {
        error = JSON.parse(request.responseText).error ?? error
      } catch {
        // Not from the helper.
      }
      no(new ApiError(request.status, error))
    }
    request.onerror = () => no(new Error('No connection.'))
    request.onabort = () => no(new Error('Cancelled.'))
    request.open('POST', `/api/uploads/${id}`)
    request.setRequestHeader('content-type', 'application/octet-stream')
    request.setRequestHeader('x-claudia', '1')
    request.setRequestHeader('x-name', encodeURIComponent(name))
    request.send(body)
  })

  return { done, cancel: () => request.abort() }
}

export const unsend = (chat: string, id: string) => post(`/api/chats/${chat}/unsend`, { id })
export const sendNow = (chat: string, id: string) => post(`/api/chats/${chat}/now`, { id })

export const renameChat = (chat: string, title: string) => post(`/api/chats/${chat}/rename`, { title })

export const stopRun = (chat: string) => post(`/api/chats/${chat}/stop`, {})

export const takeOver = (chat: string, isBusyOk: boolean) => post(`/api/chats/${chat}/take`, { isBusyOk })

export const answerAsk = (chat: string, answer: { ask: string; choice: Choice; note?: string; answers?: Record<string, string> }) =>
  post(`/api/chats/${chat}/answer`, answer)

export const loadPage = (chat: string, before?: number) =>
  call<Page>(`/api/chats/${chat}/messages${before === undefined ? '' : `?before=${before}`}`, undefined, [4000, 8000, 18_000])

export const loadSteps = (chat: string, to: number) => call<Steps>(`/api/chats/${chat}/steps?to=${to}`)

export const loadLine = (chat: string, at: number) => call<{ items: Item[] }>(`/api/chats/${chat}/line?at=${at}`)

const files = new Map<string, Promise<ChatFile[]>>()
// Asked once for each answer, until the app is opened anew.
export function loadFiles(chat: string, at: number): Promise<ChatFile[]> {
  const path = `/api/chats/${chat}/files?at=${at}`
  const known = files.get(path)
  if (known) return known
  const asked = call<{ files: ChatFile[] }>(path).then(f => f.files)
  files.set(path, asked)
  // None yet may mean that it is still being written.
  asked.then(all => all.length === 0 && files.delete(path), () => files.delete(path))
  return asked
}

export async function loadText(path: string): Promise<string> {
  const answer = await fetch(path, { signal: AbortSignal.timeout(30_000) })
  if (!answer.ok) throw new ApiError(answer.status, (await answer.json().catch(() => ({}))).error ?? 'Something went wrong.')
  return answer.text()
}

type TerminalAsk = { what: 'run'; id: string; text: string } | { what: 'type'; text: string } | { what: 'stop' | 'clear' | 'close' }
export const terminal = (chat: string, n: number, ask: TerminalAsk) => post(`/api/chats/${chat}/terminal`, { n, ...ask })

export const openTerminals = (chat: string) => call<{ open: number[] }>(`/api/chats/${chat}/terminal?open`).then(t => t.open)

export const loadChanges = (chat: string, isBranch: boolean) => call<Changes>(`/api/chats/${chat}/changes${isBranch ? '?branch' : ''}`)
export const loadChange = (chat: string, isBranch: boolean, path: string) =>
  call<{ lines: DiffLine[]; left: number }>(`/api/chats/${chat}/change?path=${encodeURIComponent(path)}${isBranch ? '&branch' : ''}`)

export const loadFolder = (chat: string, path: string) => call<{ entries: Entry[] }>(`/api/chats/${chat}/folder?path=${encodeURIComponent(path)}`).then(f => f.entries)
export const loadLook = (chat: string, path: string) => call<ChatFile>(`/api/chats/${chat}/open?look&path=${encodeURIComponent(path)}`)

export const loadTasks = (chat: string) => call<Tasks>(`/api/chats/${chat}/tasks`)
export const loadTask = (chat: string, id: string) => call<{ text: string }>(`/api/chats/${chat}/task?id=${id}`).then(t => t.text)

export const startSide = (chat: string, message: Outgoing) => post(`/api/chats/${chat}/side`, message).then(a => (a as { id: string }).id)

export type Handlers = {
  chats(change: { full: boolean; changed: Chat[]; gone: string[] }): void
  append(append: Append): void
  reset(chat: string): void
  run(change: RunChange): void
  delta(delta: Delta): void
  online(isOnline: boolean): void
  unpaired(): void
}

// The one live connection. It resumes from the last position that arrived, so
// a phone waking up misses nothing and gets nothing twice.
export class Connection {
  private source: EventSource | undefined
  private retry: number | undefined
  private wait = 500
  // How long it may take to open.
  private patience = 4000
  private stuck: number | undefined
  // Counts up, so that an answer from an earlier try is known as such.
  private turn = 0
  private heard = Date.now()
  private chat: string | undefined
  private from = 0

  constructor(private readonly on: Handlers) {
    // A sleeping phone's connection can look alive for minutes.
    setInterval(() => {
      if (document.visibilityState === 'visible' && this.source && Date.now() - this.heard > 45_000) this.open()
    }, 5000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.close()
      else this.fresh()
    })
    addEventListener('online', () => this.fresh())
  }

  // What failed before says nothing about now.
  private fresh() {
    this.wait = 500
    this.patience = 4000
    this.open()
  }

  follow(chat: string | undefined, from = 0) {
    this.chat = chat
    this.from = from
    this.open()
  }

  close() {
    this.turn++
    clearTimeout(this.retry)
    clearTimeout(this.stuck)
    this.source?.close()
    this.source = undefined
  }

  open() {
    this.close()
    this.heard = Date.now()
    const chat = this.chat
    const source = new EventSource(chat ? `/api/events?chat=${chat}&from=${this.from}` : '/api/events')
    this.source = source
    // Without this, one sent into a network that was still asleep hangs silently.
    this.stuck = window.setTimeout(() => {
      this.patience = Math.min(this.patience * 2, 16_000)
      this.on.online(false)
      this.open()
    }, this.patience)
    source.addEventListener('open', () => {
      if (this.source !== source) return
      clearTimeout(this.stuck)
      this.patience = 4000
      this.heard = Date.now()
    })
    const listen = (name: string, act: (data: any) => void) =>
      source.addEventListener(name, e => {
        if (this.source !== source) return
        this.heard = Date.now()
        act(JSON.parse((e as MessageEvent<string>).data))
      })
    listen('beat', () => undefined)
    listen('chats', data => {
      this.wait = 500
      this.on.online(true)
      this.on.chats(data)
    })
    listen('append', (data: Append) => {
      if (data.chat !== this.chat || data.end <= this.from) return
      this.from = data.end
      this.on.append(data)
    })
    listen('run', (data: RunChange) => data.chat === this.chat && this.on.run(data))
    listen('delta', (data: Delta) => data.chat === this.chat && this.on.delta(data))
    listen('reset', data => this.on.reset(data.chat))
    source.onerror = () => {
      if (this.source !== source) return
      this.close()
      this.on.online(false)
      this.retry = window.setTimeout(() => void this.again(), this.wait)
      this.wait = Math.min(this.wait * 2, 8000)
    }
  }

  private async again() {
    const turn = this.turn
    try {
      await checkPaired()
    } catch (e) {
      if (turn === this.turn && e instanceof ApiError && e.status === 401) {
        this.on.unpaired()
        return
      }
    }
    if (turn === this.turn && document.visibilityState === 'visible') this.open()
  }
}

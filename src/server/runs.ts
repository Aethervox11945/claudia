import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { createSdkMcpServer, forkSession, query, tool } from '@anthropic-ai/claude-agent-sdk'
import type { Options, PermissionMode, PermissionResult, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'

import { EFFORTS } from '../shared/types'
import type { Approval, Ask, ChatState, Choice, Effort, Model, Outgoing, Partial, Plan, RunView, Sent, Tokens } from '../shared/types'
import { Approvals } from './approvals'
import { forThisRun, toAsk } from './asks'
import { configDir, markLeftOver, readRunning } from './chats'
import type { ChatIndex, FreshChat, PhoneRuns } from './chats'
import { closeSession } from './close'
import type { Closed } from './close'
import type { Json } from './parse'
import { lastSettings } from './transcript'
import { Uploads } from './uploads'
import { countTokens, toPlan } from './usage'
import type { Upload } from './uploads'

// Why a request can't be done, in words for the phone.
export class RunRefusal extends Error {}

const MODELS_FOR = 10 * 60_000
const PLAN_FOR = 30_000
const TOKENS_FOR = 5 * 60_000
const PROBLEMS: { [result in Closed]?: string } = {
  self: 'Claudia itself was started from this chat, so closing it would cut you off. Start Claudia in its own terminal first.',
  failed: "Couldn't close this chat on your PC. Close it there instead.",
}
const MODES: Record<Approval, PermissionMode> = { ask: 'default', edits: 'acceptEdits', auto: 'auto' }
const STOP_GRACE = 6000
const SKIP_WAIT = 3000
const WATCH_EVERY = 1000
export const MAX_STARTED = 5

type Open = { ask: Ask; name: string; input: Json; answer: (result: PermissionResult) => void; updates: ReturnType<typeof forThisRun> }

type Queued = Sent & { content: Awaited<ReturnType<Uploads['toContent']>> }

type Run = {
  ready: Promise<void>
  messages: Queued[]
  partials: (Partial & { doneAt?: number })[]
  asks: Map<string, Open>
  // Calls allowed again for this run, where Claude Code has no rule for them.
  allowed: Set<string>
  query?: Query
  pid?: number
  // Hands Claude the next message, or `undefined` to end the run.
  feed?: (message: Queued | undefined) => void
  isEnding: boolean
  isStopping: boolean
  // The current message is being cut short, for the one after it.
  isSkipping: boolean
  // Only planning, until the plan is approved.
  isPlanning: boolean
  // How many sessions Claude has started from it.
  started: number
  // Claude Code took the current message.
  isTaken: boolean
  error?: string
}

export type RunEvents = {
  changed(chat: string): void
  delta(chat: string, key: string, text: string): void
  // Everything the transcript has must be out before the run's own view goes.
  ending(chat: string): Promise<void>
}

// A clean environment: nothing from a Claude session this helper may have been
// started in, and no API key that would be billed instead of the subscription.
export function claudeEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC)/i.test(key)) env[key] = value
  if (process.env.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR

  return env
}

// Only whether there is a login. The tokens go nowhere.
export function isSignedIn(): boolean {
  try {
    const login = JSON.parse(readFileSync(join(configDir(), '.credentials.json'), 'utf8')).claudeAiOauth
    return typeof login?.refreshToken === 'string' || typeof login?.accessToken === 'string'
  } catch {
    return false
  }
}

// Changes with the account.
function loginAt() {
  try {
    return statSync(join(configDir(), '.credentials.json')).mtimeMs
  } catch {
    // Signed in some other way.
    return 0
  }
}

export class Runs implements PhoneRuns {
  private runs = new Map<string, Run>()
  readonly fresh = new Map<string, FreshChat>()
  private failed = new Map<string, { error: string; unsent: string[] }>()
  private pids = new Set<number>()
  // Messages already taken, so a retry over a bad line can't send one twice.
  private taken = new Set<string>()
  // Claude Code processes that haven't ended yet.
  private alive = new Set<number>()
  private isSwitching = false
  // Side chats, by the message each began with.
  private sides = new Map<string, Promise<string>>()
  private closing = new Map<string, Promise<void>>()
  private watch: NodeJS.Timeout | undefined
  private known: { login: number; at: number; models: Promise<Model[]> } | undefined
  private knownPlan: { login: number; at: number; plan: Promise<Plan> } | undefined
  private counted: { at: number; tokens: Promise<Tokens> } | undefined
  events: RunEvents | undefined
  private readonly approvals: Approvals

  constructor(
    private readonly index: ChatIndex,
    private readonly env: () => Record<string, string | undefined> = claudeEnv,
    private readonly hasLogin: () => boolean = isSignedIn,
    readonly uploads = new Uploads(join(configDir(), 'claudia', 'uploads')),
  ) {
    index.phone = this
    this.approvals = new Approvals(join(dirname(uploads.dir), 'approvals.json'))
  }

  get approval() {
    return this.approvals.mode
  }

  // Holds for what runs already, too, from its next action on.
  async setApproval(mode: Approval) {
    this.approvals.set(mode)
    // One that plans gets it when its plan is approved.
    await Promise.all([...this.runs.values()].filter(run => run.query && !run.isPlanning && !run.isEnding && !run.isStopping).map(run => run.query!.setPermissionMode(MODES[mode]).catch(() => undefined)))
  }

  get isBusy() {
    return this.runs.size > 0
  }

  // Changes the login while no run uses it, and holds new ones until it is done.
  async whileIdle(change: () => Promise<void>) {
    if (this.isSwitching) throw new RunRefusal('Accounts are already being switched.')
    if (this.isBusy) throw new RunRefusal('A message from your phone is still running. Switch when it has finished, or stop it first.')
    this.isSwitching = true
    try {
      // One that is just ending may still renew its login.
      for (let i = 0; this.alive.size > 0; i++) {
        if (i === 100) throw new RunRefusal('Claude Code is still closing. Try again in a moment.')
        await new Promise(done => setTimeout(done, 50))
      }
      await change()
    } finally {
      this.isSwitching = false
    }
  }

  isOurs(pid: number) {
    return this.pids.has(pid)
  }

  stateOf(id: string): ChatState | undefined {
    const run = this.runs.get(id)
    return run && (run.asks.size > 0 ? 'waiting' : 'working')
  }

  view(id: string): RunView | null {
    const run = this.runs.get(id)
    if (!run) {
      const failed = this.failed.get(id)
      return failed ? { state: 'failed', messages: [], partials: [], asks: [], ...failed } : null
    }
    // By now the transcript has shown these.
    run.partials = run.partials.filter(p => p.doneAt === undefined || Date.now() - p.doneAt < 3000)

    return {
      state: run.isStopping ? 'stopping' : run.asks.size > 0 ? 'waiting' : 'working',
      messages: run.messages.map(({ id, text, files, isHeld }) => ({ id, text, files, isHeld })),
      partials: run.partials.map(({ key, id, text }) => ({ key, id, text })),
      asks: [...run.asks.values()].map(a => a.ask),
      unsent: [],
    }
  }

  // Starts a chat, under an id the phone chose: sent again, it is still one.
  async begin(chat: string, folder: string, message: Outgoing): Promise<void> {
    await this.index.refresh()
    if (!this.fresh.has(chat)) {
      if (this.index.pathOf(chat)) return
      const known = this.index.folders().find(f => f.path === folder)
      if (!known) throw new RunRefusal('That folder is no longer on the PC, or no chat has used it yet.')
      this.fresh.set(chat, { path: known.path, title: message.text.replace(/\s+/g, ' ').trim().slice(0, 120), at: Date.now() })
    }
    try {
      await this.send(chat, message)
    } catch (e) {
      if (!this.runs.has(chat)) this.fresh.delete(chat)
      throw e
    }
  }

  async send(chat: string, outgoing: Outgoing): Promise<void> {
    const { id, text, model, effort } = outgoing
    if (this.taken.has(id)) return
    if (this.isSwitching) throw new RunRefusal('Accounts are being switched. Send it again in a moment.')
    const pick = async () => {
      const uploads: Upload[] = []
      for (const file of outgoing.files ?? []) {
        const upload = await this.uploads.get(file)
        if (!upload) throw new RunRefusal('A file you attached is no longer on the PC. Attach it again.')
        uploads.push(upload)
      }
      return { id, text, files: uploads.map(u => u.name), isHeld: false, content: await this.uploads.toContent(text, uploads) } satisfies Queued
    }
    return this.sendWhole(chat, id, pick, model, effort)
  }

  // A copy of a chat, nested under it, that goes on by itself with a message.
  async side(chat: string, message: Outgoing): Promise<string> {
    let made = this.sides.get(message.id)
    if (!made) {
      const path = this.index.get(chat)?.path
      if (!this.index.pathOf(chat)) throw new RunRefusal('This chat has only just begun. Try again in a moment.')
      if (!path || !existsSync(path)) throw new RunRefusal(`The folder ${path || 'of this chat'} is no longer on the PC.`)
      if (!this.hasLogin()) throw new RunRefusal("Claude Code isn't signed in on your PC.")
      if (this.isSwitching) throw new RunRefusal('Accounts are being switched. Send it again in a moment.')
      made = forkSession(chat, { title: message.text.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Side chat' }).then(async ({ sessionId }) => {
        this.index.started.add(sessionId, chat)
        await this.index.refresh()
        return sessionId
      })
      this.sides.set(message.id, made)
      made.catch(() => this.sides.delete(message.id))
    }
    const id = await made
    await this.send(id, message)

    return id
  }

  private async sendWhole(chat: string, id: string, pick: () => Promise<Queued>, model?: string, effort?: Effort): Promise<void> {
    const current = this.runs.get(chat)
    if (current) {
      // The same message again, while the first try is still being checked.
      if (current.messages.some(m => m.id === id)) return current.ready
      await current.ready
      if (this.taken.has(id)) return
      if (model !== undefined || effort !== undefined) throw new RunRefusal('Claude is still working. Change the model or effort when it has finished.')
      const message = await pick()
      // Another try of the same one may have been quicker.
      if (this.taken.has(id)) return
      if (this.runs.get(chat) !== current || current.isStopping) throw new RunRefusal('The last run was just ending. Send it again.')
      this.take(id)
      message.isHeld = true
      current.messages.push(message)
      this.events?.changed(chat)
      return
    }

    let settle!: { ok: () => void; no: (e: Error) => void }
    const run: Run = {
      ready: new Promise((ok, no) => (settle = { ok, no })),
      messages: [], partials: [], asks: new Map(), allowed: new Set(),
      isEnding: false, isStopping: false, isSkipping: false, isTaken: false, isPlanning: false, started: 0,
    }
    run.ready.catch(() => undefined)
    // Holds the chat before the first wait, so two sends can't both start one.
    this.runs.set(chat, run)
    try {
      const { cwd, path } = await this.check(chat)
      run.messages.push(await pick())
      const last = path === undefined ? undefined : await lastSettings(path)
      const settings = await this.choose(last ?? this.fresh.get(chat)?.like, model, effort)
      if (run.isStopping) throw new RunRefusal('Stopped before it was sent.')
      this.failed.delete(chat)
      this.start(chat, run, cwd, last !== undefined, settings)
      this.take(id)
      settle.ok()
    } catch (e) {
      this.runs.delete(chat)
      settle.no(e as Error)
      this.events?.changed(chat)
      throw e
    }
    this.events?.changed(chat)
  }

  // How it runs: as chosen on the phone, and otherwise as before.
  private async choose(last: { model?: string; effort?: string; mode?: string } | undefined, model?: string, effort?: Effort) {
    const before = EFFORTS.find(e => e === last?.effort)
    if (model === undefined) return { model: last?.model, effort: effort ?? before, mode: last?.mode }
    const chosen = (await this.models()).find(m => m.value === model)
    if (!chosen) throw new RunRefusal("This account can't use that model any more. Choose another one.")
    if (effort !== undefined && !chosen.efforts.includes(effort)) throw new RunRefusal(`${chosen.name} doesn't have that effort level.`)

    return { model, effort: effort ?? (before && chosen.efforts.includes(before) ? before : undefined), mode: last?.mode }
  }

  // What the account in use may run, as Claude Code itself lists it. This asks
  // Claude nothing.
  models(): Promise<Model[]> {
    if (this.isSwitching) return Promise.reject(new RunRefusal('Accounts are being switched. Try again in a moment.'))
    if (!this.hasLogin()) return Promise.reject(new RunRefusal("Claude Code isn't signed in on your PC."))
    const login = loginAt()
    if (!this.known || this.known.login !== login || Date.now() - this.known.at > MODELS_FOR) {
      const models = this.askModels()
      const known = { login, at: Date.now(), models }
      this.known = known
      models.catch(() => {
        if (this.known === known) this.known = undefined
      })
    }

    return this.known.models
  }

  // What is left of the plan. Claude Code asks Anthropic; no message is sent.
  plan(): Promise<Plan> {
    if (this.isSwitching) return Promise.reject(new RunRefusal('Accounts are being switched. Try again in a moment.'))
    if (!this.hasLogin()) return Promise.reject(new RunRefusal("Claude Code isn't signed in on your PC."))
    const login = loginAt()
    if (!this.knownPlan || this.knownPlan.login !== login || Date.now() - this.knownPlan.at > PLAN_FOR) {
      const plan = this.askClaudeCode(q => q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }).then(toPlan), "Claude Code didn't tell its limits. Try again.")
      const known = { login, at: Date.now(), plan }
      this.knownPlan = known
      plan.catch(() => {
        if (this.knownPlan === known) this.knownPlan = undefined
      })
    }

    return this.knownPlan.plan
  }

  tokens(): Promise<Tokens> {
    if (!this.counted || Date.now() - this.counted.at > TOKENS_FOR) {
      const counted = { at: Date.now(), tokens: countTokens() }
      this.counted = counted
      counted.tokens.catch(() => {
        if (this.counted === counted) this.counted = undefined
      })
    }

    return this.counted.tokens
  }

  private async askModels(): Promise<Model[]> {
    const found = await this.askClaudeCode(q => q.supportedModels(), "Claude Code didn't list its models. Try again.")
    const models = found.map(m => {
      // "Opus 5.6 · For complex work · $4/$20 per Mtok"
      const [first = '', second] = m.description.split(' · ')
      const isNamed = second !== undefined && first.startsWith(m.displayName)
      return { value: m.value, id: m.resolvedModel, name: isNamed ? first : m.displayName, about: isNamed ? second : first, efforts: m.supportsEffort ? EFFORTS.filter(e => m.supportedEffortLevels?.includes(e)) : [] }
    })
    // "Default" says nothing when the same model has a row of its own.
    return models.filter(m => m.value !== 'default' || !models.some(o => o !== m && o.id === m.id))
  }

  // Starts Claude Code for a question to itself, not to Claude.
  private async askClaudeCode<T>(what: (q: Query) => Promise<T>, tooLate: string): Promise<T> {
    let end!: () => void
    const ended = new Promise<void>(done => (end = done))
    async function* nothing(): AsyncGenerator<SDKUserMessage> {
      await ended
    }
    const asking = query({
      prompt: nothing(),
      options: { cwd: homedir(), env: this.env(), persistSession: false, settingSources: [], strictMcpConfig: true, spawnClaudeCodeProcess: o => this.spawn(o) },
    })
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new RunRefusal(tooLate)), 15_000)))
      return await Promise.race([what(asking), late])
    } finally {
      clearTimeout(timer)
      end()
      asking.close()
    }
  }

  private spawn(o: Parameters<NonNullable<Options['spawnClaudeCodeProcess']>>[0]) {
    const child = spawn(o.command, o.args, { cwd: o.cwd, env: o.env as NodeJS.ProcessEnv, signal: o.signal, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    const { pid } = child
    if (pid !== undefined) {
      this.pids.add(pid)
      this.alive.add(pid)
      child.once('exit', () => this.alive.delete(pid))
      // Its session record can outlive it by a moment.
      child.once('exit', () => setTimeout(() => this.pids.delete(pid), 3000).unref())
    }

    return child
  }

  // Those taken back before their turn came.
  private readonly unsent = new Set<string>()

  private take(id: string) {
    this.taken.add(id)
    if (this.taken.size > 1000) this.taken.delete(this.taken.values().next().value!)
  }

  private async sessionsOnPc(chat: string) {
    return (await readRunning()).filter(r => r.sessionId === chat && !this.pids.has(r.pid))
  }

  // Closes the chat on the PC, so that the phone may go on with it.
  takeOver(chat: string, isBusyOk: boolean): Promise<void> {
    const current = this.closing.get(chat)
    if (current) return current
    const closing = this.closeOnPc(chat, isBusyOk).finally(() => {
      this.closing.delete(chat)
      this.events?.changed(chat)
    })
    this.closing.set(chat, closing)

    return closing
  }

  private async closeOnPc(chat: string, isBusyOk: boolean) {
    const sessions = await this.sessionsOnPc(chat)
    // It may have started on something since the phone asked.
    if (!isBusyOk && sessions.some(r => r.status === 'busy' || r.status === 'waiting')) {
      throw new RunRefusal('Claude has started working on your PC. Look again before you stop it.')
    }
    for (const session of sessions) {
      const result = await closeSession(session)
      if (result === 'other') markLeftOver(session)
      const problem = PROBLEMS[result]
      if (problem) throw new RunRefusal(problem)
    }
    if ((await this.sessionsOnPc(chat)).length > 0) throw new RunRefusal('This chat was opened again on your PC.')
    // Nothing of an earlier phone run is left to say about it.
    this.failed.delete(chat)
  }

  // No `path` means that the chat is still to be made.
  private async check(chat: string): Promise<{ cwd: string; path?: string }> {
    // It may have been written down since.
    if (this.fresh.has(chat)) await this.index.refresh()
    const isFresh = this.fresh.has(chat)
    const path = isFresh ? undefined : this.index.pathOf(chat)
    const known = this.index.get(chat) ?? this.fresh.get(chat)
    if ((!path && !isFresh) || !known) throw new RunRefusal('This chat is no longer on the PC.')
    if ((await this.sessionsOnPc(chat)).length > 0) throw new RunRefusal('This chat is open on your PC. Take it over to go on from here.')
    if (!known.path || !existsSync(known.path)) throw new RunRefusal(`The folder ${known.path || 'of this chat'} is no longer on the PC.`)
    if (!this.hasLogin()) throw new RunRefusal("Claude Code isn't signed in on your PC. In Claude Account Switcher, choose Add account for the CLI.")

    return { cwd: known.path, path }
  }

  private start(chat: string, run: Run, cwd: string, isKnown: boolean, { model, effort, mode }: { model?: string; effort?: Effort; mode?: string }) {
    const first = run.messages[0]!
    run.isPlanning = mode === 'plan'
    const { name } = this.fresh.get(chat) ?? {}
    async function* prompts(): AsyncGenerator<SDKUserMessage> {
      let next: Queued | undefined = first
      while (next) {
        yield { type: 'user', uuid: next.id, message: { role: 'user', content: next.content }, parent_tool_use_id: null } as SDKUserMessage
        next = await new Promise<Queued | undefined>(feed => (run.feed = feed))
      }
    }
    run.query = query({
      prompt: prompts(),
      options: {
        cwd,
        ...(isKnown ? { resume: chat } : { sessionId: chat, ...(name ? { title: name } : {}) }),
        env: this.env(),
        includePartialMessages: true,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        settingSources: ['user', 'project', 'local'],
        // A chat left in plan mode stays there. Any other goes by what was chosen
        // on the phone: what was fine to leave unasked at the PC may not be from afar.
        permissionMode: run.isPlanning ? 'plan' : MODES[this.approval],
        askWhenAutoModeCannotCheck: true,
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        // One started this way starts no more of them, so they can't multiply.
        ...(this.index.started.of(chat) ? {} : { mcpServers: { phone: this.starter(chat, run, cwd, { model, effort }) } }),
        canUseTool: (name, input, about) => this.ask(chat, run, name, input, about),
        spawnClaudeCodeProcess: o => {
          const child = this.spawn(o)
          run.pid = child.pid
          return child
        },
      },
    })
    this.watch ??= setInterval(() => void this.lookForPc(), WATCH_EVERY)
    void this.follow(chat, run)
  }

  // Lets Claude start a session of its own beside this one, as it can in the
  // Claude app. The phone is asked first, like for anything else.
  private starter(chat: string, run: Run, cwd: string, like: { model?: string; effort?: Effort }) {
    const say = (text: string, isError = false) => ({ content: [{ type: 'text' as const, text }], isError })
    const start = tool(
      'start_session',
      'Start a separate Claude Code session in this folder. It shows up nested under this chat on the phone of the user, who can open it and talk to it. Use it when the user asks for separate or parallel work, or for a task that stands on its own. It knows nothing of this conversation and nothing comes back here, so the prompt must be complete. It works in the same folder: never let two sessions change the same files.',
      { title: z.string().min(1).max(80).describe('A short name for the task'), prompt: z.string().min(1).max(50_000).describe('The whole task: what to do, where, and what done looks like') },
      async ({ title, prompt }) => {
        if (run.isStopping || run.isEnding) return say('This chat is being stopped.', true)
        if (run.isPlanning) return say('Not while planning. Go on once the plan is approved.', true)
        if (run.started >= MAX_STARTED) return say(`No more than ${MAX_STARTED} sessions can be started at a time. Do the rest here.`, true)
        run.started++
        const id = randomUUID()
        const name = title.replace(/\s+/g, ' ').trim() || 'New session'
        this.index.started.add(id, chat)
        this.fresh.set(id, { path: cwd, title: name, name, at: Date.now(), like })
        try {
          const message = randomUUID()
          await this.sendWhole(id, message, async () => ({ id: message, text: prompt, files: [], isHeld: false, content: await this.uploads.toContent(prompt, []) }))
        } catch (e) {
          run.started--
          this.fresh.delete(id)
          this.index.started.remove(id)
          return say(`Not started: ${(e as Error).message}`, true)
        }
        return say(`Started "${name}" as session ${id}. The user sees it under this chat.`)
      },
    )

    return createSdkMcpServer({ name: 'phone', tools: [start], alwaysLoad: true })
  }

  private async follow(chat: string, run: Run) {
    let turn = 0
    try {
      for await (const m of run.query!) {
        if (m.type === 'stream_event' && m.parent_tool_use_id === null) {
          const e = m.event
          if (e.type === 'message_start') turn++
          else if (e.type === 'content_block_start' && e.content_block.type === 'text') run.partials.push({ key: `${turn}.${e.index}`, text: '' })
          else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
            const key = `${turn}.${e.index}`
            const partial = run.partials.findLast(p => p.key === key)
            if (partial) {
              partial.text += e.delta.text
              this.events?.delta(chat, key, e.delta.text)
            }
          }
          run.isTaken = true
        } else if (m.type === 'assistant' && m.parent_tool_use_id === null) {
          run.isTaken = true
          if (m.message.content.some(b => b.type === 'tool_use' && b.name === 'EnterPlanMode')) run.isPlanning = true
          const isText = m.message.content.some(b => b.type === 'text')
          const partial = isText ? run.partials.find(p => p.id === undefined) : undefined
          if (partial) {
            partial.id = m.uuid
            partial.doneAt = Date.now()
            this.events?.changed(chat)
          }
        } else if (m.type === 'result') {
          if (m.subtype !== 'success' && !run.isStopping && !run.isSkipping) run.error = `Claude stopped: ${m.errors?.join(' ') || m.subtype.replace(/_/g, ' ')}`
          run.partials = run.partials.filter(p => p.id !== undefined)
          run.isSkipping = false
          run.messages.shift()
          const next = run.isStopping || run.error ? undefined : run.messages[0]
          if (next) {
            next.isHeld = false
            run.isTaken = false
            this.events?.changed(chat)
          } else run.isEnding = true
          run.feed?.(next)
        }
      }
    } catch (e) {
      // Being stopped also ends Claude Code with an error.
      if (!run.isStopping && !run.isEnding) run.error ??= `Claude Code stopped unexpectedly. ${(e as Error).message}`
    }
    this.closeAsks(run)
    await this.events?.ending(chat).catch(() => undefined)
    this.runs.delete(chat)
    if (this.runs.size === 0) {
      clearInterval(this.watch)
      this.watch = undefined
    }
    // The current message is in the transcript once Claude Code took it.
    const left = run.messages.filter((_, i) => i > 0 || !run.isTaken || run.isEnding)
    if (run.isEnding && !run.isStopping && !run.error && left.length > 0) {
      // They came in while the run was closing: a new one takes them.
      for (const m of left) this.taken.delete(m.id)
      try {
        for (const m of left) await this.sendWhole(chat, m.id, async () => ({ ...m, isHeld: false }))
      } catch (e) {
        this.fail(chat, (e as Error).message, left)
      }
      return
    }
    if (run.error || (run.isStopping && left.length > 0)) this.fail(chat, run.error ?? '', left)
    else this.events?.changed(chat)
  }

  private fail(chat: string, error: string, unsent: Sent[]) {
    this.failed.set(chat, { error, unsent: unsent.map(m => m.id) })
    this.events?.changed(chat)
  }

  private ask(chat: string, run: Run, name: string, input: Json, about: Parameters<typeof toAsk>[2] & { signal: AbortSignal }): Promise<PermissionResult> {
    if (run.isStopping || run.isSkipping) return Promise.resolve({ behavior: 'deny', message: 'Stopped by the user.', interrupt: true })
    if ((run.allowed.has(sameCall(name, input)) && !about.autoModeUnchecked) || (name === 'Read' && this.uploads.has(input.file_path))) return Promise.resolve({ behavior: 'allow', updatedInput: input })

    return new Promise(done => {
      const ask = toAsk(name, input, about)
      const answer = (result: PermissionResult) => {
        if (!run.asks.delete(ask.id)) return
        done(result)
        this.events?.changed(chat)
      }
      run.asks.set(ask.id, { ask, name, input, answer, updates: forThisRun(about.suggestions) })
      about.signal.addEventListener('abort', () => answer({ behavior: 'deny', message: 'No longer needed.' }), { once: true })
      this.events?.changed(chat)
    })
  }

  answer(chat: string, askId: string, choice: Choice, note: string, answers: Record<string, unknown>) {
    const run = this.runs.get(chat)
    const open = run?.asks.get(askId)
    if (!run || !open) throw new RunRefusal('That was already answered.')
    const { ask, name, input } = open
    if (choice === 'deny') {
      const why = note.trim()
      open.answer({
        behavior: 'deny',
        message:
          ask.kind === 'plan'
            ? `The user wants to keep planning.${why ? ` They said: ${why}` : ' Ask what they would like to change.'}`
            : ask.kind === 'question'
              ? `The user chose not to answer.${why ? ` They said: ${why}` : ''}`
              : `The user did not allow this.${why ? ` They said: ${why}` : " Don't try to get it done another way. Go on without it, or ask what to do instead."}`,
      })
    } else if (ask.kind === 'question') {
      const given: Record<string, string> = {}
      for (const { question } of ask.questions) {
        const text = answers[question]
        if (typeof text !== 'string' || text.trim() === '') throw new RunRefusal('Answer every question first.')
        given[question] = text.trim()
      }
      open.answer({ behavior: 'allow', updatedInput: { ...input, answers: given } })
    } else if (choice === 'run' && ask.kind === 'tool') {
      if (ask.scope === undefined) throw new RunRefusal('This can only be allowed one time.')
      if (open.updates.length === 0) run.allowed.add(sameCall(name, input))
      open.answer({ behavior: 'allow', updatedInput: input, ...(open.updates.length > 0 ? { updatedPermissions: open.updates } : {}) })
    } else if (ask.kind === 'plan') {
      run.isPlanning = false
      open.answer({ behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: MODES[this.approval], destination: 'session' }] })
    } else {
      open.answer({ behavior: 'allow', updatedInput: input })
    }
  }

  // Takes back a message that still waits. Asked twice over a bad line, it is
  // still taken back.
  unsend(chat: string, id: string) {
    if (this.unsent.has(id)) return
    const run = this.runs.get(chat)
    if (!run?.messages.some(m => m.id === id && m.isHeld)) throw new RunRefusal('Too late: Claude already has this message.')
    run.messages = run.messages.filter(m => m.id !== id)
    this.unsent.add(id)
    this.events?.changed(chat)
  }

  // Cuts short what Claude is doing, and goes on with a message that waits.
  async sendNow(chat: string, id: string) {
    const run = this.runs.get(chat)
    const message = run?.messages.find(m => m.id === id)
    // Its turn may have come while the phone asked.
    if (!run || !message?.isHeld || run.isStopping || run.isEnding) return
    const [current, ...rest] = run.messages
    run.messages = [current!, message, ...rest.filter(m => m !== message)]
    this.events?.changed(chat)
    if (run.isSkipping) return
    run.isSkipping = true
    // Claude Code can't stop what it hasn't begun.
    for (const end = Date.now() + SKIP_WAIT; !run.isTaken && Date.now() < end; ) await new Promise(done => setTimeout(done, 25))
    if (this.runs.get(chat) !== run || !run.isSkipping || run.isStopping) return
    this.closeAsks(run)
    await run.query?.interrupt().catch(() => undefined)
  }

  async stop(chat: string, why?: string) {
    const run = this.runs.get(chat)
    if (!run || run.isStopping) return
    run.isStopping = true
    if (why) run.error = why
    this.events?.changed(chat)
    const force = setTimeout(() => run.query?.close(), STOP_GRACE)
    void run.query?.interrupt().catch(() => run.query?.close())
    this.closeAsks(run)
    run.feed?.(undefined)
    await Promise.race([
      new Promise<void>(done => {
        const look = setInterval(() => {
          if (this.runs.get(chat) !== run) (clearInterval(look), done())
        }, 50)
        look.unref()
      }),
      new Promise<void>(done => setTimeout(done, STOP_GRACE + 3000).unref()),
    ])
    clearTimeout(force)
  }

  private closeAsks(run: Run) {
    for (const open of [...run.asks.values()]) open.answer({ behavior: 'deny', message: 'Stopped by the user.', interrupt: true })
  }

  // Two writers would tangle the chat, so the PC wins.
  private async lookForPc() {
    const running = await readRunning()
    for (const [chat, run] of this.runs) {
      if (!run.isStopping && running.some(r => r.sessionId === chat && !this.pids.has(r.pid))) {
        void this.stop(chat, 'This chat was opened on your PC, so the phone stopped.')
      }
    }
  }

  close() {
    for (const run of this.runs.values()) {
      run.isStopping = true
      run.query?.close()
    }
  }
}

const sameCall = (name: string, input: Json) => JSON.stringify([name, input])

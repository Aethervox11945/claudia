import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import type { Account } from '../shared/types'
import { configDir } from './chats'
import type { Json } from './parse'

// The same files, in the same shapes, as hooks/accounts.ts and the Windows app,
// so all three share one store. Only the CLI's login is switched here: the
// desktop app's needs the app itself to restart.

// Why nothing was changed, in words for the phone. Never holds a file's content.
export class AccountError extends Error {}

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UNIDENTIFIED = /^unidentified-\d+$/
const PROFILE_URL = 'https://api.anthropic.com/api/oauth/profile'

type Identity = { uuid: string; email?: string; orgName?: string }
// Asks Anthropic whose a login is. Only that one address ever gets the token.
export type AskProfile = (accessToken: string) => Promise<Identity | undefined>

const askAnthropic: AskProfile = async token => {
  try {
    const answer = await fetch(PROFILE_URL, { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(6000) })
    if (!answer.ok) return undefined
    const profile = (await answer.json()) as Json
    const uuid = profile.account?.uuid

    return typeof uuid === 'string' && ACCOUNT_ID.test(uuid) ? { uuid, email: text(profile.account.email), orgName: text(profile.organization?.name) } : undefined
  } catch {
    return undefined
  }
}

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined)
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const isId = (id: string) => ACCOUNT_ID.test(id) || UNIDENTIFIED.test(id)

function pause(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function parse(raw: string): Json | undefined {
  try {
    const value = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return isObject(value) ? value : undefined
  } catch {
    return undefined
  }
}

function readObject(path: string): Json | undefined {
  try {
    return parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

// Written beside the target and moved over it, so a crash can't leave half a file.
function writeObject(path: string, value: Json, isStill: () => boolean = () => true): boolean {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flush: true })
    for (let tries = 0; ; tries++) {
      if (!isStill()) return false
      try {
        renameSync(temporary, path)
        return true
      } catch (e) {
        // Someone is reading it this very moment.
        if (tries >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
        pause(15)
      }
    }
  } finally {
    rmSync(temporary, { force: true })
  }
}

// Changes one key of a file that Claude Code also writes. Starts over when the
// file changed meanwhile, and leaves one alone that it can't read: all the rest
// of it, such as the MCP servers' tokens, has to stay.
function setKey(path: string, key: string, value: unknown) {
  for (let tries = 0; tries < 20; tries++) {
    const read = () => (existsSync(path) ? readFileSync(path, 'utf8') : undefined)
    const raw = read()
    const before = raw === undefined ? {} : parse(raw)
    if (before) {
      const next = { ...before }
      if (value === undefined) delete next[key]
      else next[key] = value
      if (writeObject(path, next, () => read() === raw)) return
    }
    pause(25)
  }
  throw new Error('unreadable')
}

export class Accounts {
  // Whose a login is, once Anthropic has said so.
  private asked = new Map<string, Identity>()

  constructor(private readonly askProfile: AskProfile = askAnthropic) {}

  private get store() {
    return join(configDir(), 'account-switcher')
  }
  private get credentials() {
    return join(configDir(), '.credentials.json')
  }
  private get globalConfig() {
    return process.env.CLAUDE_CONFIG_DIR ? join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : join(homedir(), '.claude.json')
  }
  private saved(id: string) {
    return join(this.store, 'cli', `${id}.json`)
  }
  private savedIds() {
    try {
      return readdirSync(join(this.store, 'cli')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(isId)
    } catch {
      return []
    }
  }

  private live(): Json | undefined {
    const tokens = readObject(this.credentials)?.claudeAiOauth
    return isObject(tokens) && (text(tokens.refreshToken) || text(tokens.accessToken)) ? tokens : undefined
  }

  private async identify(tokens: Json): Promise<Identity | undefined> {
    const refresh = text(tokens.refreshToken)
    if (refresh) {
      for (const id of this.savedIds()) {
        if (!ACCOUNT_ID.test(id)) continue
        const saved = readObject(this.saved(id))
        if (saved?.claudeAiOauth?.refreshToken === refresh) return { uuid: id, email: text(saved.oauthAccount?.emailAddress) }
      }
    }
    // Newer Claude Code notes the account beside its tokens.
    if (ACCOUNT_ID.test(String(tokens.accountUuid))) {
      const profile = readObject(this.globalConfig)?.oauthAccount
      const isSame = profile?.accountUuid === tokens.accountUuid
      return { uuid: tokens.accountUuid, email: isSame ? text(profile.emailAddress) : undefined, orgName: isSame ? text(profile.organizationName) : undefined }
    }
    const access = text(tokens.accessToken)
    if (!access || !(Number(tokens.expiresAt) > Date.now() + 60_000)) return undefined
    const known = this.asked.get(access) ?? (await this.askProfile(access))
    if (known) this.asked.set(access, known)

    return known
  }

  // What the phone may know: names, never tokens.
  async list(): Promise<Account[]> {
    const live = this.live()
    const who = live && (await this.identify(live))
    const names = readObject(join(this.store, 'accounts.json'))?.accounts
    const accounts: Json = isObject(names) ? names : {}
    const labels = readObject(join(this.store, 'labels.json')) ?? {}
    const cli = new Set(this.savedIds())
    let desktop: string[] = []
    try {
      desktop = readdirSync(join(this.store, 'desktop')).filter(id => ACCOUNT_ID.test(id) && existsSync(join(this.store, 'desktop', id, 'auth.json')))
    } catch {
      // None saved.
    }
    const ids = new Set([...cli, ...desktop, ...Object.keys(accounts).filter(isId), ...(who ? [who.uuid] : [])])
    const rows = [...ids].map((id): Account => {
      const isCurrent = who?.uuid === id
      const tokens = isCurrent ? live : readObject(this.saved(id))?.claudeAiOauth
      const email = text(accounts[id]?.email) ?? (isCurrent ? who.email : undefined)
      const name = text(labels[id]) ?? email ?? (UNIDENTIFIED.test(id) ? 'Unidentified CLI login' : `Account ${id.slice(0, 8)}`)
      const expires = Number(tokens?.refreshTokenExpiresAt)

      return {
        id,
        name,
        email: name === email ? undefined : email,
        org: text(accounts[id]?.orgName) ?? (isCurrent ? who.orgName : undefined),
        plan: text(tokens?.subscriptionType),
        state: isCurrent ? 'current' : !isObject(tokens) ? 'app-only' : expires > 0 && expires < Date.now() ? 'expired' : 'saved',
      }
    })
    // Signed in, but nobody can say as whom.
    if (live && !who) rows.push({ id: 'unknown', name: 'Unidentified CLI login', plan: text(live.subscriptionType), state: 'current' })

    const rank = { current: 0, saved: 1, expired: 2, 'app-only': 3 }
    return rows.sort((a, b) => rank[a.state] - rank[b.state] || a.name.localeCompare(b.name))
  }

  private save(id: string, tokens: Json, who: Identity | undefined) {
    const profile = readObject(this.globalConfig)?.oauthAccount
    const saved = readObject(this.saved(id))?.oauthAccount
    const oauthAccount = profile?.accountUuid === id ? profile : (saved ?? (who ? { accountUuid: id, emailAddress: who.email, organizationName: who.orgName } : undefined))
    writeObject(this.saved(id), { claudeAiOauth: tokens, oauthAccount, savedAt: Date.now() })
  }

  private remember(who: Identity) {
    const path = join(this.store, 'accounts.json')
    const known = readObject(path)?.accounts?.[who.uuid]
    const email = who.email ?? text(known?.email)
    const orgName = who.orgName ?? text(known?.orgName)
    if (known && known.email === email && known.orgName === orgName) return
    const accounts = readObject(path)?.accounts
    setKey(path, 'accounts', { ...(isObject(accounts) ? accounts : {}), [who.uuid]: { email, orgName } })
  }

  async switchTo(id: string): Promise<void> {
    if (!isId(id)) throw new AccountError('No such account.')
    const target = readObject(this.saved(id))
    const next = target?.claudeAiOauth
    if (!isObject(next) || !(text(next.refreshToken) || text(next.accessToken))) throw new AccountError('No CLI login is saved for that account.')
    if (existsSync(this.credentials) && !readObject(this.credentials)) throw new AccountError("Couldn't read the login on your PC, so nothing was changed. Try again.")

    let live = this.live()
    const who = live && (await this.identify(live))
    // The saved copy of this one may be older than what is in use.
    if (who?.uuid === id) return
    // It may have been renewed while Anthropic was asked.
    live = this.live()
    try {
      if (live) {
        const same = who ? undefined : this.savedIds().find(s => UNIDENTIFIED.test(s) && readObject(this.saved(s))?.claudeAiOauth?.refreshToken === live!.refreshToken)
        if (same === id) return
        if (!same) this.save(who?.uuid ?? `unidentified-${Date.now()}`, live, who)
        if (who) this.remember(who)
      }
    } catch {
      throw new AccountError("Couldn't save the current login, so nothing was changed. Try again.")
    }

    try {
      setKey(this.credentials, 'claudeAiOauth', next)
      if (isObject(target?.oauthAccount) && existsSync(this.globalConfig)) setKey(this.globalConfig, 'oauthAccount', target.oauthAccount)
    } catch {
      try {
        if (this.live()?.refreshToken !== live?.refreshToken) setKey(this.credentials, 'claudeAiOauth', live)
      } catch {
        throw new AccountError("The switch stopped halfway. Both logins are saved: switch again, or use Claude Account Switcher on your PC.")
      }
      throw new AccountError("Couldn't write the login on your PC, so nothing was changed. Try again.")
    }
  }
}

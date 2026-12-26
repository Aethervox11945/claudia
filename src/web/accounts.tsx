import { useEffect, useState } from 'preact/hooks'
import type { Account } from '../shared/types'
import { ApiError, loadAccounts, switchAccount } from './api'
import { Devices } from './devices'
import { Notifications } from './notifications'

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
const NOTE = { expired: 'Expired. Sign in again on your PC.', 'app-only': 'Saved for the Claude app only' }

export function Accounts({ isRunning, isOnline, onUnpaired }: { isRunning: boolean; isOnline: boolean; onUnpaired: () => void }) {
  const [accounts, setAccounts] = useState<Account[]>()
  const [error, setError] = useState('')
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState<string>()

  const load = () => loadAccounts().then(a => (setAccounts(a), setError('')), e => setError(messageOf(e)))
  useEffect(() => {
    if (isOnline) void load()
  }, [isOnline])
  // It may have been switched on the PC meanwhile.
  useEffect(() => {
    const onShow = () => document.visibilityState === 'visible' && void load()
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [])

  const change = async ({ id, name }: Account) => {
    setBusy(id)
    setError('')
    setSaid('')
    try {
      await switchAccount(id)
      setAccounts(await loadAccounts())
      setSaid(`Now using ${name}.`)
    } catch (e) {
      setError(messageOf(e))
    }
    setBusy(undefined)
  }

  const isBlocked = isRunning || !isOnline || busy !== undefined
  return (
    <>
      <header class="top">
        <a class="back" href="#/" aria-label="Back to chats" onClick={e => { if (history.state?.inApp) { e.preventDefault(); history.back() } }}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 4-6 6 6 6" /></svg>
        </a>
        <div><h1 class="title">Accounts and devices</h1></div>
      </header>
      {!isOnline && <p class="offline" role="status">Can't reach your PC. Trying again.</p>}
      <main class="scroll accounts">
        <section>
          <h2>Claude accounts</h2>
          <p class="sub">Messages from your phone use this account, and so does Claude Code in a terminal on your PC. The Claude app keeps its own.</p>
          {!accounts && !error && <p class="sub late">Loading accounts</p>}
          {accounts?.length === 0 && <p>No saved logins yet. On your PC, open Claude Account Switcher and choose Add account.</p>}
          <ul>
            {accounts?.map(a => (
              <li key={a.id}>
                <div>
                  <p class="who">{a.name}</p>
                  {(a.email || a.org || a.plan) && <p class="sub">{[a.email, a.org, a.plan && `${a.plan[0]!.toUpperCase()}${a.plan.slice(1)} plan`].filter(Boolean).join(', ')}</p>}
                  {(a.state === 'expired' || a.state === 'app-only') && <p class="sub">{NOTE[a.state]}</p>}
                </div>
                {a.state === 'current' && <span class="needs">In use</span>}
                {a.state === 'saved' && <button class="button" disabled={isBlocked} aria-label={`Switch to ${a.name}`} onClick={() => void change(a)}>{busy === a.id ? 'Switching' : 'Switch'}</button>}
              </li>
            ))}
          </ul>
          {isRunning && <p role="status">A message from your phone is still running. You can switch when it has finished.</p>}
          <p role="status">{said}</p>
          <p class="error" aria-live="polite">{error}</p>
          {error && !accounts && <button class="button" onClick={() => void load()}>Try again</button>}
        </section>
        <Notifications isOnline={isOnline} />
        <Devices isOnline={isOnline} onUnpaired={onUnpaired} />
      </main>
    </>
  )
}

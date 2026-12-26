import { useEffect, useState } from 'preact/hooks'
import type { Account } from '../shared/types'
import { ApiError, loadAccounts, switchAccount } from './api'
import { Devices } from './devices'
import { buzz, canVibrate, isVibrating, setVibrating } from './native'
import { Notifications } from './notifications'
import { Loading, Offline, TopBar } from './ui'

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
const NOTE = { expired: 'Expired. Sign in again on your PC.', 'app-only': 'Saved for the Claude app only' }

function Vibration() {
  const [isOn, setOn] = useState(isVibrating)
  return (
    <section>
      <h2>Touch</h2>
      <div class="group">
        <button class="switch" role="switch" aria-checked={isOn} onClick={() => { setVibrating(!isOn); setOn(!isOn); buzz() }}>
          <span>Vibration<span class="sub">A short tick when you tap, and when Claude needs you or finishes</span></span><i aria-hidden="true" />
        </button>
      </div>
    </section>
  )
}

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
      <TopBar title="Settings" />
      {!isOnline && <Offline />}
      <main class="scroll settings">
        <section>
          <h2>Claude accounts</h2>
          <p class="sub">Messages from your phone use this account, and so does Claude Code in a terminal on your PC. The Claude app keeps its own.</p>
          {!accounts && !error && <Loading what="Loading accounts" />}
          {accounts?.length === 0 && <p>No saved logins yet. On your PC, open Claude Account Switcher and choose Add account.</p>}
          <ul class="group">
            {accounts?.map(a => (
              <li key={a.id}>
                <div>
                  <p class="who">{a.name}</p>
                  {(a.email || a.org || a.plan) && <p class="sub">{[a.email, a.org, a.plan && `${a.plan[0]!.toUpperCase()}${a.plan.slice(1)} plan`].filter(Boolean).join(', ')}</p>}
                  {(a.state === 'expired' || a.state === 'app-only') && <p class="sub">{NOTE[a.state]}</p>}
                </div>
                {a.state === 'current' && <span class="needs">In use</span>}
                {a.state === 'saved' && <button class="button small" disabled={isBlocked} aria-label={`Switch to ${a.name}`} onClick={() => void change(a)}>{busy === a.id ? 'Switching' : 'Switch'}</button>}
              </li>
            ))}
          </ul>
          {isRunning && <p role="status">A message from your phone is still running. You can switch when it has finished.</p>}
          <p role="status">{said}</p>
          <p class="error" aria-live="polite">{error}</p>
          {error && !accounts && <button class="button" onClick={() => void load()}>Try again</button>}
        </section>
        <Notifications isOnline={isOnline} />
        {canVibrate() && <Vibration />}
        <Devices isOnline={isOnline} onUnpaired={onUnpaired} />
      </main>
    </>
  )
}

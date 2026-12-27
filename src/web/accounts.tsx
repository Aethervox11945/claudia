import { useEffect, useState } from 'preact/hooks'
import type { Account } from '../shared/types'
import { ApiError, loadAccounts, switchAccount } from './api'
import { Devices } from './devices'
import { buzz, canVibrate, isVibrating, setVibrating } from './native'
import { InstallSetting } from './install'
import { Notifications } from './notifications'
import { useLook } from './look'
import { FONTS, SIZES, THEMES } from './theme'
import { Usage } from './usage'
import { Icon, Loading, Offline, TopBar } from './ui'

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
const NOTE = { expired: 'Expired. Sign in again on your PC.', 'app-only': 'Saved for the Claude app only' }

function Levels<T extends string>({ name, all, value, onPick }: { name: string; all: readonly (readonly [T, string])[]; value: T; onPick: (value: T) => void }) {
  return (
    <fieldset>
      <legend>{name}</legend>
      <div class="levels">{all.map(([v, label]) => <label key={v}><input type="radio" name={name} checked={v === value} onChange={() => onPick(v)} /><span>{label}</span></label>)}</div>
    </fieldset>
  )
}

function Appearance() {
  const [look, change] = useLook()
  return (
    <section>
      <h2>Appearance</h2>
      <p class="sub">On this phone only.</p>
      <Levels name="Color" all={THEMES} value={look.theme} onPick={theme => change({ theme })} />
      <Levels name="Font of Claude's answers" all={FONTS} value={look.font} onPick={font => change({ font })} />
      <Levels name="Text size" all={SIZES} value={look.size} onPick={size => change({ size })} />
      <div class="md sample"><p>Claude's answers look like this.</p></div>
    </section>
  )
}

function Vibration() {
  const [isOn, setOn] = useState(isVibrating)
  return (
    <section>
      <h2>Touch</h2>
      <div class="group">
        <button class="switch" role="switch" aria-checked={isOn} onClick={() => { if (isOn) buzz('off'); setVibrating(!isOn); setOn(!isOn); if (!isOn) buzz('on') }}>
          <span>Vibration<span class="sub">Light ticks as you tap, and a rhythm when Claude needs you or finishes</span></span><i aria-hidden="true" />
        </button>
      </div>
    </section>
  )
}

function About() {
  return (
    <section>
      <h2>About</h2>
      <div class="group">
        <div class="about"><img src="/icon.svg?v=2" alt="" /><p><b>Claudia</b><span class="sub">Your PC's Claude Code, on your phone. Not made by Anthropic.</span></p></div>
        <a class="about" href="https://github.com/Aethervox11945" target="_blank" rel="noopener noreferrer">
          <p><b>Made by <span class="maker">Aethervox</span></b><span class="sub">github.com/Aethervox11945</span></p><Icon d="M8 4.5H4.5v11h11V12M11.5 4.5h4v4M15 5l-6 6" />
        </a>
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
      buzz('done')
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
          {accounts?.length === 0 && <p>No saved logins. You only need them to switch between accounts: add them in Claude Account Switcher on your PC.</p>}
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
        <Usage isOnline={isOnline} account={accounts?.find(a => a.state === 'current')?.name} />
        <Appearance />
        <InstallSetting />
        <Notifications isOnline={isOnline} />
        {canVibrate() && <Vibration />}
        <Devices isOnline={isOnline} onUnpaired={onUnpaired} />
        <About />
      </main>
    </>
  )
}

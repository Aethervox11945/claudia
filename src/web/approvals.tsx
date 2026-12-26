import { useEffect, useRef, useState } from 'preact/hooks'
import type { Approval } from '../shared/types'
import { ApiError, loadApproval, saveApproval } from './api'

const WORDS: Record<Approval, { short: string; name: string; about: string }> = {
  ask: { short: 'Ask', name: 'Ask me first', about: 'Before every edit and command' },
  edits: { short: 'Edits', name: 'Allow edits', about: 'Creates, changes and deletes files in the project freely. Still asks before other commands.' },
  auto: { short: 'Auto', name: 'Auto', about: "Works without asking. Claude Code checks each action for risks and blocks what looks unsafe. It asks you if it can't check." },
}
const MODES = Object.keys(WORDS) as Approval[]

// One choice for the whole app, so every place that shows it agrees.
let known: Approval | undefined
const watchers = new Set<(mode: Approval) => void>()
const tell = (mode: Approval) => {
  known = mode
  for (const watcher of watchers) watcher(mode)
}

export function useApproval(isOnline = true) {
  const [mode, setMode] = useState(known)
  useEffect(() => {
    watchers.add(setMode)
    return () => void watchers.delete(setMode)
  }, [])
  useEffect(() => {
    // Another phone may have changed it.
    const look = () => {
      if (isOnline && document.visibilityState === 'visible') loadApproval().then(tell, () => undefined)
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [isOnline])

  return mode
}

export function ApprovalButton({ isOnline }: { isOnline: boolean }) {
  const mode = useApproval(isOnline)
  const [isOpen, setOpen] = useState(false)
  if (!mode) return null
  return (
    <>
      <button class={`mode ${mode}`} disabled={!isOnline} aria-label={`Approvals: ${WORDS[mode].name}`} onClick={() => setOpen(true)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.75 4 5v4.5c0 3.7 2.5 6.5 6 7.75 3.5-1.25 6-4.05 6-7.75V5l-6-2.25Z" />{mode !== 'ask' && <path d="m7.25 9.9 2 2 3.5-3.8" />}</svg>
        <span>{WORDS[mode].short}</span>
      </button>
      {isOpen && <ApprovalSheet mode={mode} onClose={() => setOpen(false)} />}
    </>
  )
}

export function ApprovalSheet({ mode, onClose }: { mode: Approval; onClose: () => void }) {
  const [busy, setBusy] = useState<Approval>()
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])

  const choose = async (next: Approval) => {
    if (next === mode) return onClose()
    setBusy(next)
    setError('')
    try {
      await saveApproval(next)
      tell(next)
      onClose()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC. Nothing was changed.")
      setBusy(undefined)
    }
  }
  const shown = busy ?? mode

  return (
    <dialog class="sheet" ref={dialog} aria-labelledby="approval-title" onCancel={e => { e.preventDefault(); onClose() }}>
      <header><div><h2 id="approval-title">When should Claude ask?</h2><p class="sub">For every chat you use from your phone, from the next action on</p></div></header>
      <div class="ask">
        <div class="choices" role="group" aria-labelledby="approval-title">
          {MODES.map(m => (
            <button key={m} class="choice" aria-pressed={m === shown} disabled={busy !== undefined} onClick={() => void choose(m)}>
              <span class="key" aria-hidden="true">{m === shown && <svg viewBox="0 0 20 20"><path d="m4.5 10.5 3.5 3.5 7.5-8" /></svg>}</span>
              <span class="choice-text">{WORDS[m].name}<span class="sub">{WORDS[m].about}</span></span>
            </button>
          ))}
        </div>
      </div>
      <footer><p class="error" aria-live="polite">{error}</p><button class="button" onClick={onClose}>Close</button></footer>
    </dialog>
  )
}

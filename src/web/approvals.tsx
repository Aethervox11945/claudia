import { useEffect, useState } from 'preact/hooks'
import type { Approval } from '../shared/types'
import { ApiError, loadApproval, saveApproval } from './api'
import { Icon, Option, PEN, Sheet } from './ui'

const SHIELD = 'M10 2.75 4 5v4.5c0 3.7 2.5 6.5 6 7.75 3.5-1.25 6-4.05 6-7.75V5l-6-2.25Z'
const WORDS: Record<Approval, { d: string; short: string; name: string; about: string }> = {
  ask: { d: SHIELD, short: 'Ask', name: 'Ask permission', about: 'Before every edit and command' },
  edits: { d: PEN, short: 'Edits', name: 'Accept edits', about: 'Creates, changes and deletes project files freely. Asks before other commands.' },
  auto: { d: 'M11 2.75 4.5 11.5H10l-1 5.75 6.5-8.75H10l1-5.75Z', short: 'Auto', name: 'Auto mode', about: "Doesn't ask. Claude Code blocks what looks unsafe, and asks you if it can't check." },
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
      <button class={mode === 'auto' ? 'tool is-auto' : 'tool'} disabled={!isOnline} aria-label={`Approvals: ${WORDS[mode].name}`} onClick={() => setOpen(true)}>
        <Icon d={WORDS[mode].d} />
        <span>{WORDS[mode].short}</span>
      </button>
      {isOpen && <ApprovalSheet mode={mode} onClose={() => setOpen(false)} />}
    </>
  )
}

export function ApprovalSheet({ mode, onClose }: { mode: Approval; onClose: () => void }) {
  const [busy, setBusy] = useState<Approval>()
  const [error, setError] = useState('')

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
    <Sheet titleId="approval-title" onClose={onClose}>
      <header><div><h2 id="approval-title">Permissions</h2><p class="sub">For everything Claude does from your phone</p></div></header>
      <div class="modes">
        <div role="group" aria-labelledby="approval-title">
          {MODES.map(m => (
            <Option key={m} d={WORDS[m].d} name={WORDS[m].name} about={WORDS[m].about} isPicked={m === shown} isOff={busy !== undefined} onPick={() => void choose(m)} />
          ))}
        </div>
      </div>
      <p class="error" aria-live="polite">{error}</p>
    </Sheet>
  )
}

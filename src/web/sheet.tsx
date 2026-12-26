import { useEffect, useRef, useState } from 'preact/hooks'
import type { Ask, Choice } from '../shared/types'
import { answerAsk, ApiError } from './api'
import { ApprovalSheet, useApproval } from './approvals'
import { Diff } from './chat'
import { Choices, newDraft } from './choices'
import { Code } from './copy'
import { Markdown } from './markdown'

export function AskSheet({ chat, folder, ask, left }: { chat: string; folder: string; ask: Ask; left: number }) {
  const [isShown, setShown] = useState(true)
  // A tap meant for what was there a moment ago must not approve anything.
  const [isReady, setReady] = useState(false)
  const [busy, setBusy] = useState<Choice>()
  const [error, setError] = useState('')
  const [isSaying, setSaying] = useState(false)
  const [note, setNote] = useState('')
  const [isChoosing, setChoosing] = useState(false)
  const mode = useApproval()
  const [draft, setDraft] = useState(() => newDraft(ask.kind === 'question' ? ask.questions : []))
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!isShown) return
    dialog.current?.showModal()
    setReady(false)
    const timer = setTimeout(() => setReady(true), 500)
    return () => clearTimeout(timer)
  }, [isShown])

  const answer = async (choice: Choice, answers?: Record<string, string>) => {
    if (!isReady || busy) return
    setBusy(choice)
    setError('')
    try {
      await answerAsk(chat, { ask: ask.id, choice, note, answers })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC. Claude is still waiting; try again.")
      setBusy(undefined)
    }
  }

  if (!isShown) return <button class="asking" onClick={() => setShown(true)}>Claude needs your answer</button>

  const button = (choice: Choice, label: string, look = '') => (
    <button class={`button ${look}`} disabled={!isReady || busy !== undefined} onClick={() => void answer(choice)}>
      {busy === choice ? 'Sending' : label}
    </button>
  )
  const hide = (
    <button class="hide" aria-label="Hide for now, to read the chat" onClick={() => setShown(false)}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 8 5 5 5-5" /></svg>
    </button>
  )
  if (ask.kind === 'question') return (
    <dialog class="sheet" ref={dialog} aria-labelledby="ask-title" onCancel={e => { e.preventDefault(); setShown(false) }}>
      <Choices questions={ask.questions} draft={draft} onDraft={setDraft} isLocked={!isReady} isBusy={busy !== undefined} error={error} titleId="ask-title"
        about={left > 0 ? `${left} more after this` : undefined} corner={hide} onSend={answers => void answer('allow', answers)} onSkip={() => void answer('deny')} />
    </dialog>
  )
  const title = ask.kind === 'tool' ? ask.title : 'Go ahead with this plan?'

  return (
    <dialog class="sheet" ref={dialog} aria-labelledby="ask-title" onCancel={e => { e.preventDefault(); setShown(false) }}>
      <header>
        <div>
          <h2 id="ask-title">{title}</h2>
          <p class="sub">On your PC, in {folder}{left > 0 && `. ${left} more after this`}</p>
        </div>
        {hide}
      </header>
      <div class="ask" tabIndex={0}>
        {ask.kind === 'tool' && <>
          <Code text={ask.detail} />
          {ask.diff && ask.diff.length > 0 && <Diff lines={ask.diff} />}
          {ask.hidden > 0 && <p class="error">{ask.hidden} more lines are not shown here. Look at them on your PC before you allow this.</p>}
          {ask.notes.map(n => <p class="fact">{n}</p>)}
          {ask.purpose && <p class="sub">Claude says: {ask.purpose}</p>}
        </>}
        {ask.kind === 'plan' && (ask.plan ? <Markdown text={ask.plan} /> : <p class="sub">The plan is in the chat.</p>)}
        {ask.kind === 'tool' && ask.scope && <p class="scope">“Allow for this run” also covers, until Claude finishes: <span>{ask.scope}</span></p>}
      </div>
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        {isSaying ? <>
          <textarea rows={2} aria-label="What Claude should do instead" placeholder={ask.kind === 'plan' ? 'What should change?' : 'What should Claude do instead?'} value={note} onInput={e => setNote(e.currentTarget.value)} />
          <div class="pair-of"><button class="button" onClick={() => setSaying(false)}>Back</button>{button('deny', ask.kind === 'plan' ? 'Keep planning' : "Don't allow", 'main')}</div>
        </> : ask.kind === 'tool' ? <>
          {ask.scope && button('run', 'Allow for this run', 'wide')}
          <div class="pair-of">{button('deny', "Don't allow")}{button('allow', 'Allow', ask.isRisky ? '' : 'main')}</div>
          <div class="quiet-pair">
            <button class="quiet" onClick={() => setSaying(true)}>Say why not</button>
            {mode && mode !== 'auto' && <button class="quiet" onClick={() => setChoosing(true)}>Ask me less often</button>}
          </div>
        </> : (
          <div class="pair-of"><button class="button" onClick={() => setSaying(true)}>Keep planning</button>{button('allow', 'Go ahead', 'main')}</div>
        )}
      </footer>
      {isChoosing && mode && <ApprovalSheet mode={mode} onClose={() => setChoosing(false)} />}
    </dialog>
  )
}

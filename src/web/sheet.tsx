import { useEffect, useState } from 'preact/hooks'
import type { Ask, Choice } from '../shared/types'
import { answerAsk, ApiError } from './api'
import { ApprovalSheet, useApproval } from './approvals'
import { Diff } from './chat'
import { Choices, newDraft } from './choices'
import { Code } from './copy'
import { Markdown } from './markdown'
import { buzz } from './native'
import { Chevron, Icon, PEN, Sheet } from './ui'

export function AskSheet({ chat, folder, ask, left }: { chat: string; folder: string; ask: Ask; left: number }) {
  const [isShown, setShown] = useState(true)
  // A tap meant for what was there a moment ago must not approve anything.
  const [isReady, setReady] = useState(false)
  const [busy, setBusy] = useState<Choice>()
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [isChoosing, setChoosing] = useState(false)
  const mode = useApproval()
  const [draft, setDraft] = useState(() => newDraft(ask.kind === 'question' ? ask.questions : []))

  useEffect(() => {
    if (!isShown) return
    setReady(false)
    const timer = setTimeout(() => setReady(true), 500)
    return () => clearTimeout(timer)
  }, [isShown])

  // It came up by itself, so it makes itself felt.
  useEffect(() => buzz('alert'), [])

  const answer = async (choice: Choice, answers?: Record<string, string>) => {
    if (!isReady || busy) return
    setBusy(choice)
    setError('')
    try {
      await answerAsk(chat, { ask: ask.id, choice, note: choice === 'deny' ? note.trim() : '', answers })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC. Claude is still waiting; try again.")
      setBusy(undefined)
    }
  }

  if (!isShown) return <button class="asking" onClick={() => setShown(true)}>Claude needs your answer</button>

  const button = (choice: Choice, label: string, look = '', about = '') => (
    <button class={`button ${look}`} disabled={!isReady || busy !== undefined} onClick={() => void answer(choice)}>
      {busy === choice ? 'Sending' : label}{about && <span class="sub">{about}</span>}
    </button>
  )
  const hide = (
    <button class="hide" aria-label="Hide for now, to read the chat" onClick={() => setShown(false)}>
      <Chevron />
    </button>
  )
  if (ask.kind === 'question') return (
    <Sheet titleId="ask-title" onClose={() => setShown(false)}>
      <Choices questions={ask.questions} draft={draft} onDraft={setDraft} isLocked={!isReady} isBusy={busy !== undefined} error={error} titleId="ask-title"
        about={left > 0 ? `${left} more after this` : undefined} corner={hide} onSend={answers => void answer('allow', Object.fromEntries(ask.questions.map((q, i) => [q.question, answers[i]!])))} />
    </Sheet>
  )
  const isPlan = ask.kind === 'plan'
  const title = isPlan ? 'Go ahead with this plan?' : ask.title
  const scope = isPlan ? undefined : ask.scope
  // All of it must be readable: what is too long for the button has its place above.
  const isLong = scope !== undefined && (scope.length > 90 || scope.split('\n').length > 2)
  const isNoting = note.trim() !== ''

  return (
    <Sheet titleId="ask-title" onClose={() => setShown(false)}>
      <header>
        <div>
          <h2 id="ask-title">{title}</h2>
          <p class="sub">On your PC, in {folder}{left > 0 && `. ${left} more after this`}</p>
        </div>
        {hide}
      </header>
      <div class="sheet-body" tabIndex={0}>
        {ask.kind === 'tool' && <>
          {ask.purpose && <p>Claude says: {ask.purpose}</p>}
          <Code text={ask.detail} label={/ run this command/.test(ask.title) ? 'Command' : ask.diff ? 'File' : / start a new session/.test(ask.title) ? 'Its task' : 'Details'} />
          {ask.diff && ask.diff.length > 0 && <Diff lines={ask.diff} />}
          {ask.hidden > 0 && <p class="error">{ask.hidden} more lines are not shown here. Look at them on your PC before you allow this.</p>}
          {ask.notes.map(n => <p class="fact">{n}</p>)}
        </>}
        {ask.kind === 'plan' && (ask.plan ? <Markdown text={ask.plan} /> : <p class="sub">The plan is in the chat.</p>)}
        {isLong && <p class="scope">“Allow for this run” also covers, until Claude finishes: <span>{scope}</span></p>}
      </div>
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        {!isNoting && <>
          {button('allow', isPlan ? 'Go ahead' : 'Allow once', ask.kind === 'tool' && ask.isRisky ? '' : 'main')}
          {scope && button('run', 'Allow for this run', '', isLong ? 'Covers what is listed above' : scope)}
          {button('deny', isPlan ? 'Keep planning' : "Don't allow")}
        </>}
        <label class="instead">
          <Icon d={PEN} />
          <input aria-label={isPlan ? 'What Claude should change' : 'What Claude should do instead'} placeholder={isPlan ? 'Tell Claude what to change' : 'Tell Claude what to do instead'} value={note} disabled={busy !== undefined} autocomplete="off" enterkeyhint="send"
            onInput={e => setNote(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.isComposing && isNoting) void answer('deny') }} />
          {isNoting && <button class="send" aria-label={isPlan ? 'Send, and keep planning' : "Don't allow, and send this"} disabled={!isReady || busy !== undefined} onClick={() => void answer('deny')}><Icon d="M10 16V4M4.5 9.5 10 4l5.5 5.5" /></button>}
        </label>
        {!isPlan && mode && mode !== 'auto' && <button class="quiet" onClick={() => setChoosing(true)}>Ask me less often</button>}
      </footer>
      {isChoosing && mode && <ApprovalSheet mode={mode} onClose={() => setChoosing(false)} />}
    </Sheet>
  )
}

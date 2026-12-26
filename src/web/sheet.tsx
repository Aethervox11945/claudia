import { useEffect, useRef, useState } from 'preact/hooks'
import type { Ask, Choice, Question } from '../shared/types'
import { answerAsk, ApiError } from './api'
import { Diff } from './chat'
import { Code } from './copy'
import { Markdown } from './markdown'

export function Questions({ questions, onChange, name = 'q' }: { questions: Question[]; name?: string; onChange: (answers: Record<string, string> | undefined) => void }) {
  const [picked, setPicked] = useState<string[][]>(() => questions.map(() => []))
  const [other, setOther] = useState<string[]>(() => questions.map(() => ''))

  useEffect(() => {
    const answers: Record<string, string> = {}
    questions.forEach((q, i) => {
      const text = [...picked[i]!, other[i]!.trim()].filter(Boolean).join(', ')
      if (text) answers[q.question] = text
    })
    onChange(questions.every(q => answers[q.question]) ? answers : undefined)
  }, [picked, other])

  const set = <T,>(list: T[], i: number, value: T) => list.map((v, j) => (j === i ? value : v))
  return (
    <>
      {questions.map((q, i) => (
        <fieldset key={q.question}>
          <legend>{q.question}</legend>
          {q.multi && <p class="sub">Choose any that apply</p>}
          {q.options.map(o => (
            <label class="option" key={o.label}>
              <input type={q.multi ? 'checkbox' : 'radio'} name={`${name}.${i}`} checked={picked[i]!.includes(o.label)}
                onChange={e => {
                  const isOn = e.currentTarget.checked
                  setPicked(p => set(p, i, q.multi ? (isOn ? [...p[i]!, o.label] : p[i]!.filter(l => l !== o.label)) : [o.label]))
                  if (!q.multi) setOther(t => set(t, i, ''))
                }} />
              <span>{o.label}{o.description && <span class="sub">{o.description}</span>}</span>
            </label>
          ))}
          <input class="other" placeholder="Something else" aria-label={`Another answer to: ${q.question}`} value={other[i]}
            onInput={e => {
              const text = e.currentTarget.value
              setOther(t => set(t, i, text))
              if (!q.multi && text.trim()) setPicked(p => set(p, i, []))
            }} />
        </fieldset>
      ))}
    </>
  )
}

export function AskSheet({ chat, folder, ask, left }: { chat: string; folder: string; ask: Ask; left: number }) {
  const [isShown, setShown] = useState(true)
  // A tap meant for what was there a moment ago must not approve anything.
  const [isReady, setReady] = useState(false)
  const [busy, setBusy] = useState<Choice>()
  const [error, setError] = useState('')
  const [isSaying, setSaying] = useState(false)
  const [note, setNote] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>()
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!isShown) return
    dialog.current?.showModal()
    setReady(false)
    const timer = setTimeout(() => setReady(true), 500)
    return () => clearTimeout(timer)
  }, [isShown])

  const answer = async (choice: Choice) => {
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
    <button class={`button ${look}`} disabled={!isReady || busy !== undefined || (ask.kind === 'question' && choice === 'allow' && !answers)} onClick={() => void answer(choice)}>
      {busy === choice ? 'Sending' : label}
    </button>
  )
  const title = ask.kind === 'tool' ? ask.title : ask.kind === 'plan' ? 'Go ahead with this plan?' : ask.questions.length === 1 ? 'Claude has a question' : `Claude has ${ask.questions.length} questions`

  return (
    <dialog class="sheet" ref={dialog} aria-labelledby="ask-title" onCancel={e => { e.preventDefault(); setShown(false) }}>
      <header>
        <div>
          <h2 id="ask-title">{title}</h2>
          <p class="sub">On your PC, in {folder}{left > 0 && `. ${left} more after this`}</p>
        </div>
        <button class="hide" aria-label="Hide for now, to read the chat" onClick={() => setShown(false)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 8 5 5 5-5" /></svg>
        </button>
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
        {ask.kind === 'question' && <Questions questions={ask.questions} onChange={setAnswers} />}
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
          <button class="quiet" onClick={() => setSaying(true)}>Don't allow, and say why</button>
        </> : ask.kind === 'plan' ? (
          <div class="pair-of"><button class="button" onClick={() => setSaying(true)}>Keep planning</button>{button('allow', 'Go ahead', 'main')}</div>
        ) : (
          <div class="pair-of">{button('deny', 'Skip')}{button('allow', 'Answer', 'main')}</div>
        )}
      </footer>
    </dialog>
  )
}

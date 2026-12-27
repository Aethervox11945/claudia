import { useMemo, useState } from 'preact/hooks'
import type { Question } from '../shared/types'
import { ApiError, sendMessage } from './api'
import { Choices, newDraft } from './choices'
import { newId } from './ids'
import { answerWith, choicesIn } from './pick'
import { readAnswer } from './rows'
import type { Call } from './rows'
import { Icon, TICK } from './ui'

function Asked({ q, answer }: { q: Question; answer?: string }) {
  const { picked, own } = answer === undefined ? { picked: [], own: '' } : readAnswer(q, answer)
  return (
    <div>
      <p class="asked-title">{q.question}</p>
      <ul>
        {q.options.map(o => {
          const isPicked = picked.includes(o.label)
          return (
            <li class={isPicked ? 'picked' : undefined}>
              <span class="mark" aria-hidden="true">{isPicked ? '✓' : '○'}</span>
              <span>{o.label}{isPicked && <span class="sr"> (chosen)</span>}{o.description && <span class="sub">{o.description}</span>}</span>
            </li>
          )
        })}
        {own && <li class="picked"><span class="mark" aria-hidden="true">✓</span><span>{own}</span></li>}
      </ul>
    </div>
  )
}

// The choices in Claude's last answer, to tap instead of typing "B".
export function Picks({ chat, text, onSent }: { chat: string; text: string; onSent: () => void }) {
  const asked = useMemo(() => choicesIn(text), [text])
  const [picked, setPicked] = useState<number[][]>(() => asked.map(() => []))
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt] = useState({ id: '', text: '' })
  if (asked.length === 0) return null

  // One question with one answer: the tap is the answer.
  const isOne = asked.length === 1 && !asked[0]!.isMulti
  const send = async (all: number[][]) => {
    const said = answerWith(asked, all)
    if (attempt.text !== said) Object.assign(attempt, { id: newId(), text: said })
    setBusy(true)
    setError('')
    try {
      await sendMessage(chat, { id: attempt.id, text: said })
      onSent()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Not sent: can't reach your PC. Try again.")
      if (isOne) setPicked([[]])
      setBusy(false)
    }
  }
  const tap = (i: number, n: number) => {
    if (isBusy) return
    const now = picked[i]!
    const next = asked[i]!.isMulti ? (now.includes(n) ? now.filter(x => x !== n) : [...now, n].sort((a, b) => a - b)) : [n]
    const all = picked.map((p, at) => (at === i ? next : p))
    setPicked(all)
    if (isOne) void send(all)
  }

  return (
    <div class="picks">
      {asked.map((a, i) => (
        <div role="group" aria-label={a.question || 'Your answer'}>
          {asked.length > 1 && <p class="asked-title">{a.question}</p>}
          <div class="choices">
            {a.options.map((o, n) => {
              const isPicked = picked[i]!.includes(n)
              return (
                <button key={o.key} class="choice" aria-pressed={isPicked} disabled={isBusy} onClick={() => tap(i, n)}>
                  <span class="key" aria-hidden="true">{isPicked ? <Icon d={TICK} /> : o.key}</span>
                  <span class="choice-text">{o.label}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
      <p class="error" aria-live="polite">{error}</p>
      {!isOne && <button class="button main" disabled={isBusy || picked.some(p => p.length === 0)} onClick={() => void send(picked)}>{isBusy ? 'Sending' : 'Send'}</button>}
    </div>
  )
}

// A question Claude asked. One that a closed session left open can still be
// answered: the answer goes as a message.
export function QuestionRow({ chat, call, canAnswer, onSent }: { chat: string; call: Call; canAnswer: boolean; onSent: () => void }) {
  const questions = call.tool.questions ?? []
  const [draft, setDraft] = useState(() => newDraft(questions))
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The same answer keeps its id, so a second try can't deliver it twice.
  const [attempt] = useState<{ id: string; text: string }>(() => ({ id: '', text: '' }))

  const send = async (answers: Record<string, string>) => {
    if (isBusy) return
    const text = questions.map(q => `${q.question}\n${answers[q.question]}`).join('\n\n')
    if (attempt.text !== text) Object.assign(attempt, { id: newId(), text })
    setBusy(true)
    setError('')
    try {
      await sendMessage(chat, { id: attempt.id, text })
      onSent()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Not sent: can't reach your PC. Try again.")
    } finally {
      setBusy(false)
    }
  }

  if (canAnswer) return (
    <div class="asked open">
      <Choices questions={questions} draft={draft} onDraft={setDraft} isLocked={false} isBusy={isBusy} error={error} onSend={answers => void send(answers)} />
    </div>
  )

  const { result } = call
  return (
    <div class="asked">
      {questions.map(q => <Asked q={q} answer={result?.answers?.[q.question]} />)}
      {result?.error && <p class="sub">Not answered</p>}
      {result && !result.error && !result.answers && <p class="sub">{result.text}</p>}
    </div>
  )
}

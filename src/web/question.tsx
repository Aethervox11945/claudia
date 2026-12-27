import { useMemo, useState } from 'preact/hooks'
import type { Question } from '../shared/types'
import { ApiError, sendMessage } from './api'
import { Choices, newDraft, NO_ANSWER } from './choices'
import { newId } from './ids'
import { answerWith, choicesIn } from './pick'
import { readAnswer } from './rows'
import type { Call } from './rows'
import { Icon, TICK } from './ui'

function Asked({ q, answer }: { q: Question; answer?: string }) {
  const { picked, own } = answer === undefined || answer === NO_ANSWER ? { picked: [], own: '' } : readAnswer(q, answer)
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
        {answer === NO_ANSWER && <li>Skipped</li>}
        {own && <li class="picked"><span class="mark" aria-hidden="true">✓</span><span>{own}</span></li>}
      </ul>
    </div>
  )
}

const asMessage = (questions: { question: string }[], answers: string[]) => questions.map((q, i) => `${q.question}\n${answers[i] === NO_ANSWER ? 'No preference' : answers[i]}`).join('\n\n')

// The choices in Claude's last answer, to tap instead of typing "B".
export function Picks({ chat, text, onSent }: { chat: string; text: string; onSent: () => void }) {
  const asked = useMemo(() => choicesIn(text), [text])
  const questions = useMemo((): Question[] => asked.map(a => ({ question: a.question || 'Your answer', header: '', multi: a.isMulti, options: a.options.map(o => ({ label: o.label, description: '' })) })), [asked])
  const [draft, setDraft] = useState(() => newDraft(questions))
  const [picked, setPicked] = useState<number[][]>(() => asked.map(() => []))
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt] = useState({ id: '', text: '' })
  if (asked.length === 0) return null

  // One question with one answer: the tap is the answer.
  const isOne = asked.length === 1 && !asked[0]!.isMulti
  const send = async (said: string) => {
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
    if (isOne) void send(answerWith(asked, all))
  }

  // Several go one by one, like any other questions of Claude.
  if (asked.length > 1) return (
    <div class="picks asked open">
      <Choices questions={questions} draft={draft} onDraft={setDraft} isLocked={false} isBusy={isBusy} error={error} keys={asked.map(a => a.options.map(o => o.key))}
        // "B) 3.0", the way Claude marked it.
        onSend={answers => void send(asMessage(questions, answers.map((answer, i) => {
          const said = [...draft.picked[i]!.map(label => asked[i]!.options.find(o => o.label === label)!).map(o => `${o.key}) ${o.label}`), draft.own[i]!.trim()].filter(Boolean)
          return said.join('\n') || answer
        })))} />
    </div>
  )

  return (
    <div class="picks">
      {asked.map((a, i) => (
        <div role="group" aria-label={a.question || 'Your answer'}>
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
      {!isOne && <button class="button main" disabled={isBusy || picked.some(p => p.length === 0)} onClick={() => void send(answerWith(asked, picked))}>{isBusy ? 'Sending' : 'Send'}</button>}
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

  const send = async (answers: string[]) => {
    if (isBusy) return
    const text = asMessage(questions, answers)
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

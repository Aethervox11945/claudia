import { useState } from 'preact/hooks'
import type { Question } from '../shared/types'
import { ApiError, sendMessage } from './api'
import { newId } from './ids'
import { readAnswer } from './rows'
import type { Call } from './rows'
import { Questions } from './sheet'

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

// A question Claude asked. One that a closed session left open can still be
// answered: the answer goes as a message.
export function QuestionRow({ chat, call, canAnswer, onSent }: { chat: string; call: Call; canAnswer: boolean; onSent: () => void }) {
  const questions = call.tool.questions ?? []
  const [answers, setAnswers] = useState<Record<string, string>>()
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The same answer keeps its id, so a second try can't deliver it twice.
  const [attempt] = useState<{ id: string; text: string }>(() => ({ id: '', text: '' }))

  const send = async () => {
    if (!answers || isBusy) return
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
    <div class="asked">
      <Questions name={call.tool.id} questions={questions} onChange={setAnswers} />
      <p class="error" aria-live="polite">{error}</p>
      <button class="button main" disabled={!answers || isBusy} onClick={() => void send()}>{isBusy ? 'Sending' : 'Send answer'}</button>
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

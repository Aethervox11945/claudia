import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Question } from '../shared/types'
import { Icon, PEN, TICK } from './ui'

// What was chosen so far. Kept outside, so hiding the sheet loses nothing.
export type Draft = { step: number; picked: string[][]; own: string[] }
export const newDraft = (questions: Question[]): Draft => ({ step: 0, picked: questions.map(() => []), own: questions.map(() => '') })

const answerTo = (draft: Draft, i: number) => [...draft.picked[i]!, draft.own[i]!.trim()].filter(Boolean).join(', ')

// One question at a time. Where one choice is the answer, tapping it is enough.
export function Choices({ questions, draft, onDraft, isLocked, isBusy, error, titleId, about, corner, onSend, onSkip }: {
  questions: Question[]
  draft: Draft
  onDraft: (draft: Draft) => void
  isLocked: boolean
  isBusy: boolean
  error: string
  titleId?: string
  about?: string
  corner?: ComponentChildren
  onSend: (answers: Record<string, string>) => void
  onSkip?: () => void
}) {
  const { step } = draft
  const q = questions[step]!
  const picked = draft.picked[step]!
  const own = draft.own[step]!
  const isLast = step === questions.length - 1
  const list = useRef<HTMLDivElement>(null)
  const seen = useRef({ step, isBack: false })
  if (seen.current.step !== step) seen.current = { step, isBack: step < seen.current.step }
  // The second tap of a double tap must not answer the next question.
  const [isFresh, setFresh] = useState(false)
  useEffect(() => {
    list.current?.scrollTo(0, 0)
    setFresh(true)
    const timer = setTimeout(() => setFresh(false), 350)
    return () => clearTimeout(timer)
  }, [step])
  const isOff = isLocked || isBusy || isFresh

  const go = (next: Draft) => {
    const open = questions.findIndex((_, i) => !answerTo(next, i))
    if (!isLast) onDraft({ ...next, step: step + 1 })
    else if (open !== -1) onDraft({ ...next, step: open })
    else {
      onDraft(next)
      onSend(Object.fromEntries(questions.map((each, i) => [each.question, answerTo(next, i)])))
    }
  }
  const change = (labels: string[], text: string): Draft => ({
    ...draft,
    picked: draft.picked.map((p, i) => (i === step ? labels : p)),
    own: draft.own.map((t, i) => (i === step ? text : t)),
  })
  const tap = (label: string) => {
    if (isOff) return
    if (q.multi) onDraft(change(picked.includes(label) ? picked.filter(l => l !== label) : [...picked, label], own))
    else go(change([label], ''))
  }

  const hasAnswer = answerTo(draft, step) !== ''
  return (
    <>
      <header>
        <div>
          <p class="sub">{[questions.length > 1 && `Question ${step + 1} of ${questions.length}`, about].filter(Boolean).join(', ')}</p>
          <h2 id={titleId} aria-live="polite">{q.question}</h2>
          {q.multi && <p class="sub">Choose all that apply</p>}
        </div>
        {corner}
      </header>
      <div class="sheet-body" ref={list}>
        <div class={seen.current.isBack ? 'choices next from-left' : 'choices next'} key={step} role="group" aria-label={q.question}>
          {q.options.map((o, i) => {
            const isPicked = picked.includes(o.label)
            return (
              <button key={o.label} class="choice" aria-pressed={isPicked} disabled={isLocked || isBusy} onClick={() => tap(o.label)}>
                <span class={q.multi ? 'key box' : 'key'} aria-hidden="true">{isPicked ? <Icon d={TICK} /> : q.multi ? '' : i + 1}</span>
                <span class="choice-text">{o.label}{o.description && <span class="sub">{o.description}</span>}</span>
              </button>
            )
          })}
          <label class="choice write">
            <span class="key" aria-hidden="true"><Icon d={PEN} /></span>
            <input placeholder="Something else" aria-label={`Your own answer to: ${q.question}`} value={own} disabled={isBusy} enterkeyhint={isLast ? 'send' : 'next'}
              onInput={e => onDraft(change(q.multi || !e.currentTarget.value.trim() ? picked : [], e.currentTarget.value))}
              onKeyDown={e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (hasAnswer && !isOff) go(draft) } }} />
          </label>
        </div>
      </div>
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        <div class="choice-foot">
          {step > 0 && <button class="button" disabled={isBusy} onClick={() => onDraft({ ...draft, step: step - 1 })}>Back</button>}
          {onSkip && step === 0 && <button class="button" disabled={isLocked || isBusy} onClick={onSkip}>Skip</button>}
          {(hasAnswer || q.multi || isBusy) && <button class="button main" disabled={!hasAnswer || isOff} onClick={() => go(draft)}>{isBusy ? 'Sending' : isLast ? 'Send' : 'Next'}</button>}
        </div>
      </footer>
    </>
  )
}

import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Question } from '../shared/types'
import { Icon, PEN, TICK } from './ui'

// What was chosen so far. Kept outside, so hiding the sheet loses nothing.
export type Draft = { step: number; picked: string[][]; own: string[]; skipped: boolean[] }
export const newDraft = (questions: Question[]): Draft => ({ step: 0, picked: questions.map(() => []), own: questions.map(() => ''), skipped: questions.map(() => false) })

// What Claude Code itself says for a question that was passed over.
export const NO_ANSWER = '[No preference]'
const answerTo = (draft: Draft, i: number) => [...draft.picked[i]!, draft.own[i]!.trim()].filter(Boolean).join(', ')
const RECOMMENDED = /\s*\(recommended\)\s*$/i

// One question at a time, the way the Claude app on the PC asks them. A tap answers
// and goes on, the arrows lead to any question, and each can be skipped. Of several,
// the last one waits for Send all.
export function Choices({ questions, draft, onDraft, isLocked, isBusy, error, titleId, about, corner, keys, onSend }: {
  questions: Question[]
  draft: Draft
  onDraft: (draft: Draft) => void
  isLocked: boolean
  isBusy: boolean
  error: string
  titleId?: string
  about?: string
  corner?: ComponentChildren
  // How Claude marked the options, if not by letters.
  keys?: string[][]
  onSend: (answers: string[]) => void
}) {
  const { step } = draft
  const q = questions[step]!
  const picked = draft.picked[step]!
  const own = draft.own[step]!
  const isLast = step === questions.length - 1
  const isOne = questions.length === 1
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

  const turnTo = (to: number) => onDraft({ ...draft, step: to })
  const change = (labels: string[], text: string, isSkipped = false): Draft => ({
    step,
    picked: draft.picked.map((p, i) => (i === step ? labels : p)),
    own: draft.own.map((t, i) => (i === step ? text : t)),
    skipped: draft.skipped.map((s, i) => (i === step ? isSkipped : s)),
  })
  const go = (next: Draft) => {
    if (!isLast) return onDraft({ ...next, step: step + 1 })
    onDraft(next)
    onSend(questions.map((_, i) => answerTo(next, i) || NO_ANSWER))
  }
  // Of several, nothing is sent by a tap on an answer.
  const settle = (next: Draft) => (isLast && !isOne ? onDraft(next) : go(next))
  const tap = (label: string) => {
    if (isOff) return
    if (q.multi) onDraft(change(picked.includes(label) ? picked.filter(l => l !== label) : [...picked, label], own))
    else settle(change([label], ''))
  }

  const hasAnswer = answerTo(draft, step) !== ''
  const isReady = hasAnswer || (isLast && !isOne && draft.skipped[step]!)
  // Where a tap goes on by itself, no button is needed.
  const needsButton = q.multi || own.trim() !== '' || (isLast && !isOne && isReady) || isBusy
  const canSkip = !(isLast && !isOne && isReady) && !isBusy
  return (
    <>
      <header>
        <div>
          <p class="sub">{[q.header, about].filter(Boolean).join(', ')}</p>
          <h2 id={titleId} aria-live="polite">{q.question}</h2>
          {q.multi && <p class="sub" aria-live="polite">{picked.length > 0 ? `${picked.length + (own.trim() ? 1 : 0)} selected` : 'Choose all that apply'}</p>}
        </div>
        {corner}
      </header>
      <div class="sheet-body" ref={list}>
        <div class={seen.current.isBack ? 'choices next from-left' : 'choices next'} key={step} role="group" aria-label={q.question}>
          {q.options.map((o, i) => {
            const isPicked = picked.includes(o.label)
            return (
              <button key={o.label} class="choice" aria-pressed={isPicked} disabled={isLocked || isBusy} onClick={() => tap(o.label)}>
                <span class={q.multi ? 'key box' : 'key'} aria-hidden="true">{isPicked ? <Icon d={TICK} /> : q.multi ? '' : (keys?.[step]?.[i] ?? String.fromCharCode(65 + i))}</span>
                <span class="choice-text">{o.label.replace(RECOMMENDED, '')}{RECOMMENDED.test(o.label) && <span class="tag">Recommended</span>}{o.description && <span class="sub">{o.description}</span>}</span>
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
          {!isOne && <div class="pager">
            <button aria-label="Previous question" disabled={step === 0 || isBusy} onClick={() => turnTo(step - 1)}><Icon d="m12.5 4-6 6 6 6" /></button>
            <span class="sub"><span class="sr">Question </span>{step + 1} of {questions.length}</span>
            <button aria-label="Next question" disabled={isLast || isBusy} onClick={() => turnTo(step + 1)}><Icon d="m7.5 4 6 6-6 6" /></button>
          </div>}
          {canSkip && <button class="button" disabled={isOff} onClick={() => settle(change([], '', true))}>Skip</button>}
          {needsButton && <button class="button main" disabled={!isReady || isOff} onClick={() => go(draft)}>{isBusy ? 'Sending' : !isLast ? 'Next' : isOne ? 'Send' : 'Send all'}</button>}
        </div>
        {isLast && !isOne && isReady && !isBusy && <p class="sr" role="status">Nothing is sent yet. Press Send all to send your answers.</p>}
      </footer>
    </>
  )
}

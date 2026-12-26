import { useEffect, useRef, useState } from 'preact/hooks'
import type { ChatState } from '../shared/types'
import { ApiError, takeOver } from './api'

const WARNING = {
  working: 'Claude is in the middle of a task. This stops it now, and may leave changes half done.',
  waiting: 'Claude is waiting for your answer on the PC. This drops that question and stops the task, which may leave changes half done.',
}
const QUESTION = 'Claude is waiting for your answer on the PC. This stops the task there. You can then answer the question here, and Claude goes on from it.'

export function TakeOver({ chat, state, isQuestion, onDone, onClose }: { chat: string; isQuestion: boolean; state: Exclude<ChatState, 'closed'>; onDone: () => void; onClose: () => void }) {
  const [isReady, setReady] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const warning = state === 'open' ? undefined : state === 'waiting' && isQuestion ? QUESTION : WARNING[state]

  useEffect(() => dialog.current?.showModal(), [])
  // The words may have just changed under the thumb.
  useEffect(() => {
    setReady(false)
    const timer = setTimeout(() => setReady(true), 500)
    return () => clearTimeout(timer)
  }, [state])

  const go = async () => {
    setBusy(true)
    setError('')
    try {
      await takeOver(chat, warning !== undefined)
      onDone()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
      setBusy(false)
    }
  }

  return (
    <dialog class="sheet" ref={dialog} aria-labelledby="take-title" onCancel={e => { e.preventDefault(); if (!isBusy) onClose() }}>
      <header><h2 id="take-title">{warning ? 'Stop the task on your PC?' : 'Continue here instead?'}</h2></header>
      <div class="ask">
        {warning && <p class="warning">{warning}</p>}
        <p>This closes the chat's session on your PC, so only one place writes to it. The chat and its history stay.</p>
        <p class="sub">Anything the session still runs in the background, such as a dev server, stops too.</p>
      </div>
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        <button class={`button wide ${warning ? 'danger' : 'main'}`} disabled={!isReady || isBusy} onClick={() => void go()}>
          {isBusy ? 'Closing it on your PC' : warning ? 'Stop it and continue here' : 'Close it on the PC and continue'}
        </button>
        <button class="button" disabled={isBusy} onClick={onClose}>Leave it open</button>
      </footer>
    </dialog>
  )
}

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { RunView } from '../shared/types'
import { ApiError, sendMessage, stopRun } from './api'

// Drafts and sent messages outlive a reload, per chat.
export type Message = { id: string; text: string }
type Saved = { draft: string; sent: Message[] }

const keyOf = (chat: string) => `chat:${chat}`

function read(chat: string): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(keyOf(chat)) ?? '')
    if (typeof saved.draft === 'string' && Array.isArray(saved.sent)) return saved
  } catch {
    // Nothing saved.
  }
  return { draft: '', sent: [] }
}

function write(chat: string, saved: Saved) {
  try {
    if (saved.draft === '' && saved.sent.length === 0) localStorage.removeItem(keyOf(chat))
    else localStorage.setItem(keyOf(chat), JSON.stringify(saved))
  } catch {
    // Full or blocked: the draft lives only on screen.
  }
}

// A draft that began a chat belongs to that chat from then on.
export function moveSent(from: string, to: string, message: Message) {
  write(from, { draft: '', sent: [] })
  write(to, { draft: '', sent: [message] })
}

// Not randomUUID(), which plain http pages lack.
export function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6]! & 15) | 64
  b[8] = (b[8]! & 63) | 128
  const hex = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

export function Composer({ chat, run, shownIds, isOnline, onSent, hint = 'Message', deliver = m => sendMessage(chat, m.id, m.text) }: {
  chat: string
  run: RunView | null
  shownIds: Set<string | undefined>
  isOnline: boolean
  onSent: (message: Message) => void
  hint?: string
  deliver?: (message: Message) => Promise<unknown>
}) {
  const [text, setText] = useState(() => read(chat).draft)
  const [error, setError] = useState('')
  const [isSending, setSending] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  // The same try keeps its id, so sending again can't deliver it twice.
  const attempt = useRef<{ id: string; text: string } | undefined>(undefined)
  const isRunning = run !== null && run.state !== 'failed'

  const edit = (value: string) => {
    setText(value)
    write(chat, { ...read(chat), draft: value })
  }

  useLayoutEffect(() => {
    const el = box.current!
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text])

  // What Claude never got comes back into the box, once.
  useEffect(() => {
    const saved = read(chat)
    if (saved.sent.length === 0) return
    const back = run?.state === 'failed' ? saved.sent.filter(m => run.unsent.includes(m.id) && !shownIds.has(m.id)) : []
    const done = new Set(back.map(m => m.id))
    const sent = saved.sent.filter(m => !done.has(m.id) && !shownIds.has(m.id))
    const draft = [...back.map(m => m.text), saved.draft].filter(Boolean).join('\n\n')
    if (sent.length === saved.sent.length) return
    write(chat, { draft, sent })
    if (back.length > 0) setText(draft)
  }, [run, shownIds])

  const send = async () => {
    const value = text.trim()
    if (value === '' || isSending) return
    if (attempt.current?.text !== value) attempt.current = { id: newId(), text: value }
    const message = attempt.current
    setSending(true)
    setError('')
    // Saved before it goes: the answer may never reach a phone that sleeps.
    write(chat, { draft: text, sent: [...read(chat).sent.filter(m => m.id !== message.id), message].slice(-20) })
    try {
      await deliver(message)
      attempt.current = undefined
      write(chat, { ...read(chat), draft: '' })
      setText('')
      onSent(message)
    } catch (e) {
      write(chat, { draft: text, sent: read(chat).sent.filter(m => m.id !== message.id) })
      setError(e instanceof ApiError ? e.message : "Not sent: can't reach your PC. Send it again when you're back online.")
    } finally {
      setSending(false)
    }
  }

  const stop = () => stopRun(chat).catch(e => setError(e instanceof ApiError ? e.message : "Couldn't stop: can't reach your PC."))

  const onKey = (e: KeyboardEvent) => {
    // On a phone, return starts a new line.
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey) return
    if (e.ctrlKey || e.metaKey || matchMedia('(pointer: fine)').matches) {
      e.preventDefault()
      void send()
    }
  }

  const shownError = error || (run?.state === 'failed' ? run.error : '')
  return (
    <div class="composer">
      <p class="error" aria-live="polite">{shownError}</p>
      <div class="compose">
        <textarea ref={box} rows={1} placeholder={isRunning ? 'Add a message for after this' : hint} aria-label="Message"
          value={text} readOnly={isSending} onInput={e => { edit(e.currentTarget.value); setError('') }} onKeyDown={onKey} />
        {(text.trim() !== '' || !isRunning) && (
          <button class="send" aria-label="Send" onClick={send} disabled={isSending || text.trim() === '' || !isOnline}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5" /></svg>
          </button>
        )}
        {isRunning && <button class="stop" onClick={stop} disabled={run.state === 'stopping'}>Stop</button>}
      </div>
    </div>
  )
}

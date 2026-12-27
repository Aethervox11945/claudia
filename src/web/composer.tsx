import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Outgoing, RunView, Settings } from '../shared/types'
import { ApprovalButton } from './approvals'
import { ApiError, loadSettings, sendMessage, stopRun } from './api'
import { AddSheet, Attachments, useAttachments } from './attach'
import type { Attached } from './attach'
import { newId } from './ids'
import { describe, ModelSheet } from './model'
import type { Pick } from './model'
import { Chevron, Icon, PLUS } from './ui'

// Drafts and sent messages outlive a reload, per chat.
export type Message = { id: string; text: string; files?: Attached[]; pick?: Pick }
type Saved = { draft: string; sent: Message[]; files?: Attached[]; pick?: Pick }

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
    if (saved.draft === '' && saved.sent.length === 0 && !saved.files?.length && !saved.pick?.model && !saved.pick?.effort) localStorage.removeItem(keyOf(chat))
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

// Puts words into the message box of a chat, where there is one.
const boxes = new Map<string, (text: string) => void>()
export const canFill = (chat: string) => boxes.has(chat)
export const fill = (chat: string, text: string) => boxes.get(chat)?.(text)

// Puts a message that is not to be sent back where it was written.
const returns = new Map<string, (id: string, text: string) => void>()
export const giveBack = (chat: string, id: string, text: string) => returns.get(chat)?.(id, text)

export function Composer({ chat, run, shownIds, isOnline, onSent, isNew = false, hint = 'Reply to Claude', deliver = m => sendMessage(chat, m) }: {
  chat: string
  run: RunView | null
  shownIds: Set<string | undefined>
  isOnline: boolean
  onSent: (message: Message) => void
  // It becomes a chat with this message, which needs words then.
  isNew?: boolean
  hint?: string
  deliver?: (message: Outgoing) => Promise<unknown>
}) {
  const [text, setText] = useState(() => read(chat).draft)
  const [error, setError] = useState('')
  const [isSending, setSending] = useState(false)
  const [now, setNow] = useState<Settings>()
  const [pick, setPick] = useState<Pick>(() => read(chat).pick ?? {})
  const [isPicking, setPicking] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const [isAdding, setAdding] = useState(false)
  const attached = useAttachments(read(chat).files ?? [], files => write(chat, { ...read(chat), files }))
  // The same try keeps its id, so sending again can't deliver it twice.
  const attempt = useRef<{ id: string; what: string } | undefined>(undefined)
  const isRunning = run !== null && run.state !== 'failed'

  const edit = (value: string) => {
    setText(value)
    write(chat, { ...read(chat), draft: value })
  }

  useEffect(() => {
    boxes.set(chat, words => {
      const { draft } = read(chat)
      edit([draft.trimEnd(), words].filter(Boolean).join('\n\n'))
      box.current?.focus()
    })
    return () => void boxes.delete(chat)
  }, [])
  useEffect(() => {
    // One sent from another phone is not known here, but its words are.
    returns.set(chat, (id, words) => restore([read(chat).sent.find(m => m.id === id) ?? { id, text: words }]))
    return () => void returns.delete(chat)
  })

  useLayoutEffect(() => {
    const el = box.current!
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text])

  // Known again after each run: that is when the transcript has it.
  useEffect(() => {
    if (!isNew && !isRunning && isOnline) loadSettings(chat).then(setNow, () => undefined)
  }, [isRunning, isOnline])

  const choose = (value: Pick) => {
    setPick(value)
    write(chat, { ...read(chat), pick: value })
  }

  const restore = (back: Message[]) => {
    const saved = read(chat)
    const draft = [...back.map(m => m.text), saved.draft].filter(Boolean).join('\n\n')
    write(chat, { ...saved, draft, sent: saved.sent.filter(m => !back.some(b => b.id === m.id)) })
    setText(draft)
    const files = [...back.flatMap(m => m.files ?? []), ...(saved.files ?? [])].slice(0, 10)
    if (files.length > 0) attached.reset(files)
    const lost = back.find(m => m.pick)?.pick
    if (lost) choose(lost)
  }

  // What Claude never got comes back into the box, once.
  useEffect(() => {
    const saved = read(chat)
    if (saved.sent.length === 0) return
    const back = run?.state === 'failed' ? saved.sent.filter(m => run.unsent.includes(m.id) && !shownIds.has(m.id)) : []
    const done = new Set(back.map(m => m.id))
    const sent = saved.sent.filter(m => !done.has(m.id) && !shownIds.has(m.id))
    if (sent.length === saved.sent.length) return
    write(chat, { ...saved, sent })
    if (back.length > 0) restore(back)
  }, [run, shownIds])

  const isEmpty = text.trim() === '' && (isNew || attached.items.length === 0)
  const canSend = !isEmpty && !isSending && !attached.isBusy && !attached.hasFailed && isOnline

  const send = async () => {
    const value = text.trim()
    if (!canSend) return
    const files = attached.items.map(({ id, name, isImage }) => ({ id, name, isImage }))
    // A run that is going keeps its model.
    const choice = isRunning ? {} : pick
    const what = JSON.stringify([hint, value, files.map(f => f.id), choice])
    if (attempt.current?.what !== what) attempt.current = { id: newId(), what }
    const message: Message = { id: attempt.current.id, text: value, ...(files.length > 0 ? { files } : {}), ...(choice.model || choice.effort ? { pick: choice } : {}) }
    setSending(true)
    setError('')
    // Saved before it goes: the answer may never reach a phone that sleeps.
    write(chat, { ...read(chat), draft: text, sent: [...read(chat).sent.filter(m => m.id !== message.id), message].slice(-20) })
    try {
      await deliver({ id: message.id, text: value, files: files.map(f => f.id), model: choice.model, effort: choice.effort })
      attempt.current = undefined
      write(chat, { ...read(chat), draft: '' })
      setText('')
      attached.reset([])
      if (!isRunning) choose({})
      if (choice.model || choice.effort) setNow(old => ({ model: choice.name ?? old?.model, effort: choice.effort ?? old?.effort }))
      onSent(message)
    } catch (e) {
      write(chat, { ...read(chat), draft: text, sent: read(chat).sent.filter(m => m.id !== message.id) })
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

  const onPaste = (e: ClipboardEvent) => {
    const files = [...(e.clipboardData?.files ?? [])]
    if (files.length === 0) return
    e.preventDefault()
    attached.add(files)
  }

  const shownError = error || attached.problem || (run?.state === 'failed' ? run.error : '')
  return (
    <div class="composer">
      <p class="error" aria-live="polite">{shownError}</p>
      {isNew && attached.items.length > 0 && text.trim() === '' && <p class="sub">Write a few words to start the chat.</p>}
      <div class="compose">
        <Attachments of={attached} isLocked={isSending} />
        <textarea ref={box} rows={1} placeholder={isRunning ? 'Add a message for after this' : hint} aria-label="Message"
          value={text} readOnly={isSending} onInput={e => { edit(e.currentTarget.value); setError('') }} onKeyDown={onKey} onPaste={onPaste} />
        <div class="compose-tools">
          <button class="attach" aria-label="Attach photos or files" disabled={isSending || !isOnline} onClick={() => setAdding(true)}><Icon d={PLUS} /></button>
          <button class="tool model" disabled={isRunning || isSending || !isOnline} aria-label={`Model and effort: ${describe(now, pick)}`} onClick={() => setPicking(true)}>
            <span>{describe(now, pick).replace(/ effort$/, '')}</span><Chevron />
          </button>
          <ApprovalButton isOnline={isOnline} />
          {(!isEmpty || !isRunning) && (
            <button class="send" aria-label="Send" onClick={send} disabled={!canSend}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16V4M4.5 9.5 10 4l5.5 5.5" /></svg>
            </button>
          )}
          {isRunning && <button class="stop" onClick={stop} disabled={run.state === 'stopping'}>Stop</button>}
        </div>
      </div>
      {isAdding && <AddSheet onAdd={files => { setAdding(false); attached.add(files) }} onClose={() => setAdding(false)} />}
      {isPicking && <ModelSheet now={now} pick={pick} onPick={choose} onClose={() => setPicking(false)} />}
    </div>
  )
}

import type { ComponentChildren } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { highlight } from './highlight'
import { buzz } from './native'
import { Sheet } from './ui'

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Refused, or a page without HTTPS: the older way still works there.
  }
  const from = document.activeElement as HTMLElement | null
  const box = document.createElement('textarea')
  box.value = text
  box.readOnly = true
  box.className = 'sr'
  // Outside an open sheet nothing can be selected.
  const parent = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body
  parent.append(box)
  box.select()
  let isDone = false
  try {
    isDone = document.execCommand('copy')
  } catch {
    // Not there either.
  }
  box.remove()
  from?.focus({ preventScroll: true })

  return isDone
}

// Copies, and says so for a while. Where copying fails, the text opens to be
// selected by hand.
function useCopy(text: string, ms: number) {
  const [isCopied, setCopied] = useState(false)
  const [isSelecting, setSelecting] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const run = async () => {
    const isDone = await copy(text)
    if (isDone) buzz('done')
    setCopied(isDone)
    setSelecting(!isDone)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), ms)
  }

  return { run, isCopied, select: () => setSelecting(true), sheet: isSelecting && <SelectSheet text={text} onClose={() => setSelecting(false)} /> }
}

const Icon = ({ isCopied }: { isCopied: boolean }) => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    {isCopied ? <path d="m4.5 10.5 3.5 3.5 7.5-8" /> : <path d="M9 7h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM4.5 13A1.5 1.5 0 0 1 3 11.5V5a2 2 0 0 1 2-2h6.5A1.5 1.5 0 0 1 13 4.5" />}
  </svg>
)

// Code, a command or its output. `isPart`: the rest has not been loaded.
export function Code({ text, look, language, label = language, isPart = false }: { text: string; look?: string; language?: string; label?: string; isPart?: boolean }) {
  const parts = useMemo(() => highlight(text, language), [text, language])
  const { run, isCopied, sheet } = useCopy(text, 2000)
  return (
    <div class="code">
      <button class="copy" onClick={() => void run()}>{label && <span class="language">{label}</span>}<Icon isCopied={isCopied} /><span aria-live="polite">{isCopied ? 'Copied' : isPart ? 'Copy the part shown' : 'Copy'}</span></button>
      <pre tabIndex={0} class={look}><code>{parts.map(p => (p.kind ? <span class={`code-${p.kind}`}>{p.text}</span> : p.text))}</code></pre>
      {sheet}
    </div>
  )
}

// A name or command within a sentence: a tap on it copies it.
export function Snippet({ text }: { text: string }) {
  const { run, isCopied, sheet } = useCopy(text, 1500)
  const onTap = (e: Event) => {
    // In a link the tap opens the link, and selecting by hand is no tap.
    if ((e.currentTarget as Element).closest('a') || getSelection()?.isCollapsed === false) return
    void run()
  }
  return (
    <>
      <code class={isCopied ? 'tap done' : 'tap'} role="button" tabIndex={0} title="Copy" onClick={onTap} onKeyDown={e => { if (e.key === 'Enter') onTap(e) }}>{text}</code>
      {isCopied && <span class="sr" role="status">Copied</span>}
      {sheet}
    </>
  )
}

export function CopyLine({ text, label = 'Copy', children }: { text: string; label?: string; children?: ComponentChildren }) {
  const { run, isCopied, select, sheet } = useCopy(text, 6000)
  return (
    <>
      <div class="copy-line">
        <button onClick={() => void run()}><Icon isCopied={isCopied} /><span aria-live="polite">{isCopied ? 'Copied' : label}</span></button>
        {isCopied && <button onClick={select}>Select a part</button>}
        {!isCopied && children}
      </div>
      {sheet}
    </>
  )
}

export function SelectSheet({ text, onClose }: { text: string; onClose: () => void }) {
  const box = useRef<HTMLTextAreaElement>(null)
  const [part, setPart] = useState('')
  const [said, setSaid] = useState('')
  useEffect(() => {
    // Opening moves the caret, and with it the view, to the end.
    box.current?.setSelectionRange(0, 0)
    box.current?.scrollTo(0, 0)
  }, [])

  const look = () => {
    const el = box.current
    if (el) setPart(el.value.slice(el.selectionStart, el.selectionEnd))
  }
  useEffect(() => {
    document.addEventListener('selectionchange', look)
    return () => document.removeEventListener('selectionchange', look)
  }, [])

  const onCopy = async () => {
    if (await copy(part)) (buzz('done'), onClose())
    else setSaid("Your browser didn't allow copying. Hold the selected text and choose Copy.")
  }

  return (
    <Sheet titleId="select-title" look="select" onClose={onClose}>
      <header><div><h2 id="select-title">Select a part</h2><p class="sub">Hold a word, then drag the handles.</p></div></header>
      <textarea ref={box} readOnly inputMode="none" aria-label="Text to select from" value={text} onSelect={look} />
      <footer>
        <p class="error" aria-live="polite">{said}</p>
        <div class="pair-of">
          <button class="button" onClick={onClose}>Close</button>
          <button class="button main" disabled={part === ''} onClick={() => void onCopy()}>Copy selected</button>
        </div>
      </footer>
    </Sheet>
  )
}

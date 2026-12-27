import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TerminalEvent, TerminalRun } from '../shared/types'
import { MAX_TERMINALS } from '../shared/types'
import { ApiError, openTerminals, terminal } from './api'
import { newId } from './ids'
import { buzz } from './native'
import { Icon, Loading, PLUS, Sheet } from './ui'

const KEEP = 100_000
// Progress that is drawn over and over on one line shows as it is last.
const flat = (text: string) => text.replace(/\r+\n/g, '\n').replace(/[^\n]*\r(?=[^\n])/g, '').replace(/\n+$/, '')
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

function Ran({ run, isMoved, isNew }: { run: TerminalRun; isMoved: boolean; isNew: boolean }) {
  const text = flat(run.text)
  return (
    <div class={isNew ? 'ran arrive' : 'ran'}>
      {isMoved && <p class="sub">In {run.cwd}</p>}
      <pre class="ran-command">{run.command}</pre>
      {run.isCut && <p class="sub">Only the end is kept</p>}
      {text && <pre>{text}</pre>}
      {run.code === undefined ? <p class="working"><span class="pulse" aria-hidden="true" />Running</p>
        : run.isStopped ? <p class="sub">Stopped</p>
          : run.code !== 0 ? <p class="sub bad">Ended with error code {run.code}</p>
            : !text && <p class="sub">Done, with nothing to say</p>}
    </div>
  )
}

function Screen({ chat, n, onRunning, onGone }: { chat: string; n: number; onRunning: (isRunning: boolean) => void; onGone: () => void }) {
  const [runs, setRuns] = useState<TerminalRun[]>()
  const [cwd, setCwd] = useState('')
  const [isOnline, setOnline] = useState(true)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [isBusy, setBusy] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const atEnd = useRef(true)
  // The one to send again after a bad line, so that it can't run twice.
  const sent = useRef<{ id: string; text: string } | undefined>(undefined)
  // How far back in what was typed before.
  const back = useRef(0)
  const isRunning = runs?.at(-1) !== undefined && runs.at(-1)!.code === undefined
  // Those that were there when it opened don't come in one by one.
  const old = useRef<Set<string>>(undefined)
  if (runs) old.current ??= new Set(runs.map(r => r.id))
  useEffect(() => onRunning(isRunning), [isRunning])

  useEffect(() => {
    let source: EventSource | undefined
    let retry: number | undefined
    const on = (e: TerminalEvent) => {
      if (e.k === 'all') (setRuns(e.runs), setCwd(e.cwd))
      else if (e.k === 'closed') onGone()
      else if (e.k === 'run') setRuns(old => [...(old ?? []).filter(r => r.id !== e.run.id), e.run].slice(-30))
      else if (e.k === 'out') setRuns(old => old?.map(r => (r.id === e.id ? { ...r, text: (r.text + e.text).slice(-KEEP) } : r)))
      else {
        const { k, id, cwd: where, ...end } = e
        setRuns(old => old?.map(r => (r.id === id ? { ...r, ...end } : r)))
        setCwd(where)
        buzz(e.code === 0 || e.isStopped ? 'done' : 'error')
      }
    }
    const open = () => {
      clearTimeout(retry)
      source?.close()
      if (document.visibilityState === 'hidden') return
      source = new EventSource(`/api/chats/${chat}/terminal?n=${n}`)
      source.onopen = () => setOnline(true)
      source.onmessage = e => on(JSON.parse(e.data))
      source.onerror = () => {
        source?.close()
        setOnline(false)
        retry = window.setTimeout(open, 2000)
      }
    }
    open()
    document.addEventListener('visibilitychange', open)
    return () => {
      document.removeEventListener('visibilitychange', open)
      clearTimeout(retry)
      source?.close()
    }
  }, [])
  useLayoutEffect(() => {
    if (atEnd.current) scroller.current?.scrollTo(0, scroller.current.scrollHeight)
  }, [runs])
  useEffect(() => {
    const watcher = new ResizeObserver(() => atEnd.current && scroller.current?.scrollTo(0, scroller.current.scrollHeight))
    watcher.observe(scroller.current!)
    return () => watcher.disconnect()
  }, [])

  const ask = async (what: Parameters<typeof terminal>[2]) => {
    setBusy(true)
    setError('')
    try {
      await terminal(chat, n, what)
      return true
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
      return false
    } finally {
      setBusy(false)
    }
  }
  const send = async () => {
    if (isBusy || (!isRunning && !text.trim())) return
    atEnd.current = true
    if (!isRunning && sent.current?.text !== text) sent.current = { id: newId(), text }
    buzz('tick')
    if (!(await ask(isRunning ? { what: 'type', text } : { what: 'run', id: sent.current!.id, text }))) return
    sent.current = undefined
    back.current = 0
    setText('')
  }
  const earlier = () => {
    const said = [...new Set((runs ?? []).map(r => r.command).reverse())]
    if (said.length === 0) return
    setText(said[back.current++ % said.length]!)
    input.current?.focus()
  }

  return (
    <>
      <div class="sheet-body terminal" ref={scroller} onScroll={() => { const el = scroller.current; if (el) atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}>
        {!runs && isOnline && <Loading what="Opening the terminal" />}
        {!isOnline && <p class="error" role="status">Can't reach your PC. Trying again.</p>}
        {runs?.length === 0 && <p class="sub">Commands run in PowerShell on your PC, right away and without asking. They go on when you leave this, until you close the terminal.</p>}
        {runs?.map((r, i) => <Ran key={r.id} run={r} isMoved={i > 0 && runs[i - 1]!.cwd !== r.cwd} isNew={!old.current?.has(r.id)} />)}
      </div>
      <footer class="terminal-foot">
        <p class="error" aria-live="polite">{error}</p>
        <p class="sub one-line">{isRunning ? 'What you type goes to the running command' : cwd}</p>
        <form onSubmit={e => { e.preventDefault(); void send() }}>
          {!isRunning && <button type="button" class="button round" aria-label="Earlier command" disabled={!runs?.length} onClick={earlier}><Icon d="M10 16V4M4.5 9.5 10 4l5.5 5.5" /></button>}
          {isRunning && <button type="button" class="button round" aria-label="Stop the command" disabled={isBusy} onClick={() => void ask({ what: 'stop' })}><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="5.5" y="5.5" width="9" height="9" rx="1.5" fill="currentColor" /></svg></button>}
          <input ref={input} class="field" aria-label={isRunning ? 'Answer' : 'Command'} placeholder={isRunning ? 'Type an answer' : `Command in ${nameOf(cwd) || 'this folder'}`} value={text} maxLength={8000}
            autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck={false} enterkeyhint="send" onInput={e => setText(e.currentTarget.value)} />
          <button class="button round go" aria-label={isRunning ? 'Send' : 'Run'} disabled={isBusy || !runs || (!isRunning && !text.trim())}><Icon d="M4.5 10h11M10.5 5l5 5-5 5" /></button>
        </form>
      </footer>
    </>
  )
}

function CloseSheet({ chat, n, onDone, onClose }: { chat: string; n: number; onDone: () => void; onClose: () => void }) {
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = () => {
    setBusy(true)
    setError('')
    terminal(chat, n, { what: 'close' }).then(onDone, e => {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
      setBusy(false)
    })
  }
  return (
    <Sheet titleId="close-title" isStuck={isBusy} onClose={onClose}>
      <header><div><h2 id="close-title">Close terminal {n}?</h2><p class="sub">A command is still running in it. Closing stops it.</p></div></header>
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        <button class="button danger" disabled={isBusy} onClick={go}>{isBusy ? 'Closing' : 'Stop and close'}</button>
        <button class="button" disabled={isBusy} onClick={onClose}>Keep it</button>
      </footer>
    </Sheet>
  )
}

// The one that was looked at last, in each chat.
const lastSeen = new Map<string, number>()

export function TerminalSheet({ chat, first, onClose }: { chat: string; first?: number; onClose: () => void }) {
  const [open, setOpen] = useState<number[]>()
  const [n, setN] = useState(first ?? 1)
  const [isRunning, setRunning] = useState(false)
  const [isAsking, setAsking] = useState(false)
  const [error, setError] = useState('')
  const pick = (to: number) => {
    lastSeen.set(chat, to)
    setError('')
    setN(to)
  }
  useEffect(() => {
    // Without an answer, the terminal itself says what is wrong and tries again.
    openTerminals(chat).catch((): number[] => []).then(all => {
      const last = first ?? lastSeen.get(chat)
      const to = last && all.includes(last) ? last : (all[0] ?? 1)
      setOpen(all.length > 0 ? all : [1])
      pick(to)
    })
  }, [])
  // Closed here or on another phone. Both can tell.
  const gone = (which: number) => {
    setAsking(false)
    const left = open!.filter(i => i !== which)
    if (left.length === 0) return onClose()
    setOpen(left)
    if (which === n) pick(left.findLast(i => i < which) ?? left[0]!)
  }
  const close = () => {
    if (isRunning) return setAsking(true)
    terminal(chat, n, { what: 'close' }).then(() => gone(n), e => setError(e instanceof ApiError ? e.message : "Can't reach your PC. Try again."))
  }
  const add = () => {
    const free = Array.from({ length: MAX_TERMINALS }, (_, i) => i + 1).find(i => !open!.includes(i))!
    setOpen([...open!, free].sort())
    pick(free)
  }
  return (
    <Sheet titleId="terminal-title" look="tall" onClose={onClose}>
      <header>
        <div><h2 id="terminal-title">Terminal</h2></div>
        <button class="hide words" disabled={!open} onClick={() => void terminal(chat, n, { what: 'clear' }).catch(() => undefined)}>Clear</button>
      </header>
      <div class="tabs">
        {open && <>
          <div role="group" aria-label="Terminals">
            {open.map(i => <button key={i} aria-pressed={i === n} aria-label={`Terminal ${i}`} onClick={() => pick(i)}>{i}</button>)}
            {open.length < MAX_TERMINALS && <button key="add" aria-label="Another terminal" onClick={add}><Icon d={PLUS} /></button>}
          </div>
          <button class="quiet" aria-label={`Close terminal ${n}`} onClick={close}>Close terminal</button>
        </>}
      </div>
      {error && <p class="error tabs-error" role="status">{error}</p>}
      {open ? <Screen key={n} chat={chat} n={n} onRunning={setRunning} onGone={() => gone(n)} /> : <div class="sheet-body"><Loading what="Opening the terminal" /></div>}
      {isAsking && <CloseSheet chat={chat} n={n} onDone={() => gone(n)} onClose={() => setAsking(false)} />}
    </Sheet>
  )
}

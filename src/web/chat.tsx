import { Family } from './family'
import { glide } from './glide'
import { memo } from 'preact/compat'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Append, Chat, Cut, Delta, DiffLine, Item, RunView, Sent } from '../shared/types'
import { play } from '../shared/steps'
import type { Steps } from '../shared/steps'
import { ApiError, loadLine, loadPage, loadSteps, sendNow, unsend } from './api'
import type { Connection } from './api'
import { ChatActions, MessageActions } from './actions'
import { Composer, giveBack } from './composer'
import { Code, CopyLine } from './copy'
import { OpenFile, SentFiles, WithFiles } from './files'
import { Images } from './image'
import { Markdown } from './markdown'
import { buzz, useHold } from './native'
import { doingNow, StepList, Working } from './progress'
import { Picks, QuestionRow } from './question'
import { AskSheet } from './sheet'
import { TakeOver } from './takeover'
import { ToolSheet } from './tools'
import type { Tool } from './tools'
import { BRANCH, Chevron, Fold, Icon, Loading, Offline, TopBar } from './ui'
import { openQuestion, summarize, toRows } from './rows'
import type { Call, Row } from './rows'

const SHORT_DIFF = 8
const MANY = 900
const KEEP = 400

export function Diff({ lines }: { lines: DiffLine[] }) {
  const mark = { add: '+', del: '−', same: '', gap: '' }
  const said = { add: 'Added: ', del: 'Removed: ', same: '', gap: '' }
  return (
    <div class="diff">
      {lines.map(l => l.kind === 'gap'
        ? <div class="gap" />
        : <div class={l.kind}><i aria-hidden="true">{mark[l.kind]}</i><span><span class="sr">{said[l.kind]}</span>{l.text || ' '}</span></div>)}
    </div>
  )
}

// Loads what was too long to send along.
function useFull(chat: string, call: Call) {
  const [full, setFull] = useState<Call>()
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  const isCut = !full && (call.tool.cut || call.result?.cut === true)
  const load = async () => {
    setState('busy')
    try {
      const [tool, result] = await Promise.all([loadLine(chat, call.tool.at), call.result && loadLine(chat, call.result.at)])
      setFull({
        tool: (tool.items.find(i => i.k === 'tool' && i.id === call.tool.id) as Call['tool']) ?? call.tool,
        result: (result?.items.find(i => i.k === 'result' && i.id === call.tool.id) as Call['result']) ?? call.result,
      })
      setState('idle')
    } catch {
      setState('failed')
    }
  }
  const more = isCut && (
    <button class="quiet" onClick={load} disabled={state === 'busy'}>
      {state === 'busy' ? 'Loading' : state === 'failed' ? "Couldn't load the rest. Try again" : 'Load the rest'}
    </button>
  )

  return { call: full ?? call, more }
}

function CallBody({ chat, call: given }: { chat: string; call: Call }) {
  const { call, more } = useFull(chat, given)
  return (
    <div class="call-body">
      {call.tool.detail && <Code text={call.tool.detail} isPart={call.tool.cut && !!more} />}
      {call.result?.text && <Code text={call.result.text} look={call.result.error ? 'out bad' : 'out'} isPart={call.result.cut && !!more} />}
      {call.result && <Images chat={chat} at={call.result.at} images={call.result.images} />}
      {!call.result && <p class="sub">No result yet</p>}
      {more}
    </div>
  )
}

function CallLine({ chat, call }: { chat: string; call: Call }) {
  const [isOpen, setOpen] = useState(false)
  return (
    <div>
      <button class="fold" aria-expanded={isOpen} onClick={e => glide(e.currentTarget, () => setOpen(!isOpen))}>
        <span>{call.tool.label}{call.result?.error && <em> (failed)</em>}</span><Chevron isOpen={isOpen} />
      </button>
      <Fold isOpen={isOpen}>{() => <CallBody chat={chat} call={call} />}</Fold>
    </div>
  )
}

const sameCall = (a: Call, b: Call) => a.tool === b.tool && a.result === b.result

const Tools = memo(function Tools({ chat, calls }: { chat: string; calls: Call[] }) {
  const [isOpen, setOpen] = useState(false)
  if (calls.length === 1) return <CallLine chat={chat} call={calls[0]!} />
  const failed = calls.filter(c => c.result?.error).length
  return (
    <div>
      <button class="fold" aria-expanded={isOpen} onClick={e => glide(e.currentTarget, () => setOpen(!isOpen))}>
        <span>{summarize(calls)}{failed > 0 && <em> ({failed} failed)</em>}</span><Chevron isOpen={isOpen} />
      </button>
      <Fold isOpen={isOpen} look="calls">{() => calls.map(c => <CallLine key={c.tool.id} chat={chat} call={c} />)}</Fold>
    </div>
  )
}, (a, b) => a.chat === b.chat && a.calls.length === b.calls.length && a.calls.every((c, i) => sameCall(c, b.calls[i]!)))

const Edit = memo(function Edit({ chat, call: given }: { chat: string; call: Call }) {
  const { call, more } = useFull(chat, given)
  const [isAll, setAll] = useState(false)
  // A whole new file has no patch, only what was written.
  const lines = call.result?.diff ?? call.tool.diff ?? []
  const added = lines.filter(l => l.kind === 'add').length
  const removed = lines.filter(l => l.kind === 'del').length
  const isLong = lines.length > SHORT_DIFF + 2
  const failed = call.result?.error
  const kept = lines.filter(l => l.kind !== 'del').map(l => l.text).join('\n')
  return (
    <div>
      <p class="edit-head"><span>{call.tool.label}{failed && <em> (failed)</em>}</span><span>{[added && `${added} added`, removed && `${removed} removed`].filter(Boolean).join(', ')}</span></p>
      <Diff lines={isLong && !isAll ? lines.slice(0, SHORT_DIFF) : lines} />
      {isLong && <button class="quiet" onClick={() => setAll(!isAll)}>{isAll ? 'Show less' : `Show all ${lines.length} lines`}</button>}
      {(isAll || !isLong) && more}
      {!more && !failed && kept && <CopyLine label="Copy new code" text={kept}><OpenFile chat={chat} at={call.tool.at} /></CopyLine>}
      {failed && call.result?.text && <Code text={call.result.text} look="out bad" />}
    </div>
  )
}, (a, b) => a.chat === b.chat && sameCall(a.call, b.call))

// Names only: the files themselves are on the PC.
const Files = ({ names }: { names: string[] }) => <>{names.map(name => <span class="sub">{name}</span>)}</>

// Waits until Claude has finished, unless it is sent now or taken back.
function Held({ chat, message, isFirst, canSend }: { chat: string; message: Sent; isFirst: boolean; canSend: boolean }) {
  const [busy, setBusy] = useState<'now' | 'not'>()
  const [error, setError] = useState('')
  const go = async (how: 'now' | 'not') => {
    setBusy(how)
    setError('')
    try {
      if (how === 'now') return await sendNow(chat, message.id)
      await unsend(chat, message.id)
      giveBack(chat, message.id, message.text)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
      setBusy(undefined)
    }
  }

  return (
    <div class="waiting-one">
      <div class="mine held">{message.text}<Files names={message.files} /></div>
      <p class="error" aria-live="polite">{error}</p>
      <div class="held-line">
        <span class="sub">{isFirst ? 'Goes next' : 'Waiting'}</span>
        <button class="not" disabled={!canSend || busy !== undefined} onClick={() => void go('not')}>Don't send</button>
        <button disabled={!canSend || busy !== undefined} onClick={() => void go('now')}>{busy === 'now' ? 'Sending' : 'Send now'}</button>
      </div>
    </div>
  )
}

const Prompt = memo(function Prompt({ chat, item }: { chat: string; item: Extract<Item, { k: 'user' }> }) {
  const [isHeld, setHeld] = useState(false)
  const hold = useHold(() => { if (item.text) setHeld(true) })
  return (
    <>
      <div class="mine" {...hold}>
        <Images chat={chat} at={item.at} images={item.images} />
        {item.text}
        <Files names={item.files ?? []} />
      </div>
      {isHeld && <MessageActions chat={chat} text={item.text} isMine onClose={() => setHeld(false)} />}
    </>
  )
})

const Answer = memo(function Answer({ chat, at, text }: { chat: string; at: number; text: string }) {
  const [isHeld, setHeld] = useState(false)
  const hold = useHold(() => setHeld(true))
  return (
    <div class="answer">
      <WithFiles chat={chat} at={at} text={text}><div {...hold}><Markdown text={text} /></div><CopyLine text={text} /></WithFiles>
      {isHeld && <MessageActions chat={chat} text={text} isMine={false} onClose={() => setHeld(false)} />}
    </div>
  )
})

// A session Claude started from here: a tap leads there.
function SessionRow({ chat, call, family }: { chat: string; call: Call; family: Chat[] }) {
  const said = call.result?.text ?? ''
  const it = family.find(c => c.parent === chat && (said.includes(c.id) || (c.appId !== undefined && said.includes(c.appId))))
  if (!it) return <CallLine chat={chat} call={call} />
  return (
    <a class="session-row" href={`#/chat/${it.id}`}>
      <span class="choice-icon"><Icon d={BRANCH} /></span>
      <span class="choice-text">{it.title}<span class="sub">{it.state === 'waiting' ? <span class="needs">Needs your answer</span> : it.state === 'working' ? 'Working in its own session' : 'Session started from here'}</span></span>
      <Icon d="m7.5 4 6 6-6 6" />
    </a>
  )
}

function RowView({ chat, row, openId, canPick, isNew, family, onSent }: { chat: string; family: Chat[]; row: Row; canPick: boolean; openId: string | undefined; isNew: boolean; onSent: () => void }) {
  // Decided once: what is there already doesn't arrive again.
  const [look] = useState(isNew ? 'arrive' : undefined)
  if (row.k === 'tools') return <div class={look}><Tools chat={chat} calls={row.calls} /></div>
  if (row.k === 'edit') return <div class={look}><Edit chat={chat} call={row.call} /></div>
  if (row.k === 'files') return <div class={look}><SentFiles chat={chat} at={row.call.tool.at} other={<CallLine chat={chat} call={row.call} />} /></div>
  if (row.k === 'session') return <div class={look}><SessionRow chat={chat} call={row.call} family={family} /></div>
  if (row.k === 'question') return <QuestionRow chat={chat} call={row.call} canAnswer={row.call.tool.id === openId} onSent={onSent} />
  if (row.item.k === 'user') return <Prompt chat={chat} item={row.item} />
  if (row.item.k === 'text') return <>
    <Answer chat={chat} at={row.item.at} text={row.item.text} />
    {canPick && <Picks chat={chat} text={row.item.text} onSent={onSent} />}
  </>

  return <p class="note">{row.item.k === 'note' && row.item.text}</p>
}

type Data = { items: Item[]; cuts: Cut[]; start: number; more: boolean }

export type ChatHooks = { append?: (a: Append) => void; reset?: () => void; run?: (run: RunView | null) => void; delta?: (d: Delta) => void }

export function ChatView({ id, chat, family, isOnline, connection, hooks }: {
  id: string
  chat: Chat | undefined
  // With those it belongs to, the first one first.
  family: Chat[]
  isOnline: boolean
  connection: Connection
  hooks: ChatHooks
}) {
  const [data, setData] = useState<Data>()
  const [error, setError] = useState<string>()
  // The PC could not be reached, as opposed to an answer that says no.
  const [isLost, setLost] = useState(false)
  const [isTaking, setTaking] = useState(false)
  const [run, setRun] = useState<RunView | null>(null)
  const [older, setOlder] = useState<'idle' | 'busy' | 'failed'>('idle')
  const [isAtEnd, setAtEnd] = useState(true)
  const [hasNew, setHasNew] = useState(false)
  const scroller = useRef<HTMLElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const isLoading = useRef(false)
  // Where the chat ended when it was opened.
  const opened = useRef(Infinity)
  const [isMenu, setMenu] = useState(false)
  const [tool, setTool] = useState<Tool>()
  // The task list when the chat was opened, and what has changed it since.
  const [before, setBefore] = useState<Steps>()
  const [stepped, setStepped] = useState<Item[]>([])
  // The height below the first message, to hold the view while older ones land above.
  const below = useRef<number | undefined>(undefined)

  const toEnd = (isSmooth = false) => {
    const el = scroller.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: isSmooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' })
  }

  const load = useCallback(async () => {
    setError(undefined)
    try {
      const page = await loadPage(id)
      setData({ items: page.items, cuts: page.cuts, start: page.start, more: page.more })
      atEnd.current = true
      opened.current = page.end
      setStepped([])
      loadSteps(id, page.end).then(setBefore, () => setBefore({ all: [], at: 0 }))
      connection.follow(id, page.end)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC.")
      // Tailscale answers with these for a PC where Claudia is not running.
      setLost(!(e instanceof ApiError) || [502, 503, 504].includes(e.status))
      // The list still updates, and tells when the PC is back.
      connection.follow(undefined)
    }
  }, [id])

  useEffect(() => {
    hooks.append = a => {
      if (!atEnd.current && a.items.length > 0) setHasNew(true)
      const changes = a.items.filter(i => 'step' in i && i.step)
      if (changes.length > 0) setStepped(old => [...old, ...changes])
      setData(d => {
        if (!d) return d
        let items = [...d.items, ...a.items]
        let { start, more } = d
        if (items.length > MANY && atEnd.current) {
          items = items.slice(-KEEP)
          // Whole lines only, so that loading older ones meets this one exactly.
          const first = items[0]!
          if (first.n > 0) items = items.filter(i => i.at !== first.at)
          start = items[0]!.at
          more = true
        }
        return { items, cuts: [...d.cuts, ...a.cuts], start, more }
      })
    }
    hooks.reset = () => void load()
    hooks.run = setRun
    hooks.delta = d => {
      if (!atEnd.current) setHasNew(true)
      setRun(r => {
        if (!r) return r
        const isKnown = r.partials.some(p => p.key === d.key)
        return { ...r, partials: isKnown ? r.partials.map(p => (p.key === d.key ? { ...p, text: p.text + d.text } : p)) : [...r.partials, { key: d.key, text: d.text }] }
      })
    }
    void load()
    return () => {
      hooks.append = hooks.reset = hooks.run = hooks.delta = undefined
      connection.follow(undefined)
    }
  }, [id])

  // A first load that failed goes again once the PC is back. That may never
  // have shown, when only this one request was lost.
  useEffect(() => {
    if (!isOnline || !error || data || !isLost) return
    const timer = setTimeout(() => void load(), 1500)
    return () => clearTimeout(timer)
  }, [isOnline, error])

  const loadOlder = useCallback(async (isRetry = false) => {
    if (!data?.more || isLoading.current || (older === 'failed' && !isRetry)) return
    isLoading.current = true
    setOlder('busy')
    try {
      const page = await loadPage(id, data.start)
      const el = scroller.current
      if (el) below.current = el.scrollHeight - el.scrollTop
      setData(d => d && { items: [...page.items, ...d.items], cuts: [...page.cuts, ...d.cuts], start: page.start, more: page.more })
      setOlder('idle')
    } catch {
      setOlder('failed')
    } finally {
      isLoading.current = false
    }
  }, [id, data, older])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !data) return
    if (atEnd.current) toEnd()
    else if (below.current !== undefined) el.scrollTop = el.scrollHeight - below.current
    below.current = undefined
    // A page can hold little to show; go on until the screen is full.
    if (data.more && el.scrollTop < 800) void loadOlder()
  }, [data])
  useLayoutEffect(() => {
    if (atEnd.current) toEnd()
  }, [run])

  // Text settling in, a fold opening or the keyboard must not lose the end.
  useEffect(() => {
    if (!content.current || !scroller.current) return
    const watcher = new ResizeObserver(() => atEnd.current && toEnd())
    watcher.observe(content.current)
    watcher.observe(scroller.current)
    return () => watcher.disconnect()
  }, [data === undefined])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const now = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    atEnd.current = now
    if (now !== isAtEnd) setAtEnd(now)
    if (now && hasNew) setHasNew(false)
    if (el.scrollTop < 800) void loadOlder()
  }

  // Even a little more below is reason not to follow the end.
  const afterFold = () => {
    const el = scroller.current
    if (!el) return
    const left = el.scrollHeight - el.scrollTop - el.clientHeight
    atEnd.current = left < 1
    setAtEnd(left < 60)
  }

  const rows = useMemo(() => (data ? toRows(data.items, data.cuts) : []), [data])
  // A session on the PC, as opposed to a message from here.
  const state = chat && !chat.isPhone ? chat.state : 'closed'
  useEffect(() => {
    if (state === 'closed') setTaking(false)
  }, [state])
  const shownIds = useMemo(() => new Set(data?.items.map(i => ('id' in i ? i.id : undefined))), [data])
  const isRunning = run !== null && run.state !== 'failed'
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !isRunning) buzz(run === null ? 'done' : 'error')
    wasRunning.current = isRunning
  }, [isRunning])
  const steps = useMemo(() => before && play(before, stepped as Extract<Item, { k: 'tool' }>[]), [before, stepped])
  const isWorking = isRunning || state === 'working' || state === 'waiting'
  const lastAsked = useMemo(() => data?.items.findLast(i => i.k === 'user')?.at ?? 0, [data])
  // One from long ago is no news.
  const hasSteps = steps !== undefined && steps.all.length > 0 && steps.at > lastAsked
  const doing = useMemo(() => doingNow(data?.items ?? []), [data])
  const since = useMemo(() => data?.items.findLast(i => i.k === 'user')?.time, [data])
  // The sheet shows it already.
  const isAsking = run?.asks.some(a => a.kind === 'question') === true
  // What the transcript shows already takes the place of these.
  const partials = run?.partials.filter(p => p.text.trim() !== '' && !(p.id && shownIds.has(p.id))) ?? []
  const messages = run?.messages.filter(m => !shownIds.has(m.id)) ?? []
  // Claude Code runs calls in order, so it asks about the first unanswered one.
  const asked = useMemo(() => {
    if (state !== 'waiting' || !data) return undefined
    const answered = new Set(data.items.map(i => (i.k === 'result' ? i.id : '')))
    const turn = data.items.findLastIndex(i => i.k === 'user')
    return data.items.slice(turn + 1).find(i => i.k === 'tool' && !answered.has(i.id))
  }, [state, data])

  const isQuestion = asked?.k === 'tool' && !!asked.questions?.length
  const openId = useMemo(() => openQuestion(data?.items ?? []), [data])
  const canAnswer = chat !== undefined && state === 'closed' && !isRunning && isOnline
  const onSent = () => { atEnd.current = true; toEnd() }

  return (
    <>
      <TopBar title={chat?.title ?? 'Chat'} about={chat?.folder}>
        {chat && <button class="back end" aria-label="More for this chat" onClick={() => setMenu(true)}><Icon d="M4.5 10h.01M10 10h.01M15.5 10h.01" /></button>}
      </TopBar>
      {family.length > 1 && <Family id={id} family={family} />}
      {!isOnline && <Offline />}
      <main class="scroll thread" ref={scroller} onScroll={onScroll} data-glider=".rows > *, .calls > *"
        // What was tapped stays under the finger, even at the end of the chat.
        onClickCapture={e => { if ((e.target as Element).closest('.fold')) { atEnd.current = false; requestAnimationFrame(afterFold) } }}>
        {error && !data && <div class="hint"><p>{error}</p><button class="button" onClick={load}>Try again</button></div>}
        {!error && !data && <Loading what="Loading messages" />}
        {data && (
          <div class="rows" ref={content}>
            {older === 'failed' && <button class="quiet" onClick={() => void loadOlder(true)}>Couldn't load older messages. Try again</button>}
            {data.more && older !== 'failed' && <p class="note">Loading older messages</p>}
            {rows.filter(row => !(isAsking && row.k === 'question' && !row.call.result)).map((row, i, all) => <RowView key={row.key} canPick={canAnswer && messages.length === 0 && i === all.length - 1} chat={id} family={family} row={row} openId={canAnswer ? openId : undefined} isNew={(row.k === 'tools' ? row.calls[0]!.tool.at : row.k === 'edit' || row.k === 'question' || row.k === 'session' || row.k === 'files' ? row.call.tool.at : row.item.at) >= opened.current} onSent={onSent} />)}
            {messages.filter(m => !m.isHeld).map(m => <div key={m.id} class="mine arrive">{m.text}<Files names={m.files} /></div>)}
            {partials.map(p => <Markdown key={p.key} text={p.text} />)}
            {hasSteps && <StepList steps={steps} isWorking={isWorking} />}
            {isRunning && <Working state={run.state} doing={partials.length > 0 ? 'Writing' : (doing ?? 'Thinking')} since={messages.some(m => !m.isHeld) ? undefined : since} />}
            {messages.filter(m => m.isHeld).map((m, i) => <Held key={m.id} chat={id} message={m} isFirst={i === 0} canSend={isOnline && run?.state !== 'stopping'} />)}
            {!data.more && rows.length === 0 && !isRunning && <p class="hint">Nothing has been said in this chat yet.</p>}
          </div>
        )}
      </main>
      {data && !isAtEnd && (
        <div class="latest"><button aria-label={hasNew ? 'New messages, go to the end' : 'Go to the end'} onClick={() => toEnd(true)}><Icon d="M10 4v12M4.5 10.5 10 16l5.5-5.5" />{hasNew && <i />}</button></div>
      )}
      {state !== 'closed' && (
        <div class={`status ${state}`} role="status">
          {state === 'working' && <p><span class="pulse" aria-hidden="true" /><span class="one-line">{doing ?? 'Working'}</span></p>}
          {state === 'working' && <p class="sub">On your PC</p>}
          {state === 'open' && <p>Open on your PC</p>}
          {state === 'waiting' && <>
            <p class="needs">Claude needs your answer on the PC</p>
            {isQuestion && <p class="sub">To answer from this phone, tap Continue here.</p>}
            {asked?.k === 'tool' && !isQuestion && <><p class="sub">{asked.label}</p>{asked.detail && <Code text={asked.detail} isPart={asked.cut} />}</>}
          </>}
          <button class="button" disabled={!isOnline} onClick={() => setTaking(true)}>Continue here</button>
        </div>
      )}
      {isMenu && chat && <ChatActions chat={chat} onTool={setTool} onClose={() => setMenu(false)} />}
      {tool && chat && <ToolSheet tool={tool} chat={chat} family={family} onClose={() => setTool(undefined)} />}
      {isTaking && state !== 'closed' && <TakeOver chat={id} state={state} isQuestion={isQuestion} onDone={() => setTaking(false)} onClose={() => setTaking(false)} />}
      {data && chat && state === 'closed' && (
        <Composer key={id} chat={id} run={run} shownIds={shownIds} isOnline={isOnline} onSent={onSent} />
      )}
      {run?.asks[0] && <AskSheet key={run.asks[0].id} chat={id} folder={chat?.folder ?? ''} ask={run.asks[0]} left={run.asks.length - 1} />}
    </>
  )
}

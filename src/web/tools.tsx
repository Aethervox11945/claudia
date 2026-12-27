import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Change, Changes, Chat, ChatFile, DiffLine, Entry, Task, Tasks } from '../shared/types'
import { ApiError, loadChange, loadChanges, loadFolder, loadLook, loadTask, loadTasks, startSide } from './api'
import { Diff } from './chat'
import { Code } from './copy'
import { FileSheet, PAGE, sizeOf } from './files'
import { glide, turn, useGlide } from './glide'
import { Picture } from './image'
import { newId } from './ids'
import { buzz } from './native'
import { TerminalSheet } from './terminal'
import { BRANCH, Chevron, Fold, Icon, Loading, MenuRow, Sheet } from './ui'

// What the Claude app keeps beside a chat: its changes, files, terminal and tasks.

const NEXT = 'm7.5 4 6 6-6 6'
const FOLDER = 'M2.75 15V5.25c0-.7.55-1.25 1.25-1.25h3.4l1.8 2H16c.7 0 1.25.55 1.25 1.25V15c0 .7-.55 1.25-1.25 1.25H4c-.7 0-1.25-.55-1.25-1.25Z'
const PLUS_MINUS = 'M4.25 3h11.5C16.44 3 17 3.56 17 4.25v11.5c0 .69-.56 1.25-1.25 1.25H4.25C3.56 17 3 16.44 3 15.75V4.25C3 3.56 3.56 3 4.25 3ZM7.5 8h5M10 5.5v5M7.5 13.5h5'
const PROMPT = 'm3.5 5 5 5-5 5M10.5 15h6'
const BUBBLE = 'M17 9.5a6.5 5.75 0 0 1-9.3 5.2L3.5 16l1.3-3.3A5.4 5.4 0 0 1 4 9.5a6.5 5.75 0 0 1 13 0Z'
const TASKS = 'M7 5 2.5 10 7 15M13 5l4.5 5-4.5 5M10 7l-2.5 3 2.5 3 2.5-3Z'

export type Tool = 'changes' | 'files' | 'terminal' | 'side' | 'tasks'
const said = (e: unknown) => (e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
const Counts = ({ added, removed }: { added: number; removed: number }) => (
  <span class="counts">{added > 0 && <span class="plus">+{added.toLocaleString()}</span>}{removed > 0 && <span class="minus">−{removed.toLocaleString()}</span>}</span>
)
const sum = (files: Change[]) => files.reduce((all, f) => ({ added: all.added + f.added, removed: all.removed + f.removed }), { added: 0, removed: 0 })

export function ToolRows({ chat, onPick }: { chat: Chat; onPick: (tool: Tool) => void }) {
  const [changes, setChanges] = useState<Changes>()
  const [running, setRunning] = useState(0)
  useEffect(() => {
    loadChanges(chat.id, false).then(setChanges, () => undefined)
    loadTasks(chat.id).then(t => setRunning(t.terminals.length + t.tasks.filter(x => x.state === 'running').length), () => undefined)
  }, [])
  return (
    <>
      <MenuRow d={PLUS_MINUS} label="Changes" end={changes && <Counts {...sum(changes.files)} />} onPick={() => onPick('changes')} />
      <MenuRow d={FOLDER} label="Files" onPick={() => onPick('files')} />
      <MenuRow d={PROMPT} label="Terminal" onPick={() => onPick('terminal')} />
      <MenuRow d={BUBBLE} label="Side chat" onPick={() => onPick('side')} />
      <MenuRow d={TASKS} label="Background tasks" end={running > 0 && <span class="counts">{running} running</span>} onPick={() => onPick('tasks')} />
      <hr />
    </>
  )
}

// What moves when a row in one of these lists opens.
const ROWS = '.sheet-body > *, .group > li'

// A row that opens once it knows what to show, so it opens to its full height
// in one go. If that takes a while, it opens first and grows later.
function useRow(load: () => Promise<unknown> | undefined) {
  const row = useRef<HTMLLIElement>(null)
  const [isOpen, setOpen] = useState(false)
  const isComing = useRef(false)
  const put = (change: () => void) => (row.current ? glide(row.current, change) : change())
  const toggle = async () => {
    if (isComing.current) return
    if (!isOpen) {
      isComing.current = true
      await Promise.race([load(), new Promise(done => setTimeout(done, 250))])
      isComing.current = false
    }
    put(() => setOpen(!isOpen))
  }
  return { row, isOpen, toggle, put }
}

function ChangeRow({ chat, isBranch, file }: { chat: string; isBranch: boolean; file: Change }) {
  const [found, setFound] = useState<{ lines: DiffLine[]; left: number }>()
  const [error, setError] = useState('')
  const { row, isOpen, toggle, put } = useRow(() => {
    if (found) return
    setError('')
    return loadChange(chat, isBranch, file.path).then(f => put(() => setFound(f)), e => put(() => setError(said(e))))
  })
  const cut = file.path.lastIndexOf('/') + 1
  return (
    <li ref={row}>
      <button class="change" aria-expanded={isOpen} onClick={() => void toggle()}>
        <span class="choice-text">{file.path.slice(cut)}<span class="sub">{[file.kind === 'new' ? 'New' : file.kind === 'gone' ? 'Deleted' : '', file.path.slice(0, cut)].filter(Boolean).join(', ')}</span></span>
        <Counts {...file} /><Chevron isOpen={isOpen} />
      </button>
      <Fold isOpen={isOpen} look="change-body">{() => <>
        {error ? <p class="error">{error}</p> : !found ? <Loading what="Loading the changes" /> : found.lines.length === 0 ? <p class="sub">No text to show, or the file is very large.</p> : <Diff lines={found.lines} />}
        {found && found.left > 0 && <p class="sub">{found.left.toLocaleString()} more lines are on your PC.</p>}
      </>}</Fold>
    </li>
  )
}

function ChangesSheet({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const [isBranch, setBranch] = useState(false)
  // What is on screen stays there until the other list has come.
  const [found, setFound] = useState<Changes & { of: boolean }>()
  const [error, setError] = useState('')
  useEffect(() => {
    let isHere = true
    setError('')
    loadChanges(chat.id, isBranch).then(c => isHere && setFound({ ...c, of: isBranch }), e => isHere && (setFound(undefined), setError(said(e))))
    return () => void (isHere = false)
  }, [isBranch])
  const hasBranch = useRef(false)
  if (found?.hasBranch) hasBranch.current = true
  return (
    <Sheet titleId="changes-title" look="tall" onClose={onClose}>
      <header><div><h2 id="changes-title">Changes</h2><p class="sub">{[found?.branch ?? chat.folder, found?.files.length && `${found.files.length} ${found.files.length === 1 ? 'file' : 'files'}`].filter(Boolean).join(', ')}</p></div>{found && <Counts {...sum(found.files)} />}</header>
      {hasBranch.current && <div class="tabs wide" role="group" aria-label="Compare with"><button aria-pressed={!isBranch} onClick={() => setBranch(false)}>Not committed</button><button aria-pressed={isBranch} onClick={() => setBranch(true)}>Whole branch</button></div>}
      <div class="sheet-body" data-glider={ROWS}>
        {error && <p class="error">{error}</p>}
        {!found && !error && <Loading what="Looking for changes" />}
        {found && !found.isRepo && <p class="sub">This project doesn't use git, so there is nothing to compare with.</p>}
        {found?.isRepo && found.files.length === 0 && <p class="sub">{found.of ? 'This branch changes nothing.' : 'Everything is committed.'}</p>}
        {found && found.files.length > 0 && <ul key={String(found.of)} class="group flat shown">{found.files.map(f => <ChangeRow key={f.path} chat={chat.id} isBranch={found.of} file={f} />)}</ul>}
        {!!found?.left && <p class="sub">{found.left} more files are on your PC.</p>}
      </div>
    </Sheet>
  )
}

// Only if it takes a moment.
const WAIT = <span class="late" aria-hidden="true"><span class="pulse" /></span>

function FolderSheet({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const [at, setAt] = useState<{ way: string; entries: Entry[] }>()
  const [error, setError] = useState('')
  const [file, setFile] = useState<ChatFile>()
  // What was tapped and is still on its way.
  const [coming, setComing] = useState<string>()
  const asked = useRef(0)
  const body = useRef<HTMLDivElement>(null)
  // How far down each folder on the way here was scrolled.
  const tops = useRef(new Map<string, number>()).current
  const way = at?.way ?? ''

  // What is on screen stays until the next is there.
  const ask = <T,>(path: string, what: Promise<T>, then: (found: T) => void) => {
    const turnNo = ++asked.current
    setComing(path)
    setError('')
    what.then(found => { if (turnNo === asked.current) { setComing(undefined); then(found) } }, e => { if (turnNo === asked.current) { setComing(undefined); setError(said(e)) } })
  }
  const go = (to: string, isBack = false) => ask(to, loadFolder(chat.id, to), entries => {
    if (!at) return setAt({ way: to, entries })
    if (!isBack) tops.set(way, body.current?.scrollTop ?? 0)
    turn(body.current, isBack, () => setAt({ way: to, entries }), isBack ? tops.get(to) : 0)
  })
  useEffect(() => {
    go('')
    return () => void asked.current++
  }, [])
  const open = (e: Entry) => (e.isFolder ? go(e.path) : ask(e.path, loadLook(chat.id, e.path), setFile))
  const up = way.split('/').slice(0, -1).join('/')
  const address = file && `/api/chats/${chat.id}/open?path=${encodeURIComponent(file.path)}`
  return (
    <Sheet titleId="folder-title" look="tall" onClose={onClose}>
      <header><div><h2 id="folder-title" class="one-line">{way.split('/').at(-1) || chat.folder}</h2><p class="sub">{way || 'Project files'}</p></div></header>
      {error && <p class="error tabs-error" role="status">{error}</p>}
      <div class="sheet-body pages" ref={body}>
        {!at ? !error && <Loading what="Loading files" /> : <div class="page" key={way}>
          <ul class="group flat entries">
            {way && <li><button class="change" onClick={() => go(up, true)}><Icon d="M10 16V4M4.5 9.5 10 4l5.5 5.5" /><span class="choice-text">Up one folder</span>{coming === up && WAIT}</button></li>}
            {at.entries.map(e => <li key={e.path}><button class="change" onClick={() => open(e)}><Icon d={e.isFolder ? FOLDER : PAGE} /><span class="choice-text">{e.name}</span>{coming === e.path && WAIT}{e.isFolder ? <Icon d={NEXT} /> : <span class="sub">{sizeOf(e.size)}</span>}</button></li>)}
          </ul>
          {at.entries.length === 0 && <p class="sub">This folder is empty.</p>}
        </div>}
      </div>
      {file?.kind === 'text' && <FileSheet address={address!} file={file} onClose={() => setFile(undefined)} />}
      {file && file.kind !== 'text' && <Sheet titleId="one-title" look="file-sheet" onClose={() => setFile(undefined)}>
        <header><div><h2 id="one-title">{file.name}</h2><p class="sub">{sizeOf(file.size)}</p></div></header>
        <div class="sheet-body">{file.kind === 'image' ? <div class="pictures one"><Picture src={address!} label={`Open ${file.name}`} saveAs={file.name} /></div> : <p class="sub">This kind of file can't be shown here.</p>}</div>
        <footer><a class="button" href={`${address}&save=1`} download={file.name}>Save on this phone</a></footer>
      </Sheet>}
    </Sheet>
  )
}

function SideSheet({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const [text, setText] = useState('')
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const message = useRef(newId())
  const go = async () => {
    setBusy(true)
    setError('')
    try {
      const id = await startSide(chat.id, { id: message.current, text: text.trim() })
      buzz('done')
      onClose()
      location.hash = `#/chat/${id}`
    } catch (e) {
      setError(said(e))
      setBusy(false)
    }
  }
  return (
    <Sheet titleId="side-title" isStuck={isBusy} onClose={onClose}>
      <header><div><h2 id="side-title">Side chat</h2><p class="sub">It knows everything said here so far. Nothing from it comes back into this chat.</p></div></header>
      <div class="sheet-body"><textarea class="field area" aria-label="Your message" placeholder="Ask something on the side" rows={4} maxLength={20_000} value={text} onInput={e => { setText(e.currentTarget.value) }} /></div>
      <footer><p class="error" aria-live="polite">{error}</p><button class="button main" disabled={isBusy || !text.trim()} onClick={() => void go()}>{isBusy ? 'Starting' : 'Start side chat'}</button></footer>
    </Sheet>
  )
}

const STATES: Record<Task['state'], string> = { running: 'Running', done: 'Finished', failed: 'Failed', stopped: 'Stopped', ended: 'Ended with its session' }

function TaskRow({ chat, task }: { chat: string; task: Task }) {
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')
  const load = () => loadTask(chat, task.id).then(t => put(() => { setText(t); setError('') }), e => put(() => setError(said(e))))
  const { row, isOpen, toggle, put } = useRow(() => (task.hasOutput ? load() : undefined))
  const state = useRef(task.state)
  useEffect(() => {
    if (!isOpen || !task.hasOutput) return
    // It has ended since: once more, for the rest of it.
    if (state.current !== task.state) void load()
    state.current = task.state
    if (task.state !== 'running') return
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [isOpen, task.state])
  return (
    <li ref={row}>
      <button class="change" aria-expanded={isOpen} onClick={() => void toggle()}>
        <span class="choice-text">{task.label}<span class={task.state === 'failed' ? 'sub bad' : 'sub'}>{task.isAgent && 'Agent, '}{task.isAgent ? STATES[task.state].toLowerCase() : STATES[task.state]}</span></span>
        {task.state === 'running' && <span class="pulse" aria-hidden="true" />}<Chevron isOpen={isOpen} />
      </button>
      <Fold isOpen={isOpen} look="change-body">{() => <>
        {task.command && <Code text={task.command} />}
        {error && <p class="sub">{error}</p>}
        {!error && task.hasOutput && (text === undefined ? <Loading what="Loading its output" /> : text.trim() ? <Code text={text} look="out" /> : <p class="sub">No output yet.</p>)}
        {!task.hasOutput && !task.command && <p class="sub">Its result is in the chat once it has finished.</p>}
      </>}</Fold>
    </li>
  )
}

function Group({ title, children }: { title: string; children: ComponentChildren }) {
  return <section class="shown"><h3>{title}</h3><ul class="group flat">{children}</ul></section>
}

function TasksSheet({ chat, family, onTerminal, onClose }: { chat: Chat; family: Chat[]; onTerminal: (n: number) => void; onClose: () => void }) {
  const [all, setAll] = useState<Tasks>()
  const [error, setError] = useState('')
  const body = useRef<HTMLDivElement>(null)
  useGlide(body, all !== undefined)
  useEffect(() => {
    const load = () => { if (document.visibilityState === 'visible') loadTasks(chat.id).then(t => { setAll(t); setError('') }, e => setError(said(e))) }
    load()
    const timer = setInterval(load, 3000)
    return () => clearInterval(timer)
  }, [])
  const sessions = family.filter(c => c.parent === chat.id && (c.state === 'working' || c.state === 'waiting'))
  return (
    <Sheet titleId="tasks-title" look="tall" onClose={onClose}>
      <header><div><h2 id="tasks-title">Background tasks</h2></div></header>
      <div class="sheet-body" ref={body} data-glider={ROWS}>
        {error && <p class="error" role="status">{error}</p>}
        {!all && !error && <Loading what="Looking for tasks" />}
        {all && all.tasks.length + all.terminals.length + sessions.length === 0 && <p class="sub">Nothing runs in the background. Commands and agents that Claude leaves running show up here.</p>}
        {all && all.terminals.length > 0 && <Group title="In the terminal">{all.terminals.map(t => <li key={t.n}><button class="change" onClick={() => onTerminal(t.n)}><span class="choice-text">{t.command}<span class="sub">Running in terminal {t.n}</span></span><span class="pulse" aria-hidden="true" /><Icon d={NEXT} /></button></li>)}</Group>}
        {sessions.length > 0 && <Group title="Sessions started from here">{sessions.map(c => <li key={c.id}><a class="change" href={`#/chat/${c.id}`} onClick={onClose}><Icon d={BRANCH} /><span class="choice-text">{c.title}<span class="sub">{c.state === 'waiting' ? 'Needs your answer' : 'Working'}</span></span><Icon d={NEXT} /></a></li>)}</Group>}
        {all && all.tasks.length > 0 && <Group title="Started by Claude">{all.tasks.map(t => <TaskRow key={t.id} chat={chat.id} task={t} />)}</Group>}
      </div>
    </Sheet>
  )
}

export function ToolSheet({ tool, chat, family, onClose }: { tool: Tool; chat: Chat; family: Chat[]; onClose: () => void }) {
  const [terminal, setTerminal] = useState<number>()
  if (tool === 'terminal' || terminal) return <TerminalSheet chat={chat.id} first={terminal} onClose={onClose} />
  if (tool === 'changes') return <ChangesSheet chat={chat} onClose={onClose} />
  if (tool === 'files') return <FolderSheet chat={chat} onClose={onClose} />
  if (tool === 'side') return <SideSheet chat={chat} onClose={onClose} />
  return <TasksSheet chat={chat} family={family} onTerminal={setTerminal} onClose={onClose} />
}

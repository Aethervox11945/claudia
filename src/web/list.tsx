import { memo } from 'preact/compat'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Chat } from '../shared/types'
import { ChatActions } from './actions'
import { Arrange } from './arrange'
import { glide, useGlide } from './glide'
import { InstallCard } from './install'
import { useHold } from './native'
import { startIn } from './new'
import { orders, pins, projectPins, setOrder, toggleProjectPin } from './pins'
import { inOrder, lastOf, needsAnswer, toProjects, whenText } from './rows'
import type { Family, Project } from './rows'
import { unread } from './unread'
import { CROSS, Fold, Icon, Loading, MenuRow, MOVE, Offline, PIN, PLUS, Sheet } from './ui'

const FEW = 5
const MORE = 20
const NESTED = 3
// As many as anyone would put in order by hand.
const MOST = 30
const SAVED = 'projects'

// Which projects someone opened or closed by hand.
function readChoices(): Record<string, boolean> {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '')
    return saved && typeof saved === 'object' ? saved : {}
  } catch {
    return {}
  }
}

function ChatRow({ chat, about, onArrange }: { chat: Chat; about?: string; onArrange?: () => void }) {
  const [isHeld, setHeld] = useState(false)
  const hold = useHold(() => setHeld(true))
  const isNew = unread.use().includes(chat.id)
  return (
    <>
      <a class={`chat-row ${isNew ? 'new' : ''}`} href={`#/chat/${chat.id}`} {...hold}>
        <span class="line"><span class="title">{isNew && <span class="sr">New: </span>}{chat.title}</span><time>{whenText(chat.at)}</time></span>
        {chat.state === 'waiting' && <span class="needs">Needs your answer</span>}
        {chat.state === 'working' && <span class="sub"><span class="pulse" aria-hidden="true" />Working</span>}
        {chat.state === 'open' && <span class="sub">Open on your PC</span>}
        {chat.isArchived && <span class="sub">Archived</span>}
        {chat.state === 'closed' && !chat.isArchived && about && <span class="sub">{about}</span>}
      </a>
      {isHeld && <ChatActions chat={chat} onArrange={onArrange} onClose={() => setHeld(false)} />}
    </>
  )
}

// A chat, and under it what was started from it.
function FamilyRows({ family: { chat, nested }, onArrange }: { family: Family; onArrange?: () => void }) {
  const [isAll, setAll] = useState(false)
  const news = unread.use()
  const shown = isAll ? nested : nested.filter((c, i) => i < NESTED || c.state === 'waiting' || news.includes(c.id))
  return (
    <div data-glide={`chat ${chat.id}`}>
      <ChatRow chat={chat} onArrange={onArrange} />
      {nested.length > 0 && (
        <div class="folded"><div class="nested" role="group" aria-label={`Started from ${chat.title}`}>
          {shown.map(c => <ChatRow key={c.id} chat={c} />)}
          {nested.length > shown.length && <button class="more" onClick={e => glide(e.currentTarget, () => setAll(true))}>Show {nested.length - shown.length} more</button>}
        </div></div>
      )}
    </div>
  )
}

function ProjectActions({ project, isPinned, onArrange, onClose }: { project: Project; isPinned: boolean; onArrange: (list: string) => void; onClose: () => void }) {
  return (
    <Sheet titleId="project-title" onClose={onClose}>
      <header><div><h2 id="project-title" class="one-line">{project.name}</h2><p class="sub">Project</p></div></header>
      <div class="menu">
        <MenuRow d={PIN} label={isPinned ? 'Unpin project' : 'Pin project to the top'} onPick={() => { toggleProjectPin(project.key); onClose() }} />
        <MenuRow d={MOVE} label="Change the order of projects" onPick={() => { onClose(); onArrange(PROJECTS) }} />
        {project.families.length > 1 && <MenuRow d={MOVE} label="Change the order of its chats" onPick={() => { onClose(); onArrange(project.key) }} />}
        {project.path && <MenuRow d={PLUS} label="New chat in this project" onPick={() => { onClose(); startIn(project.path); location.hash = '#/new' }} />}
      </div>
    </Sheet>
  )
}

function ProjectGroup({ project, isOpen, isPinned, onToggle, onArrange }: { project: Project; isOpen: boolean; isPinned: boolean; onToggle: () => void; onArrange?: (list: string) => void }) {
  const [isHeld, setHeld] = useState(false)
  const hold = useHold(() => { if (onArrange) setHeld(true) })
  const [shown, setShown] = useState(FEW)
  const { name, hint, chats, families, state } = project
  const news = unread.use()
  const fresh = chats.filter(c => news.includes(c.id)).length
  // News is never behind "Show more".
  const visible = families.filter((f, i) => i < shown || [f.chat, ...f.nested].some(c => news.includes(c.id)))
  const left = families.length - visible.length
  return (
    <section class="project" data-glide={project.key}>
      <div class="project-head">
        <h2>
          <button aria-expanded={isOpen} {...hold} onClick={e => glide(e.currentTarget, () => { if (!isOpen) setShown(FEW); onToggle() })}>
            <svg class="folder" viewBox="0 0 20 20" aria-hidden="true">
              {isOpen
                ? <path d="M2.75 15.25V5.5A1.5 1.5 0 0 1 4.25 4h3.2l1.8 2h5.5a1.5 1.5 0 0 1 1.5 1.5v1M2.75 15.25l2-5.6a1.5 1.5 0 0 1 1.4-1.15h10.6a1 1 0 0 1 .95 1.3l-1.6 4.7a1.5 1.5 0 0 1-1.4 1H3.5a.75.75 0 0 1-.75-.25Z" />
                : <path d="M2.75 14.5v-9A1.5 1.5 0 0 1 4.25 4h3.2l1.8 2h6.5a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H4.25a1.5 1.5 0 0 1-1.5-1.5Z" />}
            </svg>
            <span class="project-name">{name}{hint && <span class="sub"> {hint}</span>}</span>
            {isPinned && <svg viewBox="0 0 20 20" role="img" aria-label="Pinned"><path d={PIN} /></svg>}
            {!isOpen && state === 'waiting' && <span class="needs">Needs you</span>}
            {!isOpen && state !== 'waiting' && fresh > 0 && <span class="needs">{fresh} new</span>}
            {!isOpen && state === 'working' && <span class="pulse" role="img" aria-label="Working" />}
            <span class="count" aria-label={`${chats.length} ${chats.length === 1 ? 'chat' : 'chats'}`}>{chats.length}</span>
          </button>
        </h2>
        {project.path && <a class="start" href="#/new" aria-label={`New chat in ${name}`} onClick={() => startIn(project.path)}>
          <Icon d={PLUS} />
        </a>}
      </div>
      <Fold isOpen={isOpen} look="project-chats">
        {() => <>
          {visible.map(f => <FamilyRows key={f.chat.id} family={f} onArrange={onArrange && families.length > 1 ? () => onArrange(project.key) : undefined} />)}
          {left > 0 && <button class="more" onClick={e => glide(e.currentTarget, () => setShown(n => n + MORE))}>Show {Math.min(left, MORE)} more</button>}
        </>}
      </Fold>
      {isHeld && onArrange && <ProjectActions project={project} isPinned={isPinned} onArrange={onArrange} onClose={() => setHeld(false)} />}
    </section>
  )
}

// What is put in order: a project's chats by its key, or one of these.
const PROJECTS = '*projects'
const PINNED = '*pinned'

// Only drawn anew for news of its own, not when a chat slides over it.
export const List = memo(function List({ chats, isOnline }: { chats: Map<string, Chat> | undefined; isOnline: boolean }) {
  const [query, setQuery] = useState('')
  const [choices, setChoices] = useState(readChoices)
  const [, tick] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => tick(n => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [])

  const [arranging, setArranging] = useState<string>()
  const pinnedProjects = projectPins.use()
  const order = orders.use()
  const pinned = pins.use().map(id => chats?.get(id)).filter(c => c !== undefined)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const isSearching = words.length > 0
  const found = useMemo(() => toProjects([...(chats?.values() ?? [])].filter(c => {
    const text = `${c.title} ${c.path}`.toLowerCase()
    // What was archived in the Claude app is out of the way, but can be found.
    return words.every(word => text.includes(word)) && (isSearching || !c.isArchived)
  })), [chats, query])
  const projects = useMemo(() => {
    if (isSearching) return found
    const all = inOrder(found, order.get(PROJECTS), p => p.key, p => p.at).map(p => {
      const own = order.get(p.key)
      if (!own) return p
      // Whatever the order, a chat that waits for an answer must not be missed.
      const families = inOrder(p.families, own, f => f.chat.id, lastOf)
      return { ...p, families: [...families.filter(needsAnswer), ...families.filter(f => !needsAnswer(f))] }
    })
    return [...all.filter(p => pinnedProjects.includes(p.key)), ...all.filter(p => !pinnedProjects.includes(p.key))]
  }, [found, order, pinnedProjects])
  const latest = Math.max(...projects.map(p => p.at))
  const list = useRef<HTMLElement>(null)
  const opened = useRef(new Set<string>())
  useGlide(list, !isSearching && chats !== undefined)
  const arranged = projects.find(p => p.key === arranging)

  const toggle = (key: string, isOpen: boolean) => {
    const next = { ...choices, [key]: !isOpen }
    setChoices(next)
    try {
      localStorage.setItem(SAVED, JSON.stringify(next))
    } catch {
      // Full or blocked: it holds until the app closes.
    }
  }

  return (
    <>
      <header class="home-top">
        <h1>Projects</h1>
        <a class="person" href="#/accounts" aria-label="Settings: accounts, notifications and devices">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3.25" /><path d="M3.75 16.5c.8-3 3.2-4.5 6.25-4.5s5.45 1.5 6.25 4.5" /></svg>
        </a>
      </header>
      {!isOnline && <Offline />}
      <main class="scroll home" ref={list} data-glider="[data-glide]">
        {!isSearching && <InstallCard />}
        {!chats && isOnline && <Loading what="Loading your chats" />}
        {chats && chats.size === 0 && <p class="hint">No chats yet. Start Claude Code on your PC and the chat shows up here.</p>}
        {chats && chats.size > 0 && projects.length === 0 && <p class="hint">No chat matches “{query.trim()}”.</p>}
        {!isSearching && pinned.length > 0 && (
          <section class="project" data-glide="*pinned">
            <h2 class="pinned"><Icon d={PIN} />Pinned</h2>
            <div class="project-chats">{pinned.map(c => <div key={c.id} data-glide={`pin ${c.id}`}><ChatRow chat={c} about={c.folder} onArrange={pinned.length > 1 ? () => setArranging(PINNED) : undefined} /></div>)}</div>
          </section>
        )}
        {projects.map(p => {
          // At first, the latest project is open, and any where something goes on.
          const isOpen = isSearching || (choices[p.key] ?? (opened.current.has(p.key) || p.at === latest || p.state !== 'closed'))
          // It doesn't close by itself when something else becomes the latest.
          if (isOpen && !isSearching) opened.current.add(p.key)
          return <ProjectGroup key={isSearching ? `found ${p.key}` : p.key} project={p} isOpen={isOpen} isPinned={pinnedProjects.includes(p.key)} onArrange={isSearching ? undefined : setArranging} onToggle={() => { if (!isSearching) toggle(p.key, isOpen) }} />
        })}
      </main>
      <div class="bar">
        <label class="search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" /></svg>
          <input type="search" placeholder="Search" aria-label="Search chats by title or folder" autocomplete="off" enterkeyhint="search"
            value={query} onInput={e => setQuery(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          {query && <button class="clear" aria-label="Clear search" onClick={() => setQuery('')}><Icon d={CROSS} /></button>}
        </label>
        <a class="person new-chat" href="#/new" aria-label="New chat" onClick={() => startIn(undefined)}>
          <Icon d={PLUS} />
        </a>
      </div>
      {arranging === PROJECTS && (
        <Arrange title="Order of projects" about="Drag the handles. New projects appear on top." entries={projects.map(p => ({ id: p.key, name: p.name, about: p.hint, isPinned: pinnedProjects.includes(p.key) }))}
          onOrder={ids => setOrder(PROJECTS, ids)} onReset={order.has(PROJECTS) ? () => setOrder(PROJECTS, undefined) : undefined} onClose={() => setArranging(undefined)} />
      )}
      {arranging === PINNED && (
        <Arrange title="Order of pinned chats" about="Drag the handles." entries={pinned.map(c => ({ id: c.id, name: c.title, about: c.folder }))}
          onOrder={ids => pins.set([...ids, ...pins.get().filter(id => !ids.includes(id))])} onClose={() => setArranging(undefined)} />
      )}
      {arranged && (
        <Arrange title={`Order in ${arranged.name}`} about="Drag the handles. New chats, and those that need your answer, appear on top." entries={arranged.families.slice(0, MOST).map(f => ({ id: f.chat.id, name: f.chat.title }))}
          onOrder={ids => setOrder(arranged.key, ids)} onReset={order.has(arranged.key) ? () => setOrder(arranged.key, undefined) : undefined} onClose={() => setArranging(undefined)} />
      )}
    </>
  )
})

import { useEffect, useMemo, useState } from 'preact/hooks'
import type { Chat } from '../shared/types'
import { ChatActions } from './actions'
import { InstallCard } from './install'
import { useHold } from './native'
import { startIn } from './new'
import { usePins } from './pins'
import { toProjects, whenText } from './rows'
import type { Family, Project } from './rows'
import { CROSS, Fold, Icon, Loading, Offline, PIN, PLUS } from './ui'

const FEW = 5
const MORE = 20
const NESTED = 3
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

function ChatRow({ chat, about }: { chat: Chat; about?: string }) {
  const [isHeld, setHeld] = useState(false)
  const hold = useHold(() => setHeld(true))
  return (
    <>
      <a class="chat-row" href={`#/chat/${chat.id}`} {...hold}>
        <span class="line"><span class="title">{chat.title}</span><time>{whenText(chat.at)}</time></span>
        {chat.state === 'waiting' && <span class="needs">Needs your answer</span>}
        {chat.state === 'working' && <span class="sub"><span class="pulse" aria-hidden="true" />Working</span>}
        {chat.state === 'open' && <span class="sub">Open on your PC</span>}
        {chat.state === 'closed' && about && <span class="sub">{about}</span>}
      </a>
      {isHeld && <ChatActions chat={chat} onClose={() => setHeld(false)} />}
    </>
  )
}

// A chat, and under it what was started from it.
function FamilyRows({ family: { chat, nested } }: { family: Family }) {
  const [isAll, setAll] = useState(false)
  const shown = isAll ? nested : nested.slice(0, NESTED)
  return (
    <>
      <ChatRow chat={chat} />
      {nested.length > 0 && (
        <div class="nested" role="group" aria-label={`Started from ${chat.title}`}>
          {shown.map(c => <ChatRow key={c.id} chat={c} />)}
          {nested.length > shown.length && <button class="more" onClick={() => setAll(true)}>Show {nested.length - shown.length} more</button>}
        </div>
      )}
    </>
  )
}

function ProjectGroup({ project, isOpen, onToggle }: { project: Project; isOpen: boolean; onToggle: () => void }) {
  const [shown, setShown] = useState(FEW)
  const { name, hint, chats, families, state } = project
  const left = families.length - shown
  return (
    <section class="project">
      <div class="project-head">
        <h2>
          <button aria-expanded={isOpen} onClick={() => { setShown(FEW); onToggle() }}>
            <svg class="folder" viewBox="0 0 20 20" aria-hidden="true">
              {isOpen
                ? <path d="M2.75 15.25V5.5A1.5 1.5 0 0 1 4.25 4h3.2l1.8 2h5.5a1.5 1.5 0 0 1 1.5 1.5v1M2.75 15.25l2-5.6a1.5 1.5 0 0 1 1.4-1.15h10.6a1 1 0 0 1 .95 1.3l-1.6 4.7a1.5 1.5 0 0 1-1.4 1H3.5a.75.75 0 0 1-.75-.25Z" />
                : <path d="M2.75 14.5v-9A1.5 1.5 0 0 1 4.25 4h3.2l1.8 2h6.5a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H4.25a1.5 1.5 0 0 1-1.5-1.5Z" />}
            </svg>
            <span class="project-name">{name}{hint && <span class="sub"> {hint}</span>}</span>
            {!isOpen && state === 'waiting' && <span class="needs">Needs you</span>}
            {!isOpen && state === 'working' && <span class="pulse" role="img" aria-label="Working" />}
            <span class="count" aria-label={`${chats.length} ${chats.length === 1 ? 'chat' : 'chats'}`}>{chats.length}</span>
          </button>
        </h2>
        <a class="start" href="#/new" aria-label={`New chat in ${name}`} onClick={() => startIn(project.path)}>
          <Icon d={PLUS} />
        </a>
      </div>
      <Fold isOpen={isOpen} look="project-chats">
        {() => <>
          {families.slice(0, shown).map(f => <FamilyRows key={f.chat.id} family={f} />)}
          {left > 0 && <button class="more" onClick={() => setShown(n => n + MORE)}>Show {Math.min(left, MORE)} more</button>}
        </>}
      </Fold>
    </section>
  )
}

export function List({ chats, isOnline }: { chats: Map<string, Chat> | undefined; isOnline: boolean }) {
  const [query, setQuery] = useState('')
  const [choices, setChoices] = useState(readChoices)
  const [, tick] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => tick(n => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [])

  const pins = usePins()
  const pinned = pins.map(id => chats?.get(id)).filter(c => c !== undefined)
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const isSearching = words.length > 0
  const projects = useMemo(() => toProjects([...(chats?.values() ?? [])].filter(c => {
    const text = `${c.title} ${c.path}`.toLowerCase()
    return words.every(word => text.includes(word))
  })), [chats, query])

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
      <main class="scroll home">
        {!isSearching && <InstallCard />}
        {!chats && isOnline && <Loading what="Loading your chats" />}
        {chats && chats.size === 0 && <p class="hint">No chats yet. Start Claude Code on your PC and the chat shows up here.</p>}
        {chats && chats.size > 0 && projects.length === 0 && <p class="hint">No chat matches “{query.trim()}”.</p>}
        {!isSearching && pinned.length > 0 && (
          <section class="project">
            <h2 class="pinned"><Icon d={PIN} />Pinned</h2>
            <div class="project-chats">{pinned.map(c => <ChatRow key={c.id} chat={c} about={c.folder} />)}</div>
          </section>
        )}
        {projects.map((p, i) => {
          // At first, the latest project is open, and any where something goes on.
          const isOpen = isSearching || (choices[p.key] ?? (i === 0 || p.state !== 'closed'))
          return <ProjectGroup key={isSearching ? `found ${p.key}` : p.key} project={p} isOpen={isOpen} onToggle={() => { if (!isSearching) toggle(p.key, isOpen) }} />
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
    </>
  )
}

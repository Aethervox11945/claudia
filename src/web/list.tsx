import { useEffect, useMemo, useState } from 'preact/hooks'
import type { Chat } from '../shared/types'
import { startIn } from './new'
import { toProjects, whenText } from './rows'
import type { Project } from './rows'

const FEW = 5
const MORE = 20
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

function ChatRow({ chat }: { chat: Chat }) {
  return (
    <a class="chat-row" href={`#/chat/${chat.id}`}>
      <span class="line"><span class="title">{chat.title}</span><time>{whenText(chat.at)}</time></span>
      {chat.state === 'waiting' && <span class="needs">Needs your answer</span>}
      {chat.state === 'working' && <span class="sub"><span class="pulse" aria-hidden="true" />Working</span>}
      {chat.state === 'open' && <span class="sub">Open on your PC</span>}
    </a>
  )
}

function ProjectGroup({ project, isOpen, onToggle }: { project: Project; isOpen: boolean; onToggle: () => void }) {
  const [shown, setShown] = useState(FEW)
  const { name, hint, chats, state } = project
  const left = chats.length - shown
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
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5v11M4.5 10h11" /></svg>
        </a>
      </div>
      {isOpen && (
        <div class="project-chats">
          {chats.slice(0, shown).map(c => <ChatRow key={c.id} chat={c} />)}
          {left > 0 && <button class="more" onClick={() => setShown(n => n + MORE)}>Show {Math.min(left, MORE)} more</button>}
        </div>
      )}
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
        <a class="person" href="#/accounts" aria-label="Accounts and devices">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3.25" /><path d="M3.75 16.5c.8-3 3.2-4.5 6.25-4.5s5.45 1.5 6.25 4.5" /></svg>
        </a>
      </header>
      {!isOnline && <p class="offline" role="status">Can't reach your PC. Trying again.</p>}
      <main class="scroll home">
        {!chats && isOnline && <p class="hint late">Loading your chats</p>}
        {chats && chats.size === 0 && <p class="hint">No chats yet. Start Claude Code on your PC and the chat shows up here.</p>}
        {chats && chats.size > 0 && projects.length === 0 && <p class="hint">No chat matches “{query.trim()}”.</p>}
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
            value={query} onInput={e => setQuery(e.currentTarget.value)} />
        </label>
        <a class="person new" href="#/new" aria-label="New chat" onClick={() => startIn(undefined)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg>
        </a>
      </div>
    </>
  )
}

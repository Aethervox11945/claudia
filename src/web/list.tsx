import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Chat } from '../shared/types'
import { whenText } from './rows'

const PAGE = 40
const ORDER = { waiting: 0, working: 1, open: 2, closed: 3 }

function ChatRow({ chat }: { chat: Chat }) {
  return (
    <a class="chat-row" href={`#/chat/${chat.id}`}>
      <span class="line"><span class="title">{chat.title}</span><time>{whenText(chat.at)}</time></span>
      {chat.state === 'waiting' && <span class="needs">Needs your answer</span>}
      <span class="sub">
        {chat.state === 'working' && <><span class="pulse" aria-hidden="true" />Working in </>}{chat.folder}
      </span>
    </a>
  )
}

export function List({ chats, isOnline }: { chats: Map<string, Chat> | undefined; isOnline: boolean }) {
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [, tick] = useState(0)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = setInterval(() => tick(n => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [])

  const { phone, open, recent, total } = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const all = [...(chats?.values() ?? [])].filter(c => {
      const text = `${c.title} ${c.path}`.toLowerCase()
      return words.every(word => text.includes(word))
    })
    return {
      phone: all.filter(c => c.isPhone).sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.at - a.at),
      open: all.filter(c => c.state !== 'closed' && !c.isPhone).sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.at - a.at),
      recent: all.filter(c => c.state === 'closed').sort((a, b) => b.at - a.at),
      total: all.length,
    }
  }, [chats, query])

  // Long lists grow as they are scrolled.
  const hasMore = recent.length > shown
  useEffect(() => {
    if (!end.current || !hasMore) return
    const watcher = new IntersectionObserver(seen => seen.some(s => s.isIntersecting) && setShown(n => n + PAGE), { rootMargin: '600px' })
    watcher.observe(end.current)
    return () => watcher.disconnect()
  }, [hasMore, shown])

  return (
    <>
      <main class="scroll">
        <h1>Chats</h1>
        {!isOnline && <p class="offline" role="status">Can't reach your PC. Trying again.</p>}
        {!chats && isOnline && <p class="hint late">Loading your chats</p>}
        {chats && chats.size === 0 && <p class="hint">No chats yet. Start Claude Code on your PC and the chat shows up here.</p>}
        {chats && chats.size > 0 && total === 0 && <p class="hint">No chat matches “{query.trim()}”.</p>}
        {phone.length > 0 && <section><h2>From your phone</h2>{phone.map(c => <ChatRow key={c.id} chat={c} />)}</section>}
        {open.length > 0 && <section><h2>Open on PC</h2>{open.map(c => <ChatRow key={c.id} chat={c} />)}</section>}
        {recent.length > 0 && <section><h2>Recent</h2>{recent.slice(0, shown).map(c => <ChatRow key={c.id} chat={c} />)}</section>}
        <div ref={end} />
      </main>
      <div class="bar">
        <label class="search">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" /></svg>
          <input type="search" placeholder="Search chats" aria-label="Search chats by title or folder" autocomplete="off" enterkeyhint="search"
            value={query} onInput={e => { setQuery(e.currentTarget.value); setShown(PAGE) }} />
        </label>
        <a class="person" href="#/accounts" aria-label="Accounts and devices">
          <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="7" r="3.25" /><path d="M3.75 16.5c.8-3 3.2-4.5 6.25-4.5s5.45 1.5 6.25 4.5" /></svg>
        </a>
        <a class="person new" href="#/new" aria-label="New chat">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg>
        </a>
      </div>
    </>
  )
}

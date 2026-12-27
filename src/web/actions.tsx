import { useState } from 'preact/hooks'
import type { Chat } from '../shared/types'
import { ApiError, renameChat } from './api'
import { copy, SelectSheet } from './copy'
import { canFill, fill } from './composer'
import { buzz } from './native'
import { startIn } from './new'
import { pins, togglePin } from './pins'
import { ToolRows } from './tools'
import type { Tool } from './tools'
import { COPY, MenuRow, MOVE, PEN, PIN, PLUS, Sheet } from './ui'

function Rename({ chat, onClose }: { chat: Chat; onClose: () => void }) {
  const [title, setTitle] = useState(chat.title)
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    if (title.trim() === chat.title) return onClose()
    setBusy(true)
    setError('')
    try {
      await renameChat(chat.id, title.trim())
      buzz('done')
      onClose()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")
      setBusy(false)
    }
  }

  return (
    <Sheet titleId="rename-title" isStuck={isBusy} onClose={onClose}>
      <header><div><h2 id="rename-title">Rename chat</h2><p class="sub">The new name shows on your PC too</p></div></header>
      <div class="sheet-body">
        <input class="field" aria-label="Name" value={title} maxLength={120} autocomplete="off" enterkeyhint="done" onInput={e => setTitle(e.currentTarget.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.isComposing && title.trim() && !isBusy) void save() }} />
      </div>
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        <div class="pair-of"><button class="button" disabled={isBusy} onClick={onClose}>Cancel</button><button class="button main" disabled={isBusy || !title.trim()} onClick={() => void save()}>{isBusy ? 'Saving' : 'Save'}</button></div>
      </footer>
    </Sheet>
  )
}

export function ChatActions({ chat, onArrange, onTool, onClose }: { chat: Chat; onArrange?: () => void; onTool?: (tool: Tool) => void; onClose: () => void }) {
  const [isNaming, setNaming] = useState(false)
  const isPinned = pins.use().includes(chat.id)
  if (isNaming) return <Rename chat={chat} onClose={onClose} />

  return (
    <Sheet titleId="actions-title" onClose={onClose}>
      <header><div><h2 id="actions-title" class="one-line">{chat.title}</h2><p class="sub">{chat.folder}</p></div></header>
      <div class="menu">
        {onTool && <ToolRows chat={chat} onPick={tool => { onClose(); onTool(tool) }} />}
        <MenuRow d={PIN} label={isPinned ? 'Unpin' : 'Pin to the top'} onPick={() => { togglePin(chat.id); onClose() }} />
        {onArrange && <MenuRow d={MOVE} label="Change the order" onPick={() => { onClose(); onArrange() }} />}
        <MenuRow d={PEN} label="Rename" onPick={() => setNaming(true)} />
        {chat.project && <MenuRow d={PLUS} label="New chat in this project" onPick={() => { onClose(); startIn(chat.project); location.hash = '#/new' }} />}
      </div>
    </Sheet>
  )
}

export function MessageActions({ chat, text, isMine, onClose }: { chat: string; text: string; isMine: boolean; onClose: () => void }) {
  const [isSelecting, setSelecting] = useState(false)
  if (isSelecting) return <SelectSheet text={text} onClose={onClose} />

  return (
    <Sheet titleId="message-title" onClose={onClose}>
      <header><div><h2 id="message-title">{isMine ? 'Your message' : "Claude's message"}</h2></div></header>
      <div class="menu">
        <MenuRow d={COPY} label="Copy" onPick={() => void copy(text).then(isDone => (isDone ? (buzz('done'), onClose()) : setSelecting(true)))} />
        <MenuRow d="M4 6V4h2M14 4h2v2M16 14v2h-2M6 16H4v-2M7.5 8h5M10 8v4.5" label="Select text" onPick={() => setSelecting(true)} />
        {'share' in navigator && <MenuRow d="M10 12.5V3.5M6.75 6.5 10 3.25l3.25 3.25M5 10v5.5A1.5 1.5 0 0 0 6.5 17h7a1.5 1.5 0 0 0 1.5-1.5V10" label="Share" onPick={() => { navigator.share({ text }).catch(() => undefined); onClose() }} />}
        {isMine && canFill(chat) && <MenuRow d={PEN} label="Edit and send again" onPick={() => { onClose(); fill(chat, text) }} />}
      </div>
    </Sheet>
  )
}

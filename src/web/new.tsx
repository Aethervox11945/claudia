import { useEffect, useRef, useState } from 'preact/hooks'
import type { Folder } from '../shared/types'
import { ApiError, beginChat, loadFolders } from './api'
import { Composer, moveSent } from './composer'
import { newId } from './ids'
import { Loading, Offline, Option, TopBar } from './ui'

const DRAFT = 'new'
const NONE = new Set<string | undefined>()

// The project whose + was tapped.
let wanted: string | undefined
export const startIn = (path: string | undefined) => void (wanted = path)

function greeting(hour = new Date().getHours()) {
  return hour < 5 ? 'Up late?' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
}

export function NewChat({ isOnline }: { isOnline: boolean }) {
  const [folders, setFolders] = useState<Folder[]>()
  const [folder, setFolder] = useState<Folder>()
  const [error, setError] = useState('')
  const [isGone, setGone] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  // A message that is sent again must begin the same chat again.
  const chats = useRef(new Map<string, string>()).current

  const load = async () => {
    setError('')
    try {
      const found = await loadFolders()
      setFolders(found)
      const path = wanted?.toLowerCase()
      setFolder(old => found.find(f => f.path === old?.path) ?? (path ? found.find(f => f.path.toLowerCase() === path) : found[0]))
      // Never quietly somewhere else than asked for.
      if (path && found.length > 0 && !found.some(f => f.path.toLowerCase() === path)) setGone(true)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Can't reach your PC.")
    }
  }
  useEffect(() => {
    if (isOnline && !folders) void load()
  }, [isOnline])
  // The one asked for may be far down.
  useEffect(() => {
    if (!folders) return
    startIn(undefined)
    list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }, [folders])

  return (
    <>
      <TopBar title="New chat" />
      {!isOnline && <Offline />}
      <main class="scroll folders">
        {error && <div><p>{error}</p><button class="button" onClick={() => void load()}>Try again</button></div>}
        {!folders && !error && <Loading what="Loading projects" />}
        {folders?.length === 0 && <p>No project folders yet. Start Claude Code in one on your PC, and it shows up here.</p>}
        {folders && folders.length > 0 && (
          <>
            <h2>{greeting()}</h2>
            <p class="sub">Choose a project, then write to Claude.</p>
            {isGone && !folder && <p class="error">That project's folder is no longer on your PC. Choose another one.</p>}
            <div class="choices" ref={list} role="group" aria-label="Project">
              {folders.map(f => <Option key={f.path} name={f.name} about={f.path} isPicked={f.path === folder?.path} onPick={() => setFolder(f)} />)}
            </div>
          </>
        )}
      </main>
      {folder && (
        <Composer chat={DRAFT} run={null} shownIds={NONE} isOnline={isOnline} isNew hint={`Message in ${folder.name}`}
          deliver={m => {
            if (!chats.has(m.id)) chats.set(m.id, newId())
            return beginChat(chats.get(m.id)!, folder.path, m)
          }}
          onSent={m => {
            const chat = chats.get(m.id)!
            moveSent(DRAFT, chat, m)
            // In place of this screen, so that Back leads to the list.
            location.replace(`#/chat/${chat}`)
          }} />
      )}
    </>
  )
}

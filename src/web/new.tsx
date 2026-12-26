import { useEffect, useRef, useState } from 'preact/hooks'
import type { Folder } from '../shared/types'
import { ApiError, beginChat, loadFolders } from './api'
import { Composer, moveSent } from './composer'
import { newId } from './ids'

const DRAFT = 'new'
const NONE = new Set<string | undefined>()

// The project whose + was tapped.
let wanted: string | undefined
export const startIn = (path: string | undefined) => void (wanted = path)

export function NewChat({ isOnline }: { isOnline: boolean }) {
  const [folders, setFolders] = useState<Folder[]>()
  const [folder, setFolder] = useState<Folder>()
  const [error, setError] = useState('')
  const [isGone, setGone] = useState(false)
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

  return (
    <>
      <header class="top">
        <a class="back" href="#/" aria-label="Back to chats" onClick={e => { if (history.state?.inApp) { e.preventDefault(); history.back() } }}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12.5 4-6 6 6 6" /></svg>
        </a>
        <div><h1 class="title">New chat</h1></div>
      </header>
      {!isOnline && <p class="offline" role="status">Can't reach your PC. Trying again.</p>}
      <main class="scroll folders">
        {error && <div><p>{error}</p><button class="button" onClick={() => void load()}>Try again</button></div>}
        {!folders && !error && <p class="sub late">Loading projects</p>}
        {folders?.length === 0 && <p>No project folders yet. Start Claude Code in one on your PC, and it shows up here.</p>}
        {folders && folders.length > 0 && (
          <fieldset>
            <legend>Which project?</legend>
            {isGone && !folder && <p class="error">That project's folder is no longer on your PC. Choose another one.</p>}
            {folders.map(f => (
              <label class="option" key={f.path}>
                <input type="radio" name="folder" checked={f.path === folder?.path} ref={el => { if (el && f.path.toLowerCase() === wanted?.toLowerCase()) { startIn(undefined); el.closest('label')!.scrollIntoView({ block: 'center' }) } }} onChange={() => setFolder(f)} />
                <span>{f.name}<span class="sub">{f.path}</span></span>
              </label>
            ))}
          </fieldset>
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

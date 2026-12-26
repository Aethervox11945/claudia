import { useEffect, useRef, useState } from 'preact/hooks'
import type { Folder } from '../shared/types'
import { ApiError, beginChat, loadFolders } from './api'
import { Composer, moveSent, newId } from './composer'

const DRAFT = 'new'
const NONE = new Set<string | undefined>()

export function NewChat({ isOnline }: { isOnline: boolean }) {
  const [folders, setFolders] = useState<Folder[]>()
  const [folder, setFolder] = useState<Folder>()
  const [error, setError] = useState('')
  // A message that is sent again must begin the same chat again.
  const chats = useRef(new Map<string, string>()).current

  const load = async () => {
    setError('')
    try {
      const found = await loadFolders()
      setFolders(found)
      setFolder(old => found.find(f => f.path === old?.path) ?? found[0])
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
        {!folders && !error && <p class="sub late">Loading folders</p>}
        {folders?.length === 0 && <p>No project folders yet. Start Claude Code in one on your PC, and it shows up here.</p>}
        {folders && folders.length > 0 && (
          <fieldset>
            <legend>Claude works in this folder on your PC</legend>
            {folders.map(f => (
              <label class="option" key={f.path}>
                <input type="radio" name="folder" checked={f.path === folder?.path} onChange={() => setFolder(f)} />
                <span>{f.name}<span class="sub">{f.path}</span></span>
              </label>
            ))}
          </fieldset>
        )}
      </main>
      {folder && (
        <Composer key={folder.path} chat={DRAFT} run={null} shownIds={NONE} isOnline={isOnline} hint={`Message in ${folder.name}`}
          deliver={m => {
            if (!chats.has(m.id)) chats.set(m.id, newId())
            return beginChat(chats.get(m.id)!, folder.path, m.id, m.text)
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

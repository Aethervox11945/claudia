import type { ComponentChildren } from 'preact'
import { createContext } from 'preact'
import { useContext, useEffect, useState } from 'preact/hooks'
import { cleanPath, isSeen, pathsIn } from '../shared/paths'
import type { ChatFile } from '../shared/types'
import { ApiError, loadFiles, loadText } from './api'
import { Code } from './copy'
import { glide } from './glide'
import { Picture } from './image'
import { Markdown } from './markdown'
import { Icon, Loading, Sheet } from './ui'

export const PAGE = 'M11.5 3H6.25C5.56 3 5 3.56 5 4.25v11.5c0 .69.56 1.25 1.25 1.25h7.5c.69 0 1.25-.56 1.25-1.25V6.5ZM11.5 3v3.5H15M7.75 10.25h4.5M7.75 13h4.5'
const DOWN = 'M10 3.5v9M6 9l4 4 4-4M4 16.5h12'
const MOST = 6

const addressOf = (chat: string, at: number, i: number) => `/api/chats/${chat}/file?at=${at}&i=${i}`
export const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const endOf = (name: string) => /\.(\w{1,8})$/.exec(name)?.[1] ?? ''
const about = (f: ChatFile) => [endOf(f.name).toUpperCase(), sizeOf(f.size)].filter(Boolean).join(', ')

export function FileSheet({ address, file, onClose }: { address: string; file: ChatFile; onClose: () => void }) {
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')
  useEffect(() => {
    loadText(address).then(setText, e => setError(e instanceof ApiError ? e.message : "Can't reach your PC. Try again."))
  }, [])
  const end = endOf(file.name).toLowerCase()
  return (
    <Sheet titleId="file-title" look="file-sheet" onClose={onClose}>
      <header><div><h2 id="file-title">{file.name}</h2><p class="sub">{about(file)}</p></div></header>
      <div class="sheet-body">
        {error && <p class="error">{error}</p>}
        {!error && text === undefined && <Loading what="Loading the file" />}
        {text === '' && <p class="sub">This file is empty.</p>}
        {text && (end === 'md' ? <Markdown text={text} isFile /> : <Code text={text} language={end} />)}
      </div>
      <footer><a class="button" href={`${address}&save=1`} download={file.name}>Save on this phone</a></footer>
    </Sheet>
  )
}

function FileCard({ chat, at, file }: { chat: string; at: number; file: ChatFile }) {
  const [isOpen, setOpen] = useState(false)
  const address = addressOf(chat, at, file.i)
  const inside = <><span class="choice-icon"><Icon d={PAGE} /></span><span class="choice-text">{file.name}<span class="sub">{about(file)}</span></span></>
  if (file.kind !== 'text') return <a class="session-row" href={`${address}&save=1`} download={file.name} aria-label={`Save ${file.name}`}>{inside}<Icon d={DOWN} /></a>
  return (
    <>
      <button class="session-row" onClick={() => setOpen(true)}>{inside}<Icon d="m7.5 4 6 6-6 6" /></button>
      {isOpen && <FileSheet address={address} file={file} onClose={() => setOpen(false)} />}
    </>
  )
}

function FileList({ chat, at, files }: { chat: string; at: number; files: ChatFile[] }) {
  const [isAll, setAll] = useState(false)
  const pictures = files.filter(f => f.kind === 'image')
  const others = files.filter(f => f.kind !== 'image')
  if (files.length === 0) return null
  return (
    <div class="files">
      {pictures.length > 0 && (
        <div class={pictures.length === 1 ? 'pictures one' : 'pictures'}>
          {pictures.map(f => <Picture key={f.i} src={addressOf(chat, at, f.i)} label={`Open ${f.name}`} saveAs={f.name} />)}
        </div>
      )}
      {(isAll ? others : others.slice(0, MOST)).map(f => <FileCard key={f.i} chat={chat} at={at} file={f} />)}
      {!isAll && others.length > MOST && <button class="quiet" onClick={e => glide(e.currentTarget, () => setAll(true))}>Show {others.length - MOST} more</button>}
    </div>
  )
}

function useFiles(chat: string, at: number, isWanted: boolean) {
  const [files, setFiles] = useState<ChatFile[]>()
  useEffect(() => {
    let isHere = true
    if (isWanted) loadFiles(chat, at).then(all => isHere && setFiles(all), () => undefined)
    return () => void (isHere = false)
  }, [chat, at, isWanted])

  return files
}

type Named = { chat: string; at: number; files: ChatFile[] }
const NamedFiles = createContext<Named | undefined>(undefined)

// A link in an answer that leads to a file on the PC.
export function FileLink({ href, children }: { href: string; children: ComponentChildren }) {
  const named = useContext(NamedFiles)
  const [isOpen, setOpen] = useState(false)
  const path = cleanPath(href)
  const file = named?.files.find(f => f.path === path)
  if (!named || !file) return <span>{children}</span>
  const address = addressOf(named.chat, named.at, file.i)
  // Pictures are right below the answer.
  if (file.kind === 'image') return <span>{children}</span>
  if (file.kind === 'other') return <a href={`${address}&save=1`} download={file.name}>{children}</a>
  return (
    <>
      <button class="file-link" onClick={() => setOpen(true)}>{children}</button>
      {isOpen && <FileSheet address={address} file={file} onClose={() => setOpen(false)} />}
    </>
  )
}

// An answer, with the files it names below it.
export function WithFiles({ chat, at, text, children }: { chat: string; at: number; text: string; children: ComponentChildren }) {
  const [isWanted] = useState(() => pathsIn(text).length > 0)
  const files = useFiles(chat, at, isWanted) ?? []
  return (
    <NamedFiles.Provider value={files.length > 0 ? { chat, at, files } : undefined}>
      {children}
      <FileList chat={chat} at={at} files={files.filter(f => isSeen(f.name))} />
    </NamedFiles.Provider>
  )
}

// Files Claude sent on purpose. `other` stands in when they are gone.
export function SentFiles({ chat, at, other }: { chat: string; at: number; other: ComponentChildren }) {
  const files = useFiles(chat, at, true)
  return files?.length ? <FileList chat={chat} at={at} files={files} /> : <>{other}</>
}

// The file an edit was made in, as it is now.
export function OpenFile({ chat, at }: { chat: string; at: number }) {
  const [file, setFile] = useState<ChatFile>()
  const [said, setSaid] = useState('')
  const open = () => {
    setSaid('')
    loadFiles(chat, at).then(([first]) => (first ? setFile(first) : setSaid('No longer there')), () => setSaid("Can't reach your PC"))
  }
  const address = file && addressOf(chat, at, file.i)
  return (
    <>
      <button onClick={open}><Icon d={PAGE} /><span aria-live="polite">{said || 'Open file'}</span></button>
      {file && file.kind === 'text' && <FileSheet address={address!} file={file} onClose={() => setFile(undefined)} />}
      {file && file.kind !== 'text' && <Sheet titleId="open-title" onClose={() => setFile(undefined)}>
        <header><h2 id="open-title">{file.name}</h2></header>
        <div class="sheet-body"><FileList chat={chat} at={at} files={[file]} /></div>
      </Sheet>}
    </>
  )
}

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { MAX_FILES, MAX_UPLOAD } from '../shared/types'
import { ApiError, upload } from './api'
import { newId } from './ids'
import { CROSS, Icon, Sheet } from './ui'

export type Attached = { id: string; name: string; isImage: boolean }
type Item = Attached & { progress?: number; error?: string; file?: File; preview?: ImageBitmap; cancel?: () => void }

// The longest side Claude makes use of.
const MAX_SIDE = 2000

// Photos are far larger than Claude looks at. This also turns the iPhone's own
// format into one that everything reads.
async function shrink(file: File): Promise<{ body: Blob; name: string }> {
  const asIs = { body: file, name: file.name || 'file' }
  if (!/^image\/(?!svg|gif)/.test(file.type)) return asIs
  try {
    const picture = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height))
    if (scale === 1 && file.size < 1_500_000 && /^image\/(png|jpeg|webp)$/.test(file.type)) return asIs
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(picture.width * scale)
    canvas.height = Math.round(picture.height * scale)
    const pen = canvas.getContext('2d')!
    pen.fillStyle = '#fff'
    pen.fillRect(0, 0, canvas.width, canvas.height)
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height)
    picture.close()
    const body = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.88))
    return body ? { body, name: `${asIs.name.replace(/\.[^.]*$/, '')}.jpg` } : asIs
  } catch {
    // Not a picture this phone can open: it goes as a file.
    return asIs
  }
}

export function useAttachments(saved: Attached[], onChange: (files: Attached[]) => void) {
  const [items, setItems] = useState<Item[]>(saved)
  const latest = useRef(items)
  const [problem, setProblem] = useState('')

  const isGone = useRef(false)
  // Leaving the chat ends what is still on its way.
  useEffect(() => () => {
    isGone.current = true
    for (const i of latest.current) i.cancel?.()
  }, [])

  const update = (next: Item[]) => {
    if (isGone.current) return
    latest.current = next
    setItems(next)
    onChange(next.filter(i => i.progress === undefined && !i.error).map(({ id, name, isImage }) => ({ id, name, isImage })))
  }
  const change = (id: string, to: Partial<Item>) => update(latest.current.map(i => (i.id === id ? { ...i, ...to } : i)))

  // To see at once what was picked, long before it is on the PC.
  const show = async (id: string, file: File) => {
    if (!/^image\/(?!svg)/.test(file.type)) return
    const preview = await createImageBitmap(file, { imageOrientation: 'from-image', resizeHeight: 240, resizeQuality: 'medium' }).catch(() => undefined)
    if (preview) change(id, { preview })
  }

  const start = async (id: string, file: File) => {
    try {
      const { body, name } = await shrink(file)
      if (body.size > MAX_UPLOAD) return change(id, { error: 'Larger than 25 MB', progress: undefined, file: undefined })
      if (isGone.current || !latest.current.some(i => i.id === id)) return
      const sending = upload(id, name, body, progress => change(id, { progress }))
      change(id, { name, cancel: sending.cancel })
      await sending.done
      change(id, { progress: undefined, isImage: /^image\/(png|jpeg|webp|gif)$/.test(body.type), file: undefined, cancel: undefined })
    } catch (e) {
      change(id, { progress: undefined, error: e instanceof ApiError ? e.message : 'Not uploaded' })
    }
  }

  return {
    items, problem,
    isBusy: items.some(i => i.progress !== undefined),
    hasFailed: items.some(i => i.error),
    add(files: Iterable<File>) {
      const room = MAX_FILES - latest.current.length
      const all = [...files]
      setProblem(all.length > room ? `Up to ${MAX_FILES} files can go with one message.` : '')
      const fresh = all.slice(0, room).map(file => ({ id: newId(), name: file.name || 'file', isImage: false, progress: 0, file }))
      update([...latest.current, ...fresh])
      for (const { id, file } of fresh) (void show(id, file), void start(id, file))
    },
    retry(item: Item) {
      if (!item.file) return
      change(item.id, { error: undefined, progress: 0 })
      void start(item.id, item.file)
    },
    remove(item: Item) {
      item.cancel?.()
      setProblem('')
      update(latest.current.filter(i => i.id !== item.id))
    },
    reset(files: Attached[]) {
      setProblem('')
      update(files)
    },
  }
}

// Drawn rather than linked: the page may only show pictures from the PC.
function Preview({ of: picture }: { of: ImageBitmap }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const el = canvas.current!
    el.width = picture.width
    el.height = picture.height
    el.getContext('2d')!.drawImage(picture, 0, 0)
  }, [picture])
  return <canvas ref={canvas} />
}

const Ring = ({ progress }: { progress: number }) => (
  <svg class="ring" viewBox="0 0 36 36" role="progressbar" aria-label="Uploading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
    <circle cx="18" cy="18" r="14" /><circle cx="18" cy="18" r="14" pathLength={100} stroke-dasharray={`${Math.max(4, progress * 100)} 100`} />
  </svg>
)

const kindOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toUpperCase() ?? 'FILE'

// Pictures as pictures, everything else as a small card with its name.
export function Attachments({ of: { items, retry, remove }, isLocked }: { of: ReturnType<typeof useAttachments>; isLocked: boolean }) {
  const strip = useRef<HTMLUListElement>(null)
  // The latest is the one to look at.
  useLayoutEffect(() => {
    if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth
  }, [items.length])
  if (items.length === 0) return null

  return (
    <ul class="attached" ref={strip} aria-label="Attached files">
      {items.map(i => (
        <li key={i.id} class={(i.isImage || i.preview) && !i.error ? 'photo' : 'card'}>
          {!i.error && (i.preview ? <Preview of={i.preview} /> : i.isImage && <img src={`/api/uploads/${i.id}`} alt="" />)}
          <span class="file">{i.name}</span>
          {i.error ? <span class="error">{i.error}</span> : <span class="kind">{kindOf(i.name)}</span>}
          {i.error && i.file && <button class="quiet" onClick={() => retry(i)}>Try again</button>}
          {i.progress !== undefined && <Ring progress={i.progress} />}
          <button class="drop" aria-label={`Remove ${i.name}`} disabled={isLocked} onClick={() => remove(i)}><Icon d={CROSS} /></button>
        </li>
      ))}
    </ul>
  )
}

const WAYS = [
  { name: 'Camera', d: 'M3 7.25A1.75 1.75 0 0 1 4.75 5.5h1.6L7.6 3.75h4.8l1.25 1.75h1.6A1.75 1.75 0 0 1 17 7.25v7A1.75 1.75 0 0 1 15.25 16H4.75A1.75 1.75 0 0 1 3 14.25ZM10 13.25a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5Z', accept: 'image/*', isCamera: true },
  { name: 'Photos', d: 'M4.75 3.5h10.5c.7 0 1.25.55 1.25 1.25v10.5c0 .7-.55 1.25-1.25 1.25H4.75c-.7 0-1.25-.55-1.25-1.25V4.75c0-.7.55-1.25 1.25-1.25ZM3.5 13.5l3.6-3.6 3.4 3.4M9.5 12.3l2.2-2.2 4.8 4.8M12.75 7.25h.01', accept: 'image/*', isCamera: false },
  { name: 'Files', d: 'M11.5 3H6.25C5.56 3 5 3.56 5 4.25v11.5c0 .69.56 1.25 1.25 1.25h7.5c.69 0 1.25-.56 1.25-1.25V6.5ZM11.5 3v3.5H15M7.75 10.25h4.5M7.75 13h4.5', accept: undefined, isCamera: false },
]

export function AddSheet({ onAdd, onClose }: { onAdd: (files: File[]) => void; onClose: () => void }) {
  // On a computer it would open the same window as Photos.
  const ways = WAYS.filter(w => !w.isCamera || matchMedia('(pointer: coarse)').matches)
  return (
    <Sheet titleId="add-title" onClose={onClose}>
      <header><h2 id="add-title">Add to chat</h2></header>
      <div class="ways">
        {ways.map(w => (
          <label key={w.name}>
            <input type="file" aria-label={w.name} accept={w.accept} multiple={!w.isCamera} {...(w.isCamera ? { capture: 'environment' } : {})}
              onChange={e => { const files = [...(e.currentTarget.files ?? [])]; if (files.length > 0) onAdd(files) }} />
            <Icon d={w.d} />{w.name}
          </label>
        ))}
      </div>
      <p class="note ways-note">Up to {MAX_FILES} files, 25 MB each</p>
    </Sheet>
  )
}

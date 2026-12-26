import { useEffect, useRef, useState } from 'preact/hooks'
import { MAX_FILES, MAX_UPLOAD } from '../shared/types'
import { ApiError, upload } from './api'
import { newId } from './ids'

export type Attached = { id: string; name: string; isImage: boolean }
type Item = Attached & { progress?: number; error?: string; file?: File; cancel?: () => void }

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
      for (const { id, file } of fresh) void start(id, file)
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

export function Attachments({ of: { items, retry, remove }, isLocked }: { of: ReturnType<typeof useAttachments>; isLocked: boolean }) {
  if (items.length === 0) return null

  return (
    <ul class="attached" aria-label="Attached files">
      {items.map(i => (
        <li key={i.id}>
          {i.isImage && <img src={`/api/uploads/${i.id}`} alt="" />}
          <span>
            <span class="file">{i.name}</span>
            {i.progress !== undefined && <span class="sub">{i.progress < 1 ? `Uploading, ${Math.round(i.progress * 100)}%` : 'Almost there'}</span>}
            {i.error && <span class="error">{i.error}</span>}
          </span>
          {i.error && i.file && <button class="quiet" onClick={() => retry(i)}>Try again</button>}
          <button class="drop" aria-label={`Remove ${i.name}`} disabled={isLocked} onClick={() => remove(i)}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5.5 5.5 9 9M14.5 5.5l-9 9" /></svg></button>
        </li>
      ))}
    </ul>
  )
}

import { useEffect, useRef, useState } from 'preact/hooks'

function Viewer({ src, onClose }: { src: string; onClose: () => void }) {
  const [isBig, setBig] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog class="viewer" ref={dialog} aria-label="Image" onCancel={e => { e.preventDefault(); onClose() }}>
      <div class={isBig ? 'canvas big' : 'canvas'}>
        <button aria-label={isBig ? 'Fit to screen' : 'Show at full size'} onClick={() => setBig(!isBig)}><img src={src} alt="" /></button>
      </div>
      <footer><button class="button" onClick={onClose}>Close</button></footer>
    </dialog>
  )
}

function Picture({ src, label }: { src: string; label: string }) {
  const [state, setState] = useState<'ok' | 'failed'>('ok')
  const [tries, setTries] = useState(0)
  const [isOpen, setOpen] = useState(false)
  // A new address makes the browser ask again.
  const address = tries === 0 ? src : `${src}&try=${tries}`
  if (state === 'failed') return <button class="picture missing" onClick={() => { setTries(tries + 1); setState('ok') }}>Couldn't load the image. Try again</button>

  return (
    <>
      <button class="picture" aria-label={label} onClick={() => setOpen(true)}><img src={address} alt="" loading="lazy" decoding="async" onError={() => setState('failed')} /></button>
      {isOpen && <Viewer src={address} onClose={() => setOpen(false)} />}
    </>
  )
}

export function Images({ chat, at, images }: { chat: string; at: number; images: number[] }) {
  if (images.length === 0) return null
  return (
    <div class={images.length === 1 ? 'pictures one' : 'pictures'}>
      {images.map((i, n) => <Picture key={i} src={`/api/chats/${chat}/image?at=${at}&i=${i}`} label={images.length === 1 ? 'Open the image' : `Open image ${n + 1} of ${images.length}`} />)}
    </div>
  )
}

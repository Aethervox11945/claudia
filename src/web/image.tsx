import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { buzz } from './native'
import { CROSS, fadeOut, Icon } from './ui'

const MOST = 6
type Place = { scale: number; x: number; y: number }
const HOME: Place = { scale: 1, x: 0, y: 0 }

// Pinch or double tap to zoom, drag to look around, drag down to close.
function Viewer({ src, saveAs, onClose }: { src: string; saveAs?: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const [isBig, setBig] = useState(false)
  const hand = useRef({ place: HOME, base: HOME, from: { x: 0, y: 0, gap: 0 }, fingers: new Map<number, { x: number; y: number }>(), downAt: 0, isStill: true, tapAt: 0 }).current
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => fadeOut(el)
  }, [])

  const put = (place: Place, isEasing = false) => {
    hand.place = place
    const el = img.current!
    el.classList.toggle('easing', isEasing)
    el.style.transform = `translate(${place.x}px, ${place.y}px) scale(${place.scale})`
    dialog.current!.style.setProperty('--shade', String(place.scale > 1 ? 1 : Math.max(0.3, 1 - Math.abs(place.y) / 500)))
    if (place.scale > 1 !== isBig) setBig(place.scale > 1)
  }
  // No further than the edges of the image.
  const within = ({ scale, x, y }: Place): Place => {
    const { offsetWidth, offsetHeight, parentElement } = img.current!
    const room = (size: number, view: number) => Math.max(0, (size * scale - view) / 2)
    const [w, h] = [room(offsetWidth, parentElement!.clientWidth), room(offsetHeight, parentElement!.clientHeight)]
    return { scale, x: Math.min(w, Math.max(-w, x)), y: Math.min(h, Math.max(-h, y)) }
  }
  // Where the fingers are, from the middle of the view.
  const look = () => {
    const box = img.current!.parentElement!.getBoundingClientRect()
    const all = [...hand.fingers.values()]
    const x = all.reduce((sum, f) => sum + f.x, 0) / all.length - box.left - box.width / 2
    const y = all.reduce((sum, f) => sum + f.y, 0) / all.length - box.top - box.height / 2
    return { x, y, gap: all.length > 1 ? Math.hypot(all[0]!.x - all[1]!.x, all[0]!.y - all[1]!.y) : 0 }
  }
  const zoomAt = (scale: number, x: number, y: number) => {
    const by = scale / hand.place.scale
    put(scale === 1 ? HOME : within({ scale, x: x - (x - hand.place.x) * by, y: y - (y - hand.place.y) * by }), true)
  }
  const restart = () => {
    if (hand.fingers.size > 0) Object.assign(hand, { base: hand.place, from: look() })
  }

  const onDown = (e: PointerEvent) => {
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    if (hand.fingers.size === 0) Object.assign(hand, { downAt: e.timeStamp, isStill: true })
    else hand.isStill = false
    hand.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    restart()
  }
  const onMove = (e: PointerEvent) => {
    if (!hand.fingers.has(e.pointerId)) return
    hand.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const { base, from } = hand
    const at = look()
    if (Math.hypot(at.x - from.x, at.y - from.y) > 8) hand.isStill = false
    if (hand.isStill) return
    if (from.gap > 0) {
      const scale = Math.min(MOST, Math.max(0.8, (base.scale * at.gap) / from.gap))
      put({ scale, x: at.x - ((from.x - base.x) * scale) / base.scale, y: at.y - ((from.y - base.y) * scale) / base.scale })
    } else if (base.scale > 1) put(within({ ...base, x: base.x + at.x - from.x, y: base.y + at.y - from.y }))
    else put({ scale: 1, x: 0, y: at.y - from.y })
  }
  const onUp = (e: PointerEvent) => {
    if (!hand.fingers.has(e.pointerId)) return
    const at = look()
    hand.fingers.delete(e.pointerId)
    if (hand.fingers.size > 0) return restart()
    const { place } = hand
    if (hand.isStill && e.type === 'pointerup' && e.timeStamp - hand.downAt < 300) {
      if (e.timeStamp - hand.tapAt < 320) zoomAt(place.scale > 1 ? 1 : 2.5, at.x, at.y)
      hand.tapAt = e.timeStamp
      return
    }
    if (place.scale > 1) return put(within(place), true)
    if (e.type === 'pointerup' && place.scale === 1 && Math.abs(place.y) > 110) {
      buzz()
      return onClose()
    }
    put(HOME, true)
  }

  return (
    <dialog class="viewer" ref={dialog} aria-label="Image" onCancel={e => { e.preventDefault(); onClose() }} onClose={onClose}>
      <div class="canvas" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}><img ref={img} src={src} alt="" draggable={false} /></div>
      <footer>
        <button class="button" onClick={() => zoomAt(isBig ? 1 : 2.5, 0, 0)}>{isBig ? 'Fit to screen' : 'Zoom in'}</button>
        {saveAs && <a class="button" href={`${src}&save=1`} download={saveAs}>Save</a>}
        <button class="button round" aria-label="Close" onClick={onClose}><Icon d={CROSS} /></button>
      </footer>
    </dialog>
  )
}

export function Picture({ src, label, saveAs }: { src: string; label: string; saveAs?: string }) {
  const [state, setState] = useState<'ok' | 'failed'>('ok')
  const [tries, setTries] = useState(0)
  const [isOpen, setOpen] = useState(false)
  // A new address makes the browser ask again.
  const address = tries === 0 ? src : `${src}&try=${tries}`
  if (state === 'failed') return <button class="picture missing" onClick={() => { setTries(tries + 1); setState('ok') }}>Couldn't load the image. Try again</button>

  return (
    <>
      <button class="picture" aria-label={label} onClick={() => setOpen(true)}><img src={address} alt="" loading="lazy" decoding="async" onError={() => setState('failed')} /></button>
      {isOpen && <Viewer src={address} saveAs={saveAs} onClose={() => setOpen(false)} />}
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

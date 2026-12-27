import type { ComponentChildren, RefObject } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { buzz, EASE, isCalm, QUICK, TIME } from './native'

export const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 20 20" aria-hidden="true"><path d={d} /></svg>
export const TICK = 'm4.5 10.5 3.5 3.5 7.5-8'
export const PLUS = 'M10 4v12M4 10h12'
export const CROSS = 'm5.5 5.5 9 9M14.5 5.5l-9 9'
export const PIN = 'M7.5 3.5h5l-.6 4.8 2.6 2.7v1.2h-9V11l2.6-2.7-.6-4.8ZM10 12.2v4.6'
export const MOVE = 'M6.5 16V4M3.5 7l3-3 3 3M13.5 4v12M10.5 13l3 3 3-3'
export const PEN = 'M4 16l.8-3.2L13.3 4.3a1.4 1.4 0 0 1 2 0l.4.4a1.4 1.4 0 0 1 0 2L7.2 15.2 4 16Z'
export const BRANCH = 'M5 3.5v7A3.5 3.5 0 0 0 8.5 14H15M12 10.75 15.25 14 12 17.25'
export const COPY = 'M9 7h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM4.5 13A1.5 1.5 0 0 1 3 11.5V5a2 2 0 0 1 2-2h6.5A1.5 1.5 0 0 1 13 4.5'

export const Chevron = ({ isOpen = false }: { isOpen?: boolean }) => (
  <svg class={isOpen ? 'chev up' : 'chev'} viewBox="0 0 20 20" aria-hidden="true"><path d="m5 8 5 5 5-5" /></svg>
)

export function TopBar({ title, about, children }: { title: string; about?: string; children?: ComponentChildren }) {
  return (
    <header class="top">
      <a class="back" href="#/" aria-label="Back to chats" onClick={e => { if (history.state?.inApp) { e.preventDefault(); history.back() } }}><Icon d="m12.5 4-6 6 6 6" /></a>
      <div><h1 class="title">{title}</h1>{about && <p class="sub">{about}</p>}</div>
      {children}
    </header>
  )
}

export const Offline = () => <p class="offline" role="status">Can't reach your PC. Trying again.</p>

// Grey lines where text is about to be. Only if it takes a moment.
export const Loading = ({ what }: { what: string }) => (
  <div class="loading" role="status"><span class="sr">{what}</span><i /><i /><i /></div>
)

// One of several, with a tick at the chosen one.
export function Option({ d, name, about, isPicked, isOff = false, onPick }: { d?: string; name: string; about?: string; isPicked: boolean; isOff?: boolean; onPick: () => void }) {
  return (
    <button class="choice" aria-pressed={isPicked} disabled={isOff} onClick={onPick}>
      {d && <span class="choice-icon"><Icon d={d} /></span>}
      <span class="choice-text">{name}{about && <span class="sub">{about}</span>}</span>
      <span class="picked-mark">{isPicked && <Icon d={TICK} />}</span>
    </button>
  )
}

// Keeps what is folded away on screen until it has closed. How it moves is in glide.ts.
export function Fold({ isOpen, look = '', children }: { isOpen: boolean; look?: string; children: () => ComponentChildren }) {
  const [isThere, setThere] = useState(isOpen)
  if (isOpen && !isThere) setThere(true)
  useEffect(() => {
    if (isOpen) return
    const timer = setTimeout(() => setThere(false), isCalm() ? 0 : TIME)
    return () => clearTimeout(timer)
  }, [isOpen])
  if (!isOpen && !isThere) return null
  return <div class={isOpen ? 'folded' : 'folded closing'} inert={!isOpen}><div class={look}>{children()}</div></div>
}

// What fills the screen fades out, from wherever it was dragged to.
export function fadeOut(el: HTMLElement) {
  if (isCalm()) return
  const picture = el.cloneNode(true) as HTMLElement
  picture.removeAttribute('open')
  picture.classList.add('leaving')
  picture.inert = true
  picture.ariaHidden = 'true'
  ;(el.parentElement?.closest('dialog[open]') ?? document.body).append(picture)
  const leaving = picture.animate([{ opacity: 1 }, { opacity: 0 }], { duration: QUICK, easing: 'ease-out', fill: 'forwards' })
  leaving.onfinish = leaving.oncancel = () => picture.remove()
}

// A closed sheet is gone at once, however it closed. A picture of it slides out.
function slideOut(sheet: HTMLDialogElement) {
  if (isCalm()) return
  const from = getComputedStyle(sheet).transform
  const picture = sheet.cloneNode(true) as HTMLElement
  picture.removeAttribute('open')
  picture.style.transform = ''
  picture.classList.add('leaving')
  picture.inert = true
  picture.ariaHidden = 'true'
  for (const el of picture.querySelectorAll('[id], [name]')) (el.removeAttribute('id'), el.removeAttribute('name'))
  const typed = sheet.querySelectorAll('textarea')
  picture.querySelectorAll('textarea').forEach((el, i) => (el.value = typed[i]!.value))
  const shade = document.createElement('div')
  shade.className = 'shade'
  ;(sheet.parentElement?.closest('dialog[open]') ?? document.body).append(shade, picture)
  const body = picture.querySelector('.sheet-body')
  if (body) body.scrollTop = sheet.querySelector('.sheet-body')!.scrollTop
  shade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: TIME, easing: EASE, fill: 'forwards' })
  const leaving = picture.animate([{ transform: from }, { transform: 'translateY(100%)' }], { duration: TIME, easing: EASE, fill: 'forwards' })
  leaving.onfinish = leaving.oncancel = () => {
    picture.remove()
    shade.remove()
  }
}

// A sheet that gets taller or shorter while it is open slides to its new height
// instead of jumping there. Its buttons stay where they are.
function useSteady(dialog: RefObject<HTMLDialogElement | null>) {
  useLayoutEffect(() => {
    const el = dialog.current!
    const room = () => document.documentElement.style.getPropertyValue('--height')
    let was = { height: el.offsetHeight, room: room() }
    const watcher = new ResizeObserver(() => {
      const now = { height: el.offsetHeight, room: room() }
      const by = now.height - was.height
      // The keyboard brings its own movement.
      const isOwn = now.room === was.room
      was = now
      if (!isOwn || !el.open || Math.abs(by) < 2 || by < -now.height || isCalm()) return
      const time = { duration: TIME, easing: EASE, composite: 'add' as const }
      const sliding = el.animate([{ transform: `translateY(${by}px)` }, { transform: 'translateY(0)' }], time)
      const foot = el.querySelector(':scope > footer')
      if (by > 0) foot?.animate([{ transform: `translateY(${-by}px)` }, { transform: 'translateY(0)' }], time)
      else {
        // Shorter, it starts too high, so its color goes on below it.
        el.style.boxShadow = `0 ${-by}px 0 var(--raised)`
        sliding.onfinish = () => (el.style.boxShadow = '')
      }
    })
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [])
}

// Slides up from the bottom. A drag down, a tap beside it or Back closes it.
export function Sheet({ titleId, look = '', isStuck = false, onClose, children }: { titleId: string; look?: string; isStuck?: boolean; onClose: () => void; children: ComponentChildren }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const drag = useRef<{ y: number; at: number; by: number; speed: number } | undefined>(undefined)
  const isBeside = useRef(false)
  const isTouched = useRef(false)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    // Browsers pick the first button, and frame it if the last thing done was typing.
    if (!document.activeElement?.matches('input, textarea')) (el.tabIndex = -1, el.focus({ preventScroll: true }))
    // As far as at the start, also when it grows on the way.
    el.style.setProperty('--rise', `${el.offsetHeight}px`)
    return () => slideOut(el)
  }, [])
  useSteady(dialog)

  const settle = (e: PointerEvent) => {
    const el = dialog.current!
    const { by, speed } = drag.current ?? { by: 0, speed: 0 }
    if (!drag.current) return
    drag.current = undefined
    if (!isStuck && e.type === 'pointerup' && (by > 110 || (by > 24 && speed > 0.5))) {
      return onClose()
    }
    el.style.transform = ''
    if (by > 0 && !isCalm()) el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: TIME, easing: EASE })
  }

  return (
    <dialog class={`sheet ${look}`} ref={dialog} aria-labelledby={titleId}
      onCancel={e => { if (e.target !== dialog.current) return; e.preventDefault(); if (!isStuck) onClose() }}
      // Browsers let a second Back through.
      onClose={e => { const el = dialog.current; if (e.target !== el || !el?.isConnected) return; if (isStuck) el.showModal(); else onClose() }}
      // Letting go of the press that opened this must not choose what is now under the finger.
      onPointerDownCapture={() => void (isTouched.current = true)}
      onClickCapture={e => { if (e.detail > 0 && !isTouched.current) { e.preventDefault(); e.stopPropagation() } }}
      onPointerDown={e => {
        const target = e.target as Element
        isBeside.current = target === dialog.current && e.clientY < dialog.current.getBoundingClientRect().top
        if (e.isPrimary && target.closest('dialog') === dialog.current && target.closest('.grip, .sheet > header') && !target.closest('button')) {
          drag.current = { y: e.clientY, at: e.timeStamp, by: 0, speed: 0 }
          dialog.current!.setPointerCapture(e.pointerId)
        }
      }}
      onPointerMove={e => {
        const d = drag.current
        if (!d) return
        const by = Math.max(0, e.clientY - d.y) / (isStuck ? 6 : 1)
        d.speed = (by - d.by) / Math.max(1, e.timeStamp - d.at)
        // Felt where letting go would close it, on the way there and back.
        if (!isStuck && by > 110 !== d.by > 110) buzz('tick')
        Object.assign(d, { by, at: e.timeStamp })
        dialog.current!.style.transform = `translateY(${by}px)`
      }}
      onPointerUp={settle} onPointerCancel={settle}
      onClick={e => { if (isBeside.current && e.target === dialog.current && !isStuck) onClose() }}>
      <div class="grip" aria-hidden="true" />
      {children}
    </dialog>
  )
}

export function MenuRow({ d, label, end, onPick }: { d: string; label: string; end?: ComponentChildren; onPick: () => void }) {
  return <button class="menu-row" onClick={onPick}><Icon d={d} />{label}{end}</button>
}

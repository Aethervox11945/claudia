import { flushSync } from 'preact/compat'
import { useLayoutEffect, useRef } from 'preact/hooks'
import type { RefObject } from 'preact'
import { EASE, isCalm, TIME } from './native'

// Things that move when something opens, closes or changes places. The page is
// laid out once, as it will be. Then whatever moved is drawn where it was and
// slides over, which phones do without laying out or painting anything again.
//
// A scroller with `data-glider` names what in it moves. In a `.folded` box, a
// clip slides one way and what is in it the other, so the content stands still
// while its lower edge moves, in step with everything below.

type Shot = { rows: Map<HTMLElement, number>; folds: Map<HTMLElement, number> }

const running = new WeakMap<HTMLElement, Set<Animation>>()
const inside = (fold: HTMLElement) => fold.firstElementChild as HTMLElement

function look(root: HTMLElement): Shot {
  const what = root.dataset.glider!
  const rows: Shot['rows'] = new Map()
  const tops = new Map<HTMLElement, number>()
  // Parents come first, so a group's place is known before its rows'.
  for (const el of root.querySelectorAll<HTMLElement>(what)) {
    const { top } = el.getBoundingClientRect()
    const group = el.parentElement!.closest<HTMLElement>(what)
    tops.set(el, top)
    rows.set(el, top - ((group && tops.get(group)) ?? 0))
  }
  const folds: Shot['folds'] = new Map()
  // How much of it shows, also halfway.
  for (const el of root.querySelectorAll<HTMLElement>('.folded')) folds.set(el, Math.max(0, el.getBoundingClientRect().bottom - inside(el).getBoundingClientRect().top))

  return { rows, folds }
}

function play(root: HTMLElement, old: Shot, isNews: boolean) {
  for (const a of running.get(root) ?? []) a.cancel()
  const now = new Set<Animation>()
  running.set(root, now)
  // What is closing no longer counts, so the list may end higher up from here on.
  root.classList.add('measuring')
  root.scrollTop = Math.min(root.scrollTop, root.scrollHeight - root.clientHeight)
  root.classList.remove('measuring')

  const { rows, folds } = look(root)
  // Read everything first: a change in between would lay out the page again.
  const moves: [HTMLElement, Keyframe[], KeyframeAnimationOptions?][] = []
  for (const [el, height] of folds) {
    // Part of what is just opening: it comes into view with that.
    const around = el.parentElement!.closest<HTMLElement>('.folded')
    if (!old.folds.has(el) && around && root.contains(around) && !old.folds.has(around)) continue
    const from = (old.folds.get(el) ?? 0) - height
    const to = el.classList.contains('closing') ? -height : 0
    if (Math.abs(from - to) < 1 && to === 0) continue
    // Getting shorter, there is nothing to hide, and the clip would cut the top.
    if (from > 0) moves.push([el, [{ overflow: 'visible' }, { overflow: 'visible' }]])
    else {
      moves.push([el, [{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }], { fill: 'forwards' }])
      moves.push([inside(el), [{ transform: `translateY(${-from}px)` }, { transform: `translateY(${-to}px)` }], { fill: 'forwards' }])
    }
  }
  for (const [el, y] of rows) {
    const was = old.rows.get(el)
    if (was === undefined) {
      if (isNews) moves.push([el, [{ opacity: 0 }, { opacity: 1 }]])
      continue
    }
    const by = was - y
    if (Math.abs(by) < 1) continue
    const { top, bottom } = el.getBoundingClientRect()
    // Nobody sees what goes on far from the screen.
    if (Math.min(top, top + by) > innerHeight || Math.max(bottom, bottom + by) < 0) continue
    moves.push([el, [{ transform: `translateY(${by}px)` }, { transform: 'none' }]])
  }
  for (const [el, frames, more] of moves) {
    const a = el.animate(frames, { duration: TIME, easing: EASE, ...more })
    now.add(a)
    a.onfinish = () => {
      now.delete(a)
      if (!el.classList.contains('closing') && !el.parentElement?.classList.contains('closing')) a.cancel()
    }
  }
}

let isGliding = false

// Makes a change that someone tapped for, and lets the rest make room for it.
export function glide(from: Element, change: () => void) {
  const root = from.closest<HTMLElement>('[data-glider]')
  if (!root || isCalm()) return change()
  const old = look(root)
  isGliding = true
  try {
    flushSync(change)
  } finally {
    isGliding = false
  }
  play(root, old, false)
}

// The same for news from the PC: rows go to their new places instead of jumping.
export function useGlide(root: RefObject<HTMLElement | null>, isOn: boolean) {
  const old = useRef<Shot | undefined>(undefined)
  const wasOn = useRef(false)
  const el = root.current
  // While this renders, the page still shows how it was. What moves already goes on.
  old.current = el && isOn && wasOn.current && !isGliding && !running.get(el)?.size && !isCalm() ? look(el) : undefined
  wasOn.current = isOn
  useLayoutEffect(() => {
    if (old.current && root.current) play(root.current, old.current, true)
    old.current = undefined
  })
}

// Goes to another page inside a box, the way screens do: deeper comes in from
// the right over the old one, back uncovers what is below. `top` is where the
// new page is scrolled to.
export function turn(box: HTMLElement | null, isBack: boolean, change: () => void, top = 0) {
  const old = box?.firstElementChild
  if (!box || !old || isCalm()) {
    flushSync(change)
    return box?.scrollTo(0, top)
  }
  for (const left of box.querySelectorAll('.page.old')) left.remove()
  const picture = old.cloneNode(true) as HTMLElement
  const was = old.getBoundingClientRect().top
  flushSync(change)
  box.scrollTo(0, top)
  const page = box.firstElementChild as HTMLElement
  const by = was - page.getBoundingClientRect().top
  picture.classList.add('old')
  picture.inert = true
  picture.ariaHidden = 'true'
  picture.style.top = `${by}px`
  box.append(picture)
  const over = [{ transform: 'translateX(100%)' }, { transform: 'none' }]
  const under = [{ transform: 'translateX(-22%)', opacity: 0 }, { transform: 'none', opacity: 1 }]
  const time = { duration: TIME, easing: EASE, fill: 'both' as const }
  // The one that comes or goes on the right is on top.
  page.style.zIndex = isBack ? '0' : '1'
  const coming = page.animate(isBack ? under : over, time)
  const going = picture.animate((isBack ? over : under).toReversed(), time)
  coming.onfinish = () => coming.cancel()
  going.onfinish = going.oncancel = () => picture.remove()
}

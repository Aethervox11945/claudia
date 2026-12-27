import { useLayoutEffect, useRef } from 'preact/hooks'
import type { RefObject } from 'preact'
import { EASE, isCalm } from './native'

const running = new WeakMap<Element, Animation>()

// Where each row is, seen from the group it is in, which may move as well.
function places(root: HTMLElement) {
  const found = new Map<string, { el: HTMLElement; y: number }>()
  for (const el of root.querySelectorAll<HTMLElement>('[data-glide]')) {
    const group = el.parentElement!.closest<HTMLElement>('[data-glide]') ?? root
    found.set(el.dataset.glide!, { el, y: el.getBoundingClientRect().top - group.getBoundingClientRect().top + (group === root ? root.scrollTop : 0) })
  }
  return found
}

// When the order changes, rows slide to their new place instead of jumping.
export function useGlide(root: RefObject<HTMLElement | null>, order: string, isOn: boolean) {
  const last = useRef(order)
  const before = useRef<ReturnType<typeof places> | undefined>(undefined)
  // While this renders, the page still shows the old order.
  if (last.current !== order) {
    before.current = isOn && last.current !== '' && root.current && !isCalm() ? places(root.current) : undefined
    last.current = order
  }
  useLayoutEffect(() => {
    const old = before.current
    before.current = undefined
    if (!old || !root.current) return
    for (const { el } of old.values()) running.get(el)?.cancel()
    for (const [key, { el, y }] of places(root.current)) {
      const from = old.get(key)
      const by = from ? from.y - y : 0
      if (from && Math.abs(by) < 1) continue
      const top = el.getBoundingClientRect().top
      // Nobody sees what goes on far from the screen.
      if (Math.min(top, top + by) > innerHeight || Math.max(top, top + by) < -innerHeight) continue
      running.set(el, el.animate(from ? [{ transform: `translateY(${by}px)` }, { transform: 'none' }] : [{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: EASE }))
    }
  }, [order])
}

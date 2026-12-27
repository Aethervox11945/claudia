import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { buzz, isCalm, TIME } from './native'
import { Icon, PIN, Sheet } from './ui'

export type Entry = { id: string; name: string; about?: string; isPinned?: boolean }

const EDGE = 56

// A list to put in order by its handles. What is pinned stays above the rest.
export function Arrange({ title, about, entries, onOrder, onReset, onClose }: {
  title: string
  about: string
  entries: Entry[]
  onOrder: (ids: string[]) => void
  onReset?: () => void
  onClose: () => void
}) {
  // Its own from here on: news from the PC must not move rows under the finger.
  const [list, setList] = useState(entries)
  const box = useRef<HTMLUListElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const drag = useRef<{ from: number; to: number; y: number; at: number; scroll: number; height: number; isOver: boolean; frame: number } | undefined>(undefined)

  // Rows moved out of the way are now really there.
  useLayoutEffect(() => {
    const rows = [...box.current!.children] as HTMLElement[]
    for (const row of rows) Object.assign(row.style, { transition: 'none', transform: '' })
    void box.current!.offsetHeight
    for (const row of rows) row.style.transition = ''
  }, [list])

  const bounds = (i: number) => {
    const first = list.findIndex(e => e.isPinned === list[i]!.isPinned)
    return [first, list.findLastIndex(e => e.isPinned === list[i]!.isPinned)] as const
  }
  const move = (from: number, to: number) => {
    const next = [...list]
    next.splice(to, 0, ...next.splice(from, 1))
    setList(next)
    onOrder(next.map(e => e.id))
  }

  const place = () => {
    const d = drag.current!
    const by = d.at - d.y + scroller.current!.scrollTop - d.scroll
    const [low, high] = bounds(d.from)
    const to = Math.min(high, Math.max(low, d.from + Math.round(by / d.height)))
    const rows = box.current!.children as unknown as HTMLElement[]
    // A little give past the ends.
    const most = (high - d.from) * d.height
    const least = (low - d.from) * d.height
    const held = by > most ? most + (by - most) / 6 : by < least ? least + (by - least) / 6 : by
    rows[d.from]!.style.transform = `translateY(${held}px)`
    if (to === d.to) return
    d.to = to
    buzz('tick')
    for (let i = 0; i < rows.length; i++) {
      if (i === d.from) continue
      const shift = i > d.from && i <= to ? -d.height : i < d.from && i >= to ? d.height : 0
      rows[i]!.style.transform = shift ? `translateY(${shift}px)` : ''
    }
  }
  // Near an edge the list moves on by itself.
  const roll = () => {
    const d = drag.current
    if (!d || d.isOver) return
    const el = scroller.current!
    const { top, bottom } = el.getBoundingClientRect()
    const speed = d.at < top + EDGE ? d.at - top - EDGE : d.at > bottom - EDGE ? d.at - bottom + EDGE : 0
    if (speed) {
      const was = el.scrollTop
      el.scrollTop += Math.max(-10, Math.min(10, speed / 5))
      if (el.scrollTop !== was) place()
    }
    d.frame = requestAnimationFrame(roll)
  }
  const drop = (isDone: boolean) => {
    const d = drag.current
    if (!d || d.isOver) return
    d.isOver = true
    cancelAnimationFrame(d.frame)
    const rows = box.current!.children as unknown as HTMLElement[]
    const row = rows[d.from]!
    const to = isDone ? d.to : d.from
    if (!isDone) for (const other of rows) if (other !== row) other.style.transform = ''
    row.classList.remove('lifted')
    row.style.transform = `translateY(${(to - d.from) * d.height}px)`
    setTimeout(() => {
      drag.current = undefined
      if (!box.current) return
      if (to !== d.from) move(d.from, to)
      else row.style.transform = ''
    }, isCalm() ? 0 : TIME)
  }

  return (
    <Sheet titleId="arrange-title" onClose={onClose}>
      <header><div><h2 id="arrange-title">{title}</h2><p class="sub">{about}</p></div></header>
      <div class="sheet-body" ref={scroller}>
        <ul class="arrange" ref={box}>
          {list.map((e, i) => (
            <li key={e.id}>
              <span class="choice-text">{e.name}{e.about && <span class="sub">{e.about}</span>}</span>
              {e.isPinned && <Icon d={PIN} />}
              <button class="handle" aria-label={`Move ${e.name}. Position ${i + 1} of ${list.length}`}
                onKeyDown={k => {
                  const to = i + (k.key === 'ArrowUp' ? -1 : k.key === 'ArrowDown' ? 1 : 0)
                  const [low, high] = bounds(i)
                  if (to === i) return
                  k.preventDefault()
                  if (to >= low && to <= high && !drag.current) move(i, to)
                }}
                onPointerDown={p => {
                  if (drag.current || !p.isPrimary || p.button !== 0) return
                  p.currentTarget.setPointerCapture(p.pointerId)
                  const row = p.currentTarget.closest('li')!
                  row.classList.add('lifted')
                  drag.current = { from: i, to: i, y: p.clientY, at: p.clientY, scroll: scroller.current!.scrollTop, height: row.offsetHeight, isOver: false, frame: requestAnimationFrame(roll) }
                  buzz('firm')
                }}
                onPointerMove={p => { if (drag.current && !drag.current.isOver) { drag.current.at = p.clientY; place() } }}
                onPointerUp={() => drop(true)} onPointerCancel={() => drop(false)}>
                <Icon d="M4 7.5h12M4 12.5h12" />
              </button>
            </li>
          ))}
        </ul>
      </div>
      <footer>
        {onReset && <button class="button" onClick={() => { onReset(); onClose() }}>Sort by latest instead</button>}
        <button class="button main" onClick={onClose}>Done</button>
      </footer>
    </Sheet>
  )
}

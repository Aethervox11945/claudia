import { useState } from 'preact/hooks'
import type { Chat } from '../shared/types'
import { treeOf, whenText } from './rows'
import { BRANCH, Chevron, Icon, Sheet, TICK } from './ui'

const some = (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`

// Which chat this belongs to, and a sheet with all of them to switch.
export function Family({ id, family }: { id: string; family: Chat[] }) {
  const [isOpen, setOpen] = useState(false)
  const first = family[0]!
  const others = family.filter(c => c.id !== id)
  const waiting = others.filter(c => c.state === 'waiting').length
  const working = others.filter(c => c.state === 'working').length
  const go = (to: string) => {
    setOpen(false)
    // In place of this one, so that Back leads to the list.
    if (to !== id) location.replace(`#/chat/${to}`)
  }

  return (
    <>
      <button class="family" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon d={BRANCH} />
        <span class="title">{first.id === id ? `${some(family.length - 1)} started from here` : <>Started from <b>{first.title}</b></>}</span>
        {waiting > 0 ? <span class="needs">{waiting === 1 ? '1 needs you' : `${waiting} need you`}</span> : working > 0 && <span class="busy"><span class="pulse" aria-hidden="true" />{working} working</span>}
        <Chevron />
      </button>
      {isOpen && (
        <Sheet titleId="family-title" onClose={() => setOpen(false)}>
          <header><div><h2 id="family-title">Switch session</h2><p class="sub">The main chat, and what was started from it</p></div></header>
          <div class="sheet-body tree">
            {treeOf(family).map(({ chat: c, depth }) => (
              <button key={c.id} class="branch" style={`--depth:${Math.min(depth, 3)}`} aria-current={c.id === id ? 'page' : undefined} onClick={() => go(c.id)}>
                {depth > 0 && <Icon d={BRANCH} />}
                <span class="choice-text">{c.title}
                  {c.state === 'waiting' ? <span class="sub"><span class="needs">Needs your answer</span></span>
                    : <span class="sub">{c.state === 'working' ? <><span class="pulse" aria-hidden="true" />Working</> : depth === 0 ? `Main chat, ${whenText(c.at)}` : whenText(c.at)}</span>}
                </span>
                {c.id === id && <span class="here"><Icon d={TICK} />Open</span>}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  )
}

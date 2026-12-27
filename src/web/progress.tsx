import { useEffect, useState } from 'preact/hooks'
import type { Item, RunView } from '../shared/types'
import type { Steps } from '../shared/steps'
import { glide } from './glide'
import { Chevron, Fold, Icon, TICK } from './ui'

const NOW: [RegExp, string][] = [[/^Read /, 'Reading '], [/^Wrote /, 'Writing '], [/^Edited /, 'Editing '], [/^Searched /, 'Searching '], [/^Used /, 'Using '], [/^Started planning/, 'Planning'], [/^Sent you/, 'Sending you']]

// What Claude is at: the first call without a result, in words for right now.
export function doingNow(items: Item[]): string | undefined {
  const turn = items.findLastIndex(i => i.k === 'user')
  const answered = new Set(items.slice(turn + 1).map(i => (i.k === 'result' ? i.id : '')))
  const open = items.slice(turn + 1).filter(i => i.k === 'tool' && !i.step && !answered.has(i.id))
  const first = open[0]
  if (first?.k !== 'tool') return undefined
  // A command brings its own description.
  const [from, to] = /^(Bash|PowerShell)$/.test(first.name) ? [] : (NOW.find(([past]) => past.test(first.label)) ?? [])
  const label = first.label === 'Ran a command' ? 'Running a command' : from ? first.label.replace(from, to!) : first.label

  return open.length > 1 ? `${label}, and ${open.length - 1} more` : label
}

const lasted = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`)

export function Working({ state, since, doing }: { state: RunView['state']; since: number | undefined; doing: string }) {
  const [start] = useState(Date.now)
  const [now, setNow] = useState(start)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  // The clocks of the PC and the phone can differ a little.
  const seconds = Math.max(0, Math.round((now - Math.min(since ?? start, start)) / 1000))
  return (
    <p class="working">
      <span class="pulse" aria-hidden="true" />
      <span class="one-line" role="status">{state === 'stopping' ? 'Stopping' : state === 'waiting' ? 'Waiting for your answer' : doing}</span>
      {state === 'working' && seconds > 2 && <time>{lasted(seconds)}</time>}
    </p>
  )
}

const SAID = { pending: 'To do: ', in_progress: 'Now: ', completed: 'Done: ' }

export function StepList({ steps, isWorking }: { steps: Steps; isWorking: boolean }) {
  // The last one isn't always ticked off by Claude before it stops.
  const isOver = !isWorking && steps.all.every(s => s.state !== 'pending')
  const all = isOver ? steps.all.map(s => ({ ...s, state: 'completed' as const })) : steps.all
  const done = all.filter(s => s.state === 'completed').length
  const current = all.find(s => s.state === 'in_progress')
  const [isChosen, setChosen] = useState<boolean>()
  const isOpen = isChosen ?? isWorking
  return (
    <section class="progress" aria-label="Claude's steps">
      <button class="progress-head" aria-expanded={isOpen} onClick={e => glide(e.currentTarget, () => setChosen(!isOpen))}>
        <span class="one-line">{done === all.length ? 'All steps done' : isOpen || !current ? 'Steps' : (current.doing ?? current.text)}</span>
        <span class="sub">{done} of {all.length}</span><Chevron isOpen={isOpen} />
      </button>
      <div class="progress-bar" aria-hidden="true"><svg viewBox="0 0 100 1" preserveAspectRatio="none"><rect width={(done / all.length) * 100} height="1" /></svg></div>
      <Fold isOpen={isOpen}>{() => (
        <ol>{all.map((s, i) => (
          <li key={i} class={s.state}>
            <span class="step-mark" aria-hidden="true">{s.state === 'completed' ? <Icon d={TICK} /> : s.state === 'in_progress' && isWorking ? <span class="pulse" /> : <i />}</span>
            <span><span class="sr">{SAID[s.state]}</span>{s.state === 'in_progress' && isWorking ? (s.doing ?? s.text) : s.text}</span>
          </li>
        ))}</ol>
      )}</Fold>
    </section>
  )
}

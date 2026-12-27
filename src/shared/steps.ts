// Claude's task list. Tools of different versions and apps keep it, and most
// only tell what changes, so it is played back in order.

export type Step = { id?: string; call?: string; text: string; doing?: string; state: 'pending' | 'in_progress' | 'completed' }
export type StepChange =
  | { do: 'all'; steps: Step[] }
  | { do: 'add'; step: Step }
  // The number a new one got, which only its result tells.
  | { do: 'name'; call: string; id: string }
  | { do: 'set'; id: string; text?: string; doing?: string; state?: Step['state'] | 'deleted' }
  | { do: 'move'; isNext: boolean; done: number[]; start?: number }
// `at` is the line that last changed it.
export type Steps = { all: Step[]; at: number }

type Json = Record<string, any>
const MOST = 100
const words = (value: unknown) => (typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim().slice(0, 200) : undefined)
const stateOf = (value: unknown): Step['state'] => (value === 'in_progress' || value === 'completed' ? value : 'pending')

export function changeIn(name: string, input: Json, call: string): StepChange | undefined {
  if (name === 'TaskCreate') return { do: 'add', step: { call, text: words(input.subject) ?? 'Task', doing: words(input.activeForm), state: 'pending' } }
  if (name === 'TaskUpdate') {
    const state = input.status === 'deleted' ? 'deleted' : input.status === undefined ? undefined : stateOf(input.status)
    return { do: 'set', id: String(input.taskId), text: words(input.subject), doing: words(input.activeForm), state }
  }
  const isPlan = /^mcp__.+__update_plan$/.test(name)
  if (name !== 'TodoWrite' && !isPlan) return undefined
  const list = isPlan ? input.items : input.todos
  if (Array.isArray(list)) {
    return { do: 'all', steps: list.slice(0, MOST).map((s: Json) => ({ text: words(s?.content) ?? 'Step', doing: words(s?.activeForm), state: stateOf(s?.status) })) }
  }

  return isPlan ? { do: 'move', isNext: input.advance === true, done: Array.isArray(input.done) ? input.done.filter(Number.isInteger) : [], start: Number.isInteger(input.start) ? input.start : undefined } : undefined
}

export function changed(steps: Step[], c: StepChange): Step[] {
  if (c.do === 'all') return c.steps
  if (c.do === 'add') return [...steps, c.step].slice(-MOST)
  if (c.do === 'name') return steps.map(s => (s.call === c.call ? { ...s, id: c.id } : s))
  if (c.do === 'set') {
    if (c.state === 'deleted') return steps.filter(s => s.id !== c.id)
    const { state } = c
    return steps.map(s => (s.id === c.id ? { ...s, text: c.text ?? s.text, doing: c.doing ?? s.doing, state: state ?? s.state } : s))
  }
  const next = steps.map((s, i): Step => (c.done.includes(i + 1) || (c.isNext && s.state === 'in_progress') ? { ...s, state: 'completed' } : s))
  const start = c.start !== undefined ? c.start - 1 : c.isNext ? next.findIndex(s => s.state === 'pending') : -1

  return next.map((s, i) => (i === start ? { ...s, state: 'in_progress' } : c.start !== undefined && s.state === 'in_progress' ? { ...s, state: 'completed' } : s))
}

export function play(from: Steps, items: { at: number; step?: StepChange }[]): Steps {
  return items.reduce((now, { at, step }) => (step ? { all: changed(now.all, step), at } : now), from)
}

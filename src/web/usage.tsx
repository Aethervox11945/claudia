import { useEffect, useState } from 'preact/hooks'
import type { Limit, Plan, Tokens } from '../shared/types'
import { ApiError, loadPlan, loadTokens } from './api'
import { buzz } from './native'
import { Loading } from './ui'

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")

export function shortCount(n: number): string {
  // 999,950 is a million, not "1000K".
  for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
    if (n >= size * 0.9995) return `${(n / size).toFixed(n / size < 99.95 ? 1 : 0).replace(/\.0$/, '')}${unit}`
  }

  return String(n)
}

export function resetText(at: number, now = Date.now()): string {
  const minutes = Math.round((at - now) / 60_000)
  if (minutes < 1) return 'Resets now'
  if (minutes < 60) return `Resets in ${minutes} min`
  if (minutes < 24 * 60) return `Resets in ${Math.floor(minutes / 60)} h ${minutes % 60} min`

  return `Resets ${new Date(at).toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}`
}

// "claude-opus-5-6-20260101" is "Opus 5.6".
export function modelName(id: string): string {
  const [, name, version] = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-\d{8})?(?:\[.*)?$/.exec(id) ?? []
  return name && version ? `${name[0]!.toUpperCase()}${name.slice(1)} ${version.replace('-', '.')}` : id
}

function Meter({ limit: { name, used, resetsAt } }: { limit: Limit }) {
  const isLow = used >= 90
  return (
    <li class={isLow ? 'meter low' : 'meter'}>
      <p><span class="who">{name}</span><span>{Math.round(used)}% used</span></p>
      <svg viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label={`${Math.round(used)}% used`}><rect width="100" height="6" /><rect class="full" width={used} height="6" /></svg>
      {(resetsAt || isLow) && <p class="sub">{[used >= 100 ? 'Used up' : isLow && 'Almost used up', resetsAt && resetText(resetsAt)].filter(Boolean).join('. ')}</p>}
    </li>
  )
}

const dayName = (date: string) => new Date(`${date}T12:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

function Days({ days }: { days: Tokens['days'] }) {
  const [at, setAt] = useState(days.length - 1)
  const most = Math.max(1, ...days.map(d => d.tokens))
  const day = days[at]!
  return (
    <div class="days">
      <p><span class="sub">{at === days.length - 1 ? 'Today' : dayName(day.date)}</span><strong>{shortCount(day.tokens)}</strong></p>
      <div>
        <svg viewBox={`0 0 ${days.length * 10} 100`} preserveAspectRatio="none" aria-hidden="true">
          {days.map((d, i) => <rect key={d.date} class={i === at ? 'full' : ''} x={i * 10 + 1} width="8" y={100 - Math.max(1.5, (d.tokens / most) * 100)} height={Math.max(1.5, (d.tokens / most) * 100)} />)}
        </svg>
        <input type="range" min={0} max={days.length - 1} value={at} aria-label="Day" aria-valuetext={`${dayName(day.date)}: ${day.tokens.toLocaleString()} tokens`}
          onInput={e => { const next = Number(e.currentTarget.value); if (next !== at) (setAt(next), buzz('tick')) }} />
      </div>
      <p class="sub"><span>{dayName(days[0]!.date)}</span><span>Today</span></p>
    </div>
  )
}

export function Usage({ isOnline, account }: { isOnline: boolean; account: string | undefined }) {
  const [plan, setPlan] = useState<Plan>()
  const [tokens, setTokens] = useState<Tokens>()
  const [planError, setPlanError] = useState('')
  const [tokenError, setTokenError] = useState('')

  const load = () => {
    setPlanError('')
    setTokenError('')
    loadPlan().then(setPlan, e => setPlanError(messageOf(e)))
    loadTokens().then(setTokens, e => setTokenError(messageOf(e)))
  }
  // Another account has a plan of its own.
  useEffect(() => {
    if (isOnline) load()
  }, [isOnline, account])

  const sum = (n: number) => tokens!.days.slice(-n).reduce((all, d) => all + d.tokens, 0)
  return (
    <>
      <section>
        <h2>Plan and limits</h2>
        {!plan && !planError && <Loading what="Loading your limits" />}
        {plan && <>
          <p class="sub">{plan.name ? `Claude ${plan.name[0]!.toUpperCase()}${plan.name.slice(1)}` : 'No Claude subscription in use'}{account && `, ${account}`}</p>
          {plan.limits.length > 0 && <ul class="group">{plan.limits.map(l => <Meter key={l.name} limit={l} />)}</ul>}
          {plan.limits.length === 0 && <p>{plan.hasLimits ? "Claude Code couldn't read your limits just now." : "This login has no plan limits to show."}</p>}
        </>}
        <p class="error" aria-live="polite">{planError}</p>
        {isOnline && (planError || plan) && <button class="button small" onClick={load}>Refresh</button>}
      </section>
      <section>
        <h2>Tokens</h2>
        <p class="sub">Claude Code on this PC, with every account. Text read again from its cache isn't counted.</p>
        {!tokens && !tokenError && <Loading what="Counting tokens" />}
        {tokens && <>
          <div class="group">
            <dl class="sums"><div><dt>Today</dt><dd>{shortCount(sum(1))}</dd></div><div><dt>7 days</dt><dd>{shortCount(sum(7))}</dd></div><div><dt>30 days</dt><dd>{shortCount(sum(30))}</dd></div></dl>
            <Days days={tokens.days} />
          </div>
          {tokens.models.length > 0 && <ul class="group models">{tokens.models.map(m => <li key={m.id}><span class="who">{modelName(m.id)}</span><span>{shortCount(m.tokens)}</span></li>)}</ul>}
        </>}
        <p class="error" aria-live="polite">{tokenError}</p>
      </section>
    </>
  )
}

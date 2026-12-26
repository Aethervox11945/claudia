import { Worker } from 'node:worker_threads'
import type { SDKControlGetUsageResponse, UsageStats } from '@anthropic-ai/claude-agent-sdk'

import type { Limit, Plan, Tokens } from '../shared/types'

// What the plan has left, as Claude Code itself reports it. Only percentages
// and times leave the PC, nothing of the login.
export function toPlan(found: SDKControlGetUsageResponse): Plan {
  const limits: Limit[] = []
  const add = (name: string, window: { utilization: number | null; resets_at: string | null } | null | undefined) => {
    if (!window || typeof window.utilization !== 'number') return
    const at = window.resets_at ? Date.parse(window.resets_at) : NaN
    limits.push({ name, used: Math.min(100, Math.max(0, window.utilization)), ...(Number.isFinite(at) ? { resetsAt: at } : {}) })
  }
  const all = found.rate_limits
  if (all) {
    add('5 hours', all.five_hour)
    add('Week, all models', all.seven_day)
    const own = all.model_scoped ?? []
    for (const m of own) add(`Week, ${m.display_name}`, m)
    if (own.length === 0) {
      add('Week, Opus', all.seven_day_opus)
      add('Week, Sonnet', all.seven_day_sonnet)
    }
    if (all.extra_usage?.is_enabled && all.extra_usage.monthly_limit) add('Extra usage, month', { utilization: all.extra_usage.utilization, resets_at: null })
  }

  return { name: found.subscription_type ?? undefined, hasLimits: found.rate_limits_available, limits }
}

const dayOf = (at: number) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// The last 30 days, with a place for those without any.
export function toTokens(stats: Pick<UsageStats, 'recent'>, now = Date.now()): Tokens {
  const byDay = new Map<string, number>()
  const byModel = new Map<string, number>()
  for (const { date, usageByModel } of stats.recent?.days ?? []) {
    for (const [model, t] of Object.entries(usageByModel)) {
      // Like Claude Code's own count: without what was read from its cache.
      const count = t.inputTokens + t.outputTokens
      byDay.set(date, (byDay.get(date) ?? 0) + count)
      byModel.set(model, (byModel.get(model) ?? 0) + count)
    }
  }
  const noon = new Date(now).setHours(12, 0, 0, 0)
  const days = Array.from({ length: 30 }, (_, i) => {
    const date = dayOf(new Date(noon).setDate(new Date(noon).getDate() - 29 + i))
    return { date, tokens: byDay.get(date) ?? 0 }
  })

  return { days, models: [...byModel].filter(([, tokens]) => tokens > 0).sort((a, b) => b[1] - a[1]).map(([id, tokens]) => ({ id, tokens })) }
}

// Counting reads every transcript, so it happens beside the helper and not in it.
export function countTokens(): Promise<Tokens> {
  const script = `const { parentPort, workerData } = require('node:worker_threads')
import(workerData).then(sdk => sdk.readUsageStats({ recent: true })).then(stats => parentPort.postMessage({ recent: stats.recent }))`
  return new Promise((done, fail) => {
    const worker = new Worker(script, { eval: true, workerData: import.meta.resolve('@anthropic-ai/claude-agent-sdk') })
    const late = setTimeout(() => (void worker.terminate(), fail(new Error('Counting took too long.'))), 60_000)
    worker.once('message', stats => (clearTimeout(late), done(toTokens(stats)), void worker.terminate()))
    worker.once('error', e => (clearTimeout(late), fail(e)))
    worker.once('exit', () => (clearTimeout(late), fail(new Error('Counting stopped.'))))
  })
}

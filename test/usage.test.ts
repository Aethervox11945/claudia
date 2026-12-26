import assert from 'node:assert/strict'
import { test } from 'node:test'

import { toPlan, toTokens } from '../src/server/usage'
import { modelName, resetText, shortCount } from '../src/web/usage'

const session = { total_cost_usd: 0, total_api_duration_ms: 0, total_duration_ms: 0, total_lines_added: 0, total_lines_removed: 0, model_usage: {} }

test('limits become names, percentages and times', () => {
  const resets_at = '2026-06-10T15:00:00Z'
  assert.deepEqual(
    toPlan({
      session, subscription_type: 'max', rate_limits_available: true, behaviors: null,
      rate_limits: { five_hour: { utilization: 42, resets_at }, seven_day: { utilization: 130, resets_at: null }, seven_day_opus: null, model_scoped: [{ display_name: 'Fable', utilization: 7, resets_at }], extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, utilization: null } },
    }),
    { name: 'max', hasLimits: true, limits: [{ name: '5 hours', used: 42, resetsAt: Date.parse(resets_at) }, { name: 'Week, all models', used: 100 }, { name: 'Week, Fable', used: 7, resetsAt: Date.parse(resets_at) }] },
  )
  assert.deepEqual(toPlan({ session, subscription_type: null, rate_limits_available: false, rate_limits: null, behaviors: null }), { name: undefined, hasLimits: false, limits: [] })
})

test('tokens are counted for each of 30 days, without the cache', () => {
  const now = new Date(2026, 2, 30, 0, 5).getTime()
  const t = (inputTokens: number, outputTokens: number) => ({ inputTokens, outputTokens, cacheReadInputTokens: 1e6, cacheCreationInputTokens: 1e6 })
  const { days, models } = toTokens({ recent: { fromDate: '2026-03-01', days: [{ date: '2026-03-30', usageByModel: { a: t(1, 2), b: t(10, 0) } }, { date: '2026-03-28', usageByModel: { b: t(5, 5) } }] } }, now)
  assert.equal(days.length, 30)
  assert.equal(new Set(days.map(d => d.date)).size, 30)
  assert.deepEqual([days[0]!.date, days.at(-1)], ['2026-03-01', { date: '2026-03-30', tokens: 13 }])
  assert.equal(days.at(-3)!.tokens, 10)
  assert.deepEqual(models, [{ id: 'b', tokens: 20 }, { id: 'a', tokens: 3 }])
})

test('numbers, times and models are easy to read', () => {
  assert.deepEqual([0, 999, 1000, 15_250, 999_960, 2_000_000, 123_400_000].map(shortCount), ['0', '999', '1K', '15.3K', '1M', '2M', '123M'])
  assert.deepEqual([20_000, 5 * 60_000, 135 * 60_000].map(ms => resetText(ms, 0)), ['Resets now', 'Resets in 5 min', 'Resets in 2 h 15 min'])
  assert.deepEqual(['claude-opus-5-6', 'claude-haiku-5-5-20260101', 'claude-fable-5', 'other'].map(modelName), ['Opus 5.6', 'Haiku 5.5', 'Fable 5', 'other'])
})

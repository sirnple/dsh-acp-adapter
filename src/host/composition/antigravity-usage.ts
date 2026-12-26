import type { TokenUsage } from '@deepseek-ai/dsh-llm'

/**
 * Projects Antigravity's experimental ACP prompt usage into DSH's per-attempt
 * token buckets. The translation is deliberately vendor-gated: ACP only says
 * that Usage describes a prompt turn, not whether input includes cache traffic
 * or whether counts accumulate across turns.
 *
 * Antigravity 1.6.4 was measured on one synthetic session with two prompts:
 * - prompt 1 (cold): input 11755, output 22, cacheRead 0, total 11777;
 * - prompt 2 (cached): input 2298, output 21, cacheRead 9558,
 *   thought 19, total 11877 = 2298 + 9558 + 21.
 * The second response is therefore disjoint and per-prompt, not cumulative
 * with the first. outputTokens includes thoughtTokens, so reasoning is carried
 * only as an informational bucket and never added to output a second time.
 */
export function projectAntigravityTokenUsage(usage: unknown): TokenUsage | undefined {
  if (usage === null || typeof usage !== 'object' || Array.isArray(usage)) return undefined
  const raw = usage as Record<string, unknown>
  const inputTokens = nonNegativeInteger(raw['inputTokens'])
  const outputTokens = nonNegativeInteger(raw['outputTokens'])
  if (inputTokens === undefined || outputTokens === undefined) return undefined
  const cacheReadTokens = optionalBucket(raw['cachedReadTokens'])
  const cacheWriteTokens = optionalBucket(raw['cachedWriteTokens'])
  const reasoningTokens = optionalBucket(raw['thoughtTokens'])
  if (cacheReadTokens === null || cacheWriteTokens === null || reasoningTokens === null) return undefined
  const componentTotal = inputTokens + outputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)
  if (!Number.isSafeInteger(componentTotal)) return undefined
  const reportedTotal = raw['totalTokens']
  const totalTokens =
    reportedTotal === undefined || reportedTotal === null ? componentTotal : nonNegativeInteger(reportedTotal)
  if (totalTokens === undefined || totalTokens !== componentTotal) return undefined
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
  }
}

function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

/** `null`/`undefined` means an omitted bucket; `null` also flags invalid input. */
function optionalBucket(value: unknown): number | undefined | null {
  if (value === undefined || value === null) return undefined
  return nonNegativeInteger(value) ?? null
}

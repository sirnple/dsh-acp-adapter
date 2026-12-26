import type { TokenUsage } from '@deepseek-ai/dsh-llm'

/**
 * ACP requires `PromptResponse.usage` to be per-prompt, but leaves cache
 * inclusion and vendor metadata unspecified. Only interpret the wire shapes
 * measured for each supported Agent Provider; never guess for another one.
 */
export function projectAcpTokenUsage(
  runtime: string,
  response: { readonly usage?: unknown; readonly _meta?: unknown },
  contextUsage?: { readonly used: number },
): TokenUsage | undefined {
  const contextUsed = nonNegativeInteger(contextUsage?.used)
  if (runtime === 'antigravity') return projectAntigravityTokenUsage(response.usage, contextUsed)
  if (runtime === 'grok') return projectGrokTokenUsage(response._meta, contextUsed)
  return contextUsed === undefined ? undefined : { inputTokens: contextUsed, outputTokens: 0, totalTokens: contextUsed }
}

/** Prefer the prompt's context snapshot while keeping the response output count. */
function withContextUsage(usage: TokenUsage, contextUsed: number | undefined): TokenUsage {
  const authoritativeContext = nonNegativeInteger(contextUsed)
  if (authoritativeContext === undefined) return usage
  const total = authoritativeContext + usage.outputTokens
  if (!Number.isSafeInteger(total)) return usage
  return {
    inputTokens: authoritativeContext,
    outputTokens: usage.outputTokens,
    totalTokens: total,
    ...(usage.reasoningTokens === undefined ? {} : { reasoningTokens: usage.reasoningTokens }),
  }
}

/**
 * Antigravity 1.6.4 was measured on one synthetic session with two prompts:
 * - prompt 1 (cold): input 11755, output 22, cacheRead 0, total 11777;
 * - prompt 2 (cached): input 2298, output 21, cacheRead 9558,
 *   thought 19, total 11877 = 2298 + 9558 + 21.
 * The second response is disjoint and per-prompt, not cumulative with the
 * first. outputTokens includes thoughtTokens, so reasoning is informational
 * and never added to output a second time.
 *
 * A single ACP prompt can run many internal model calls. The response usage
 * then sums those calls and can exceed the model window, so it is not the
 * context occupancy of the next request. When this prompt delivered a vendor
 * `usage_update`, that prompt-side `used` value is the authoritative context
 * size. Keep the response output count and replace the aggregated prompt
 * buckets with `used`; an absent or invalid update retains the raw mapping.
 */
export function projectAntigravityTokenUsage(usage: unknown, contextUsed?: number): TokenUsage | undefined {
  if (!record(usage)) return undefined
  const inputTokens = nonNegativeInteger(usage['inputTokens'])
  const outputTokens = nonNegativeInteger(usage['outputTokens'])
  if (inputTokens === undefined || outputTokens === undefined) return undefined
  const cacheReadTokens = optionalBucket(usage['cachedReadTokens'])
  const cacheWriteTokens = optionalBucket(usage['cachedWriteTokens'])
  const reasoningTokens = optionalBucket(usage['thoughtTokens'])
  if (cacheReadTokens === null || cacheWriteTokens === null || reasoningTokens === null) return undefined
  const componentTotal = inputTokens + outputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0)
  if (!Number.isSafeInteger(componentTotal)) return undefined
  const reportedTotal = usage['totalTokens']
  const totalTokens =
    reportedTotal === undefined || reportedTotal === null ? componentTotal : nonNegativeInteger(reportedTotal)
  if (totalTokens === undefined || totalTokens !== componentTotal) return undefined
  return withContextUsage({
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
  }, contextUsed)
}

/**
 * Grok Build 1.0.116 ACP was measured on one synthetic session with two
 * prompts. `PromptResponse.usage` was null and the counts arrived in
 * `_meta.usage`:
 * - prompt 1: input 18396, output 381, cacheRead 1536, cacheWrite 0,
 *   reasoning 380, total 18777 = (18396 - 1536) + 1536 + 381;
 * - prompt 2: input 18806, output 28, cacheRead 18304, cacheWrite 0,
 *   reasoning 27, total 18834 = (18806 - 18304) + 18304 + 28.
 * Measured inputTokens includes cachedReadTokens; both cacheCreationTokens
 * readings were zero. outputTokens includes reasoningTokens.
 */
export function projectGrokTokenUsage(meta: unknown, contextUsed?: number): TokenUsage | undefined {
  if (!record(meta)) return undefined
  const usage = meta['usage']
  if (!record(usage)) return undefined
  const rawInput = nonNegativeInteger(usage['inputTokens'])
  const outputTokens = nonNegativeInteger(usage['outputTokens'])
  const cacheReadTokens = optionalBucket(usage['cachedReadTokens'])
  const cacheWriteTokens = optionalBucket(usage['cacheCreationTokens'])
  const reasoningTokens = optionalBucket(usage['reasoningTokens'])
  if (
    rawInput === undefined ||
    outputTokens === undefined ||
    cacheReadTokens === null ||
    cacheWriteTokens === null ||
    reasoningTokens === null
  )
    return undefined
  const cacheRead = cacheReadTokens ?? 0
  const cacheWrite = cacheWriteTokens ?? 0
  const reportedTotal = usage['totalTokens']
  const confirmedTotal =
    reportedTotal === undefined || reportedTotal === null ? undefined : nonNegativeInteger(reportedTotal)
  if (reportedTotal !== undefined && reportedTotal !== null && confirmedTotal === undefined) return undefined
  // Measurement confirmed raw input includes cacheRead. With no cache writes,
  // input + output is both the reported total and the DSH bucket sum. A future
  // nonzero cache write can be inside or outside raw input; only accept it
  // when the reported total identifies one of those two interpretations.
  let inputTokens: number
  let totalTokens: number
  if (cacheWrite === 0) {
    inputTokens = rawInput - cacheRead
    totalTokens = inputTokens + cacheRead + outputTokens
    if (!Number.isSafeInteger(totalTokens) || (confirmedTotal !== undefined && confirmedTotal !== totalTokens))
      return undefined
  } else {
    if (confirmedTotal === undefined || !Number.isSafeInteger(rawInput + outputTokens)) return undefined
    if (confirmedTotal === rawInput + outputTokens) inputTokens = rawInput - cacheRead - cacheWrite
    else if (confirmedTotal === rawInput + cacheWrite + outputTokens) inputTokens = rawInput - cacheRead
    else return undefined
    totalTokens = confirmedTotal
  }
  if (inputTokens < 0 || !Number.isSafeInteger(totalTokens)) return undefined
  return withContextUsage({
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
  }, contextUsed)
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

/** Missing buckets return undefined; malformed values return null so callers can reject them. */
function optionalBucket(value: unknown): number | undefined | null {
  if (value === undefined || value === null) return undefined
  return nonNegativeInteger(value) ?? null
}

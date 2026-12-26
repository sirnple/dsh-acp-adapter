import { expect, it } from 'vitest'
import { projectAcpTokenUsage, projectGrokTokenUsage } from '../../../src/host/composition/agent-usage.ts'

it('subtracts cached input from Grok prompt one measured on the real CLI', () => {
  const meta = {
    totalTokens: 18_784,
    modelId: 'grok-4.7',
    inputTokens: 18_396,
    outputTokens: 381,
    cachedReadTokens: 1_536,
    reasoningTokens: 380,
    usage: {
      inputTokens: 18_396,
      outputTokens: 381,
      totalTokens: 18_777,
      cachedReadTokens: 1_536,
      cacheCreationTokens: 0,
      reasoningTokens: 380,
      modelCalls: 1,
    },
  }
  expect(projectAcpTokenUsage('grok', { usage: null, _meta: meta })).toEqual({
    inputTokens: 16_860,
    outputTokens: 381,
    cacheReadTokens: 1_536,
    cacheWriteTokens: 0,
    reasoningTokens: 380,
    totalTokens: 18_777,
  })
})

it('projects each cached Grok prompt independently rather than accumulating the session', () => {
  const first = projectGrokTokenUsage({
    usage: {
      inputTokens: 18_396,
      outputTokens: 381,
      cachedReadTokens: 1_536,
      cacheCreationTokens: 0,
      reasoningTokens: 380,
      totalTokens: 18_777,
    },
  })
  const second = projectGrokTokenUsage({
    usage: {
      inputTokens: 18_806,
      outputTokens: 28,
      cachedReadTokens: 18_304,
      cacheCreationTokens: 0,
      reasoningTokens: 27,
      totalTokens: 18_834,
    },
  })
  expect(first).toMatchObject({ inputTokens: 16_860, cacheReadTokens: 1_536, totalTokens: 18_777 })
  expect(second).toEqual({
    inputTokens: 502,
    outputTokens: 28,
    cacheReadTokens: 18_304,
    cacheWriteTokens: 0,
    reasoningTokens: 27,
    totalTokens: 18_834,
  })
})

it('subtracts an explicit cache-creation bucket when raw Grok input includes it', () => {
  expect(
    projectGrokTokenUsage({
      usage: {
        inputTokens: 130,
        outputTokens: 20,
        cachedReadTokens: 70,
        cacheCreationTokens: 30,
        reasoningTokens: 5,
        totalTokens: 150,
      },
    }),
  ).toEqual({
    inputTokens: 30,
    outputTokens: 20,
    cacheReadTokens: 70,
    cacheWriteTokens: 30,
    reasoningTokens: 5,
    totalTokens: 150,
  })
})

it('retains cache creation separately when a future Grok report excludes it from input', () => {
  expect(
    projectGrokTokenUsage({
      usage: {
        inputTokens: 130,
        outputTokens: 20,
        cachedReadTokens: 70,
        cacheCreationTokens: 30,
        reasoningTokens: 5,
        totalTokens: 180,
      },
    }),
  ).toEqual({
    inputTokens: 60,
    outputTokens: 20,
    cacheReadTokens: 70,
    cacheWriteTokens: 30,
    reasoningTokens: 5,
    totalTokens: 180,
  })
})

it('does not reinterpret standard usage on a Grok response without vendor metadata', () => {
  expect(projectGrokTokenUsage({ usage: null, inputTokens: 1, outputTokens: 2, totalTokens: 3 })).toBeUndefined()
  expect(projectAcpTokenUsage('grok', { usage: { inputTokens: 1, outputTokens: 2 }, _meta: {} })).toBeUndefined()
})

it.each([
  ['negative input', { inputTokens: -1, outputTokens: 2, totalTokens: 1 }],
  ['incomplete', { inputTokens: 1 }],
  ['fractional output', { inputTokens: 1, outputTokens: 1.5, cachedReadTokens: 0 }],
  ['cache exceeds inclusive input', { inputTokens: 10, outputTokens: 2, cachedReadTokens: 11, totalTokens: 12 }],
  [
    'cache buckets exceed input',
    { inputTokens: 10, outputTokens: 2, cachedReadTokens: 8, cacheCreationTokens: 3, totalTokens: 12 },
  ],
  [
    'nonzero cache write with no total to disambiguate',
    { inputTokens: 130, outputTokens: 20, cachedReadTokens: 70, cacheCreationTokens: 30 },
  ],
  ['negative cache', { inputTokens: 10, outputTokens: 2, cachedReadTokens: -1, totalTokens: 12 }],
  [
    'non-integer reasoning',
    { inputTokens: 10, outputTokens: 2, cachedReadTokens: 0, reasoningTokens: 1.5, totalTokens: 12 },
  ],
  ['inconsistent reported total', { inputTokens: 10, outputTokens: 2, cachedReadTokens: 0, totalTokens: 13 }],
  ['total overflows safe integer', { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 2, cachedReadTokens: 0 }],
])('rejects unsafe Grok usage shape (%s)', (_name, usage) => {
  expect(projectGrokTokenUsage({ usage })).toBeUndefined()
})

it('keeps Antigravity disjoint mapping through the shared dispatcher', () => {
  expect(
    projectAcpTokenUsage('antigravity', {
      usage: {
        inputTokens: 2298,
        outputTokens: 21,
        cachedReadTokens: 9558,
        cachedWriteTokens: 0,
        thoughtTokens: 19,
        totalTokens: 11877,
      },
    }),
  ).toMatchObject({ inputTokens: 2298, outputTokens: 21, cacheReadTokens: 9558, totalTokens: 11877 })
})

it('projects Antigravity context occupancy from this prompt usage_update instead of aggregated call usage', () => {
  expect(
    projectAcpTokenUsage(
      'antigravity',
      {
        usage: {
          inputTokens: 663759,
          outputTokens: 9244,
          cachedReadTokens: 989587,
          cachedWriteTokens: 0,
          thoughtTokens: 3984,
          totalTokens: 1662590,
        },
      },
      { used: 263859 },
    ),
  ).toEqual({ inputTokens: 263859, outputTokens: 9244, totalTokens: 273103, reasoningTokens: 3984 })
})

it('keeps raw Antigravity usage when the prompt reported no usable context occupancy', () => {
  const response = { usage: { inputTokens: 2298, outputTokens: 21, cachedReadTokens: 9558, totalTokens: 11877 } }
  expect(projectAcpTokenUsage('antigravity', response, { used: -1 })).toMatchObject({
    inputTokens: 2298,
    cacheReadTokens: 9558,
    totalTokens: 11877,
  })
  expect(projectAcpTokenUsage('antigravity', response, { used: 1.5 })).toMatchObject({ inputTokens: 2298 })
})

it.each(['codex', 'claude', 'opencode', 'codebuddy', 'devin'])(
  'uses the vendor context snapshot for %s even when its prompt response carries cumulative usage',
  (runtime) => {
    expect(
      projectAcpTokenUsage(
        runtime,
        { usage: { inputTokens: 1000000, outputTokens: 5000, totalTokens: 1005000 } },
        { used: 263859 },
      ),
    ).toEqual({ inputTokens: 263859, outputTokens: 0, totalTokens: 263859 })
    expect(projectAcpTokenUsage(runtime, {})).toBeUndefined()
  },
)

it('prefers Grok usage_update context occupancy over its whole-prompt _meta usage', () => {
  const meta = {
    usage: { inputTokens: 18396, outputTokens: 381, cachedReadTokens: 1536, reasoningTokens: 380, totalTokens: 18777 },
  }
  expect(projectAcpTokenUsage('grok', { _meta: meta }, { used: 12000 })).toEqual({
    inputTokens: 12000,
    outputTokens: 381,
    totalTokens: 12381,
    reasoningTokens: 380,
  })
})

it('does not treat an unknown runtime or unmetered response as native accounting', () => {
  expect(
    projectAcpTokenUsage('unknown', { usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 } }),
  ).toBeUndefined()
  expect(projectAcpTokenUsage('antigravity', { usage: null })).toBeUndefined()
})

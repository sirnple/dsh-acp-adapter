import { expect, it } from 'vitest'
import { readNativeModelContexts } from '../../../src/runtime/session/model-context.ts'

it('reads Grok total context tokens per advertised model from native session metadata', () => {
  const metadata = readNativeModelContexts({
    currentModelId: 'grok-4.7',
    availableModels: [
      { modelId: 'grok-4.7', _meta: { totalContextTokens: 256_000, contextWindows: [256_000, 500_000] } },
      { modelId: 'grok-4.6', _meta: { totalContextTokens: 256_000 } },
      { modelId: 'grok-4.5', _meta: { totalContextTokens: 128_000 } },
      { modelId: 'grok-4.7-build-fast', _meta: { totalContextTokens: 256_000 } },
    ],
  })
  expect(metadata?.currentModelId).toBe('grok-4.7')
  expect([...(metadata?.windows ?? [])]).toEqual([
    ['grok-4.7', 256_000],
    ['grok-4.6', 256_000],
    ['grok-4.5', 128_000],
    ['grok-4.7-build-fast', 256_000],
  ])
})

it.each([
  ['null', null],
  ['array', []],
  ['missing fields', {}],
  ['wrong current type', { currentModelId: 7, availableModels: [] }],
  ['blank current', { currentModelId: ' ' }],
  ['control in current', { currentModelId: 'grok\n4' }],
])('returns no capability for malformed native metadata %s', (_name, value) => {
  expect(readNativeModelContexts(value)).toBeUndefined()
})

it('ignores invalid model entries while retaining validated capacities', () => {
  const metadata = readNativeModelContexts({
    currentModelId: 'grok-ok',
    availableModels: [
      null,
      { _meta: { totalContextTokens: 123 } },
      { modelId: '', _meta: { totalContextTokens: 123 } },
      { modelId: 'bad\nid', _meta: { totalContextTokens: 123 } },
      { modelId: 'no-meta' },
      { modelId: 'negative', _meta: { totalContextTokens: -1 } },
      { modelId: 'fraction', _meta: { totalContextTokens: 1.5 } },
      { modelId: 'string', _meta: { totalContextTokens: '256000' } },
      { modelId: 'huge', _meta: { totalContextTokens: 100_000_001 } },
      { modelId: 'grok-ok', _meta: { totalContextTokens: 256_000 } },
    ],
  })
  expect(metadata?.currentModelId).toBe('grok-ok')
  expect([...(metadata?.windows ?? [])]).toEqual([['grok-ok', 256_000]])
})

it('bounds the number of native models retained from one response', () => {
  const availableModels = Array.from({ length: 300 }, (_, i) => ({
    modelId: `model-${i}`,
    _meta: { totalContextTokens: 1_000 + i },
  }))
  const metadata = readNativeModelContexts({ currentModelId: 'model-0', availableModels })
  expect(metadata?.windows.size).toBe(256)
  expect(metadata?.windows.get('model-255')).toBe(1_255)
  expect(metadata?.windows.has('model-256')).toBe(false)
})

import { describe, expect, it } from 'vitest'
import {
  acpConfigOptionKind,
  acpSelectOption,
  isAcpModelOrReasoningOption,
  normalizeAcpConfigOptionKey,
} from '../../../src/contract/config-options.ts'

const canonicalReasoningKeys = ['thought_level', 'reasoning_effort'] as const
const reasoningAliases = [
  'thinking_level',
  'reasoning_level',
  'thinking_effort',
  'reasoning',
  'effort',
  'thinking',
] as const
const reasoningKeys = [...canonicalReasoningKeys, ...reasoningAliases] as const
const hyphenated = (key: string): string => key.replaceAll('_', '-')

describe('ACP config option classification', () => {
  it('normalizes only classification keys and leaves Agent values untouched', () => {
    expect(normalizeAcpConfigOptionKey(' Thought-Level ')).toBe('thought_level')
    expect(isAcpModelOrReasoningOption({ id: 'MODEL' })).toBe(false)
    expect(isAcpModelOrReasoningOption({ id: 'agent-model', category: 'MODEL' })).toBe(true)
    expect(isAcpModelOrReasoningOption({ id: 'thinking', category: 'thought-level' })).toBe(true)
    expect(isAcpModelOrReasoningOption({ id: 'thinking', category: 'reasoning-effort' })).toBe(true)
    expect(isAcpModelOrReasoningOption({ id: 'reasoning-effort' })).toBe(true)
    expect(isAcpModelOrReasoningOption({ id: 'temperature', category: 'model_config' })).toBe(false)
    expect(isAcpModelOrReasoningOption({ id: 'model', category: 'vendor-choice' })).toBe(false)
    expect(isAcpModelOrReasoningOption({ id: 'reasoning-effort', category: 'vendor-choice' })).toBe(false)
    expect(isAcpModelOrReasoningOption({ id: 'flag', category: 'model', type: 'boolean' })).toBe(false)
  })

  it.each(reasoningKeys)('classifies %s as reasoning when advertised as id or category', (key) => {
    expect(acpConfigOptionKind({ id: key, type: 'select' })).toBe('reasoning')
    expect(acpConfigOptionKind({ id: 'vendor-level', category: key, type: 'select' })).toBe('reasoning')
    expect(isAcpModelOrReasoningOption({ id: key, type: 'select' })).toBe(true)
    expect(isAcpModelOrReasoningOption({ id: 'vendor-level', category: key, type: 'select' })).toBe(true)
  })

  it.each(reasoningKeys.filter((key) => key.includes('_')))(
    'classifies hyphenated and mixed-case %s variants as reasoning',
    (key) => {
      const hyphen = hyphenated(key)
      expect(normalizeAcpConfigOptionKey(` ${hyphen.toUpperCase()} `)).toBe(key)
      expect(acpConfigOptionKind({ id: hyphen, type: 'select' })).toBe('reasoning')
      expect(acpConfigOptionKind({ id: hyphen.toUpperCase(), type: 'select' })).toBe('reasoning')
      expect(acpConfigOptionKind({ id: 'vendor-level', category: hyphen, type: 'select' })).toBe('reasoning')
      expect(acpConfigOptionKind({ id: 'vendor-level', category: ` ${hyphen.toUpperCase()} `, type: 'select' })).toBe(
        'reasoning',
      )
    },
  )

  it('keeps explicit model and mode categories ahead of reasoning-looking ids', () => {
    expect(acpConfigOptionKind({ id: 'thought_level', category: 'mode', type: 'select' })).toBe('mode')
    expect(acpConfigOptionKind({ id: 'reasoning', category: 'mode', type: 'select' })).toBe('mode')
    expect(acpConfigOptionKind({ id: 'thinking', category: 'model', type: 'select' })).toBe('model')
    expect(acpConfigOptionKind({ id: 'reasoning-effort', category: 'model', type: 'select' })).toBe('model')
    expect(acpConfigOptionKind({ id: 'mode', type: 'select' })).toBe('mode')
    expect(acpConfigOptionKind({ id: 'model', category: 'vendor-choice', type: 'select' })).toBeUndefined()
    expect(acpConfigOptionKind({ id: 'mode', category: 'vendor-choice', type: 'select' })).toBeUndefined()
    expect(acpConfigOptionKind({ id: 'thinking', category: 'vendor-choice', type: 'select' })).toBeUndefined()
    expect(acpConfigOptionKind({ id: 'reasoning', category: 'vendor-choice', type: 'select' })).toBeUndefined()
  })

  it('never classifies boolean or other non-select options as reasoning', () => {
    for (const key of reasoningKeys) {
      const flag = { id: key, type: 'boolean' }
      expect(acpConfigOptionKind(flag), key).toBeUndefined()
      expect(isAcpModelOrReasoningOption(flag), key).toBe(false)
      expect(acpSelectOption([flag], 'reasoning'), key).toBeUndefined()
      expect(acpConfigOptionKind({ id: 'vendor-level', category: key, type: 'boolean' }), key).toBeUndefined()
    }
    expect(acpConfigOptionKind({ id: 'mode', category: 'mode', type: 'boolean' })).toBeUndefined()
    expect(acpConfigOptionKind({ id: 'model', category: 'model', type: 'boolean' })).toBeUndefined()
    expect(acpConfigOptionKind({ id: 'thought_level', type: 'number' })).toBeUndefined()
  })
})

describe('ACP select option resolution', () => {
  it.each(reasoningKeys)('finds a %s reasoning select option with its original identity', (key) => {
    const option = { id: key, type: 'select' as const, currentValue: 'high' }
    expect(acpSelectOption([option], 'reasoning')).toBe(option)
    expect(acpSelectOption([{ id: 'reasoning', type: 'boolean' as const }, option], 'reasoning')).toBe(option)
  })

  it('prefers canonical thought_level and reasoning_effort declarations over aliases regardless of order', () => {
    const alias = { id: 'thinking_level', type: 'select' as const, currentValue: 'low' }
    const byCategory = { id: 'vendor', category: 'thought_level', type: 'select' as const, currentValue: 'high' }
    const byId = { id: 'reasoning-effort', type: 'select' as const, currentValue: 'max' }
    const categoryEffort = { id: 'vendor', category: 'reasoning_effort', type: 'select' as const, currentValue: 'medium' }
    expect(acpSelectOption([alias, byCategory], 'reasoning')).toBe(byCategory)
    expect(acpSelectOption([alias, byId], 'reasoning')).toBe(byId)
    expect(acpSelectOption([alias, categoryEffort], 'reasoning')).toBe(categoryEffort)
    expect(acpSelectOption([alias], 'reasoning')).toBe(alias)
  })

  it('falls back to the first advertised alias only when no canonical reasoning option exists', () => {
    const thinking = { id: 'thinking', type: 'select' as const, currentValue: 'high' }
    const effort = { id: 'reasoning_level', type: 'select' as const, currentValue: 'low' }
    const unrelated = { id: 'temperature', type: 'select' as const, currentValue: '0.2' }
    expect(acpSelectOption([unrelated, thinking, effort], 'reasoning')).toBe(thinking)
    expect(acpSelectOption([unrelated, effort, thinking], 'reasoning')).toBe(effort)
  })

  it('selects explicit model and mode categories by their declared kind over reasoning ids', () => {
    const model = { id: 'model', category: 'model', type: 'select' as const }
    const mode = { id: 'thought_level', category: 'mode', type: 'select' as const }
    expect(acpSelectOption([mode, model], 'model')).toBe(model)
    expect(acpSelectOption([model, mode], 'mode')).toBe(mode)
    expect(acpSelectOption([mode, model], 'reasoning')).toBeUndefined()
  })
})

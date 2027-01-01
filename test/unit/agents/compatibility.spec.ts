import { describe, expect, it } from 'vitest'
import {
  effectiveRuntimeOf,
  retiredAgentReason,
  ACP_AGENT_IDS,
  runtimeForCatalogId,
} from '../../../src/contract/agent-config.ts'
import {
  hasModelSpecificConfiguration,
  modelProbeOptions,
  sessionCompatibilityOptions,
  executableOverrideEnvFor,
  toolDiscoveryInstructions,
  sameSwitchableAgent,
  supportsAgentManagedModels,
} from '../../../src/agents/compatibility.ts'

describe('Agent compatibility boundaries', () => {
  it('keeps manual generic ACP profiles usable without adding a runtime', () => {
    expect(effectiveRuntimeOf('custom', { catalogId: 'codebuddy-code' } as {})).toBeUndefined()
    expect(retiredAgentReason('custom')).toBeUndefined()
    expect(sessionCompatibilityOptions(undefined)).toEqual({ enableClaudeDraftSubagents: false })
    expect(modelProbeOptions(undefined)).toEqual({ probeModelConfigOptions: false, probeModelConfigConcurrency: 1 })
    expect(executableOverrideEnvFor(undefined)).toBeUndefined()
  })

  it('discovers CodeBuddy model-specific configuration by actual handshake identity', () => {
    expect(hasModelSpecificConfiguration('codebuddy-code')).toBe(true)
    for (const name of ['codebuddy', 'CodeBuddy', 'custom', undefined])
      expect(hasModelSpecificConfiguration(name)).toBe(false)
  })

  it('requires the actual CodeBuddy peer or a verified anonymous fallback after Stop', () => {
    const profile = { command: '/opt/bin/codebuddy', args: ['--acp'] }
    const explicit = sessionCompatibilityOptions('codebuddy').refreshSessionAfterCancelledPrompt
    expect(explicit?.(undefined)).toBe(true)
    const manual = sessionCompatibilityOptions(undefined, profile).refreshSessionAfterCancelledPrompt
    expect(manual?.(undefined)).toBe(true)
    expect(manual?.('codebuddy-code')).toBe(true)
    expect(manual?.('OpenCode')).toBe(false)
    expect(sessionCompatibilityOptions('codex', profile).refreshSessionAfterCancelledPrompt).toBeUndefined()
    for (const launch of [
      { ...profile, command: 'custom-wrapper' },
      { ...profile, args: ['--acp', '--custom'] },
      { command: 'npx', args: ['-y', '@tencent-ai/codebuddy-code', '--acp'] },
    ]) {
      const refresh = sessionCompatibilityOptions(undefined, launch).refreshSessionAfterCancelledPrompt
      expect(refresh?.(undefined)).toBe(false)
      expect(refresh?.('codebuddy-code')).toBe(true)
    }
  })

  it('keeps other runtime opt-ins on their explicit bindings', () => {
    expect(sessionCompatibilityOptions('claude')).toEqual({ enableClaudeDraftSubagents: true })
    expect(sessionCompatibilityOptions('codex')).toEqual({ enableClaudeDraftSubagents: false })
    expect(modelProbeOptions('devin').probeModelConfigConcurrency).toBe(8)
    expect(modelProbeOptions('codex').probeModelConfigConcurrency).toBe(1)
  })

  it('retires explicit and legacy bindings without assigning a generic runtime', () => {
    expect(ACP_AGENT_IDS).not.toContain('kimi')
    expect(retiredAgentReason('custom', { runtime: 'kimi' })).toBeDefined()
    expect(retiredAgentReason('kimi')).toBeDefined()
    expect(retiredAgentReason('kimi', { runtime: 'codex' })).toBeUndefined()
    expect(effectiveRuntimeOf('kimi', { runtime: 'codex' })).toBe('codex')
  })

  it('binds Grok Build explicitly and tells it to use the current server-qualified MCP tool name', () => {
    expect(ACP_AGENT_IDS).toContain('grok')
    expect(effectiveRuntimeOf('grok', { runtime: 'grok' })).toBe('grok')
    expect(runtimeForCatalogId('grok-acp')).toBe('grok')
    const instructions = toolDiscoveryInstructions('grok', 'dshteam_0123456789abcdef')
    expect(instructions).toContain('dshteam_0123456789abcdef__<tool>')
    expect(instructions).toContain('never an unqualified tool name')
    expect(toolDiscoveryInstructions(undefined, 'dshteam_0123456789abcdef')).not.toContain('Grok')
  })

  it('allows named model changes only for an explicitly bound Grok runtime with a stable peer identity', () => {
    const grok = { command: 'grok.exe', args: ['agent', 'stdio'], runtime: 'grok' as const }
    expect(supportsAgentManagedModels(undefined, grok)).toBe(true)
    expect(supportsAgentManagedModels('Grok Build', grok)).toBe(true)
    expect(supportsAgentManagedModels('replacement', grok)).toBe(false)
    expect(supportsAgentManagedModels('Grok Build', { command: 'grok.exe', args: [] })).toBe(false)
    expect(supportsAgentManagedModels(undefined, { command: 'agy.exe', args: ['acp'], runtime: 'antigravity' })).toBe(
      false,
    )
    expect(sameSwitchableAgent(undefined, undefined, grok)).toBe(true)
    expect(sameSwitchableAgent(undefined, 'Grok Build', grok)).toBe(true)
    expect(sameSwitchableAgent(undefined, 'OpenCode', grok)).toBe(false)
  })

  it('allows Antigravity named model changes only with its explicit runtime and reported server identity', () => {
    const antigravity = { command: 'agy.exe', args: ['acp'], runtime: 'antigravity' as const }
    expect(supportsAgentManagedModels('Antigravity ACP Server', antigravity)).toBe(true)
    expect(supportsAgentManagedModels('Antigravity', antigravity)).toBe(true)
    expect(supportsAgentManagedModels(undefined, antigravity)).toBe(false)
    expect(supportsAgentManagedModels('replacement', antigravity)).toBe(false)
    expect(supportsAgentManagedModels('Antigravity ACP Server', { command: 'agy.exe', args: ['acp'] })).toBe(false)
    expect(sameSwitchableAgent('Antigravity ACP Server', 'Antigravity ACP Server', antigravity)).toBe(true)
    expect(sameSwitchableAgent('Antigravity ACP Server', 'replacement', antigravity)).toBe(false)
    expect(sameSwitchableAgent(undefined, 'Antigravity ACP Server', antigravity)).toBe(false)
  })

  it('recognizes a proxy-wrapped CodeBuddy launch only with the explicit runtime and exact binary', () => {
    const harness =
      'C:\\Users\\dev\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\app.asar\\dsh\\DeepSeek Harness.exe'
    const proxy = 'C:\\Users\\dev\\AppData\\Local\\Programs\\DeepSeek Harness\\resources\\external-acp-proxy.js'
    const bin = 'C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\@tencent-ai\\codebuddy-code\\bin'
    const wrapped = (binary: string, args?: string[], runtime?: 'codebuddy') => ({
      command: harness,
      args: args ?? [proxy, harness, `${bin}\\${binary}`, '--acp'],
      ...(runtime ? { runtime } : {}),
    })
    for (const binary of [
      'codebuddy',
      'codebuddy-code',
      'codebuddy.cmd',
      'codebuddy.exe',
      'codebuddy.js',
      'codebuddy.mjs',
      'codebuddy.cjs',
      'CodeBuddy-Code.CMD',
    ]) {
      const profile = wrapped(binary, undefined, 'codebuddy')
      expect(supportsAgentManagedModels(undefined, profile)).toBe(true)
      expect(sameSwitchableAgent(undefined, 'codebuddy-code', profile)).toBe(true)
    }

    const withoutRuntime = wrapped('codebuddy')
    expect(supportsAgentManagedModels(undefined, withoutRuntime)).toBe(false)
    expect(sameSwitchableAgent(undefined, 'codebuddy-code', withoutRuntime)).toBe(false)
    const otherBinary = wrapped('other-agent', undefined, 'codebuddy')
    expect(supportsAgentManagedModels(undefined, otherBinary)).toBe(false)
    const flagsAfterAcp = wrapped(
      'codebuddy',
      [proxy, harness, `${bin}\\codebuddy`, '--acp', '--verbose'],
      'codebuddy',
    )
    expect(supportsAgentManagedModels(undefined, flagsAfterAcp)).toBe(false)
    const flagBeforeAcp = {
      command: harness,
      args: [proxy, harness, `${bin}\\codebuddy`, '--verbose', '--acp'],
      runtime: 'codebuddy' as const,
    }
    expect(supportsAgentManagedModels(undefined, flagBeforeAcp)).toBe(false)
  })
})

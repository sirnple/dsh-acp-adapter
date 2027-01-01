import type * as acp from '@agentclientprotocol/sdk'
import { ReasoningEffortId, createUserMessage, markAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import {
  acpConfigOptionKind,
  acpSelectOption,
  isAcpModelOrReasoningOption,
} from '../../../src/contract/config-options.ts'
import { AcpProfileAdapter, type AcpProfileRuntime } from '../../../src/host/composition/profile-adapter.ts'
import type { AcpAgentConfig } from '../../../src/domain/session/agent-config.ts'
import type { DispatchLedgerStore, DispatchRecord } from '../../../src/runtime/session/dispatch-ledger.ts'
import type { AcpSidecar } from '../../../src/persistence/sidecar.ts'
import { drain, seam } from '../../support/profile-adapter.ts'
import { withSessionFacts } from '../../support/session-facts.ts'

const profile: AcpAgentConfig = { name: 'Test', command: 'agent', args: ['acp'], env: {} }
const message = createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } })
const request = (sessionId: string, extra: Partial<GenerateOptions> = {}): GenerateOptions =>
  markAgentLoopRequest({
    provider: 'acp-test',
    model: 'model-a',
    sessionId: sessionId as never,
    messages: [message],
    ...extra,
  })

class Ledger implements DispatchLedgerStore {
  records: DispatchRecord[] = []
  async begin(record: DispatchRecord): Promise<void> {
    this.records = [record]
  }
  async settle(_sessionId: string, key: string): Promise<void> {
    this.records = this.records.map((record) => (record.key === key ? { ...record, state: 'settled' } : record))
  }
  async read(_sessionId: string, key: string): Promise<DispatchRecord | undefined> {
    return this.records.find((record) => record.key === key)
  }
}

function sidecarTracking(desired: Array<{ id: string; value: string | boolean }>) {
  return {
    append: async () => undefined,
    readLatestBinding: async () => undefined,
    readModeIntent: async () => undefined,
    readRecoveryState: async () => undefined,
    writeRecoveryState: async () => undefined,
    writeOptionSnapshot: async () => undefined,
    readDesiredConfig: async () => undefined,
    updateDesiredConfig: async (_sessionId: unknown, patch: { values?: Array<{ id: string; value: string | boolean }> }) => {
      if (patch.values !== undefined) desired.push(...patch.values)
    },
  } as unknown as AcpSidecar
}

const session = () =>
  withSessionFacts({
    header: { cwd: '/workspace' },
    inheritedEventCount: 0,
    snapshotEvents: () => [
      { type: 'step/start', seq: 1, data: { turn: 1, step: 0 } },
      { type: 'user/message', seq: 2, data: message },
    ],
  })

function modelOption(currentValue = 'model-a'): acp.SessionConfigOption {
  return {
    id: 'model',
    name: 'Model',
    type: 'select',
    category: 'model',
    currentValue,
    options: [
      { value: 'model-a', name: 'Model A' },
      { value: 'model-b', name: 'Model B' },
    ],
  }
}

/** Vendor options keep their exact advertised id, labels and values. */
function reasoningOption(id: string, currentValue = 'low'): acp.SessionConfigOption {
  return {
    id,
    name: 'Vendor thinking',
    type: 'select',
    currentValue,
    options: [
      { value: 'low', name: 'Low', description: 'Quick' },
      { value: 'high', name: 'High', description: 'Deep' },
    ],
  }
}

function runtimeFor(
  calls: Array<[string, string | boolean]>,
  configOptions: NonNullable<AcpProfileRuntime['configOptions']>,
): AcpProfileRuntime {
  let currentOptions = configOptions
  return {
    acpSessionId: 'agent-session',
    get configOptions() {
      return currentOptions
    },
    initialize: async () => undefined,
    start: async () => undefined,
    setConfigOption: async (id, value, signal) => {
      signal?.throwIfAborted()
      calls.push([id, value])
      currentOptions = currentOptions.map((option) => {
        if (option.id !== id) return option
        return option.type === 'select'
          ? { ...option, currentValue: String(value) }
          : { ...option, currentValue: Boolean(value) }
      })
    },
    prompt: async () => ({ stopReason: 'end_turn' }) as never,
    close: async () => undefined,
  }
}

const vendorReasoningIds = ['thinking_level', 'thinking-level', 'reasoning', 'effort', 'thinking', 'reasoning-effort']

describe('ACP vendor reasoning option exposure', () => {
  it.each(vendorReasoningIds)('exposes %s values as DSH reasoning efforts through resolveModel', async (id) => {
    const option = reasoningOption(id, 'high')
    const adapter = new AcpProfileAdapter(
      'test',
      () => profile,
      seam(),
      () => undefined,
      new Ledger(),
      () => ({
        listModels: async () => [{ provider: 'acp-test', id: 'model-a', name: 'Model A' }],
        configOptionsForModel: () => [modelOption(), option],
      }),
    )
    try {
      const resolved = await adapter.resolveModel('acp-test', 'model-a')
      expect(resolved.reasoning).toMatchObject({
        defaultEffort: 'high',
        efforts: [
          { id: 'low', name: 'Low', description: 'Quick' },
          { id: 'high', name: 'High', description: 'Deep' },
        ],
      })
      expect(resolved.reasoning?.efforts.map((effort) => effort.id)).toEqual(['low', 'high'])
    } finally {
      await adapter.close()
    }
  })
})

describe('ACP vendor reasoning write-back', () => {
  it.each(vendorReasoningIds)('writes the exact %s option id and vendor value when converging', async (id) => {
    const calls: Array<[string, string | boolean]> = []
    const desired: Array<{ id: string; value: string | boolean }> = []
    const runtime = runtimeFor(calls, [modelOption(), reasoningOption(id, 'low')])
    const live = session()
    const sessionId = `session-${id}`
    const adapter = new AcpProfileAdapter(
      'test',
      () => profile,
      seam(),
      () => live,
      new Ledger(),
      undefined,
      () => runtime,
      sidecarTracking(desired),
    )
    try {
      await drain(adapter.stream(request(sessionId, { reasoningEffort: ReasoningEffortId('high') })))
      expect(calls).toEqual([[id, 'high']])
      expect(runtime.configOptions?.find((option) => option.id === id)?.currentValue).toBe('high')
      expect(desired).toContainEqual({ id, value: 'high' })
      const snapshot = await adapter.agentSessionSnapshot(sessionId)
      const reported = snapshot.configOptions?.find((option) => option.id === id)
      expect(reported).toMatchObject({ id, type: 'select', currentValue: 'high' })
      expect(isAcpModelOrReasoningOption(reported!)).toBe(true)
      expect(acpConfigOptionKind(reported!)).toBe('reasoning')
      expect(acpSelectOption(snapshot.configOptions, 'reasoning')).toBe(reported)
    } finally {
      await adapter.close()
    }
  })
})

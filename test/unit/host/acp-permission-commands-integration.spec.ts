import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage, markAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import { AcpProfileAdapter, type AcpProfileRuntime } from '../../../src/host/composition/profile-adapter.ts'
import { createAcpSidecar, type AcpSidecar } from '../../../src/persistence/sidecar.ts'
import { acpConfigOptionsSnapshot } from '../../../src/protocol/v1/config-options.ts'
import type { AcpAgentConfig } from '../../../src/domain/session/agent-config.ts'
import { firstTurnOptionsRecord } from '../../../src/domain/session/first-turn-options.ts'
import { withSessionFacts } from '../../support/session-facts.ts'

const roots: string[] = []
const sidecars: AcpSidecar[] = []
const contexts: Context[] = []
afterEach(async () => {
  for (const context of contexts.splice(0)) await context.fiber.dispose()
  for (const sidecar of sidecars.splice(0)) await sidecar.dispose().catch(() => undefined)
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

const sessionId = 'permission-mode-session'

function makeAdapter(
  runtimeFactory: (options: { onNativeCommandsChanged?: () => void }) => AcpProfileRuntime,
  options: {
    extraEvents?: readonly { type: string; data?: unknown; ignorable?: boolean }[]
    emptyBaseEvents?: boolean
    firstTurn?: boolean
    probeResult?: unknown
    setupHostRoot?: (hostRoot: Context, live: unknown) => void
    hostRoot?: Context
    controlsChanged?: (id: string) => void
    log?: (message: string) => void
  } = {},
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-acp-permission-commands-'))
  roots.push(root)
  const sidecar = createAcpSidecar({ root })
  sidecars.push(sidecar)
  const message = createUserMessage({ content: [{ type: 'text', text: 'first prompt' }], source: { kind: 'user' } })
  const events: Array<{ type: string; seq: number; data: unknown; ignorable?: boolean }> = options.emptyBaseEvents
    ? []
    : [
        { type: 'step/start', seq: 1, data: { turn: 1, step: 0 } },
        { type: 'user/message', seq: 2, data: message },
      ]
  ;(options.extraEvents ?? []).forEach((event) => {
    events.push({
      type: event.type,
      data: event.data,
      seq: events.length + 1,
      ...(event.ignorable === undefined ? {} : { ignorable: event.ignorable }),
    })
  })
  const live = withSessionFacts({
    id: sessionId,
    header: { cwd: os.tmpdir() },
    inheritedEventCount: 0,
    snapshotEvents: () => events,
    ...(options.firstTurn ? { firstTurnAcpRoute: (provider: string) => provider === 'acp-review' } : {}),
  })
  if (options.hostRoot !== undefined && options.setupHostRoot !== undefined) {
    options.setupHostRoot(options.hostRoot, live)
  }
  const profile = (): AcpAgentConfig => ({
    name: 'Permission/commands fixture',
    command: 'unused-fixture-agent',
    args: [],
    env: {},
    runtime: 'codebuddy',
  })
  const ledger = {
    begin: (record: Parameters<NonNullable<AcpSidecar['beginDispatch']>>[0]) => sidecar.beginDispatch(record),
    settle: (id: string, key: string) => sidecar.settleDispatch(id as never, key),
    read: (id: string, key: string) => sidecar.readDispatch(id as never, key),
  }
  const adapter = new AcpProfileAdapter(
    'review',
    profile,
    { ok: true as const, seam: undefined as never },
    () => live,
    ledger,
    options.probeResult === undefined
      ? () => ({
          async listModels() {
            return [{ id: 'model-a', name: 'Model A', provider: 'acp-review' }]
          },
        })
      : () => ({
          async listModels() {
            return [{ id: 'model-a', name: 'Model A', provider: 'acp-review' }]
          },
          probeSnapshot: () => ({ key: 'review', at: 1, result: options.probeResult }),
        }),
    runtimeFactory,
    sidecar,
    undefined,
    undefined,
    undefined,
    options.log,
    undefined,
    undefined,
    undefined,
    options.controlsChanged,
    options.hostRoot,
  )
  const request = markAgentLoopRequest({
    provider: 'acp-review',
    model: 'model-a',
    sessionId: sessionId as never,
    messages: [message],
  })
  const drain = async () => {
    for await (const _chunk of adapter.stream(request)) {
      // consume the production adapter stream
    }
  }
  return { adapter, drain, sidecar, live, events }
}

function configModeRuntime(options: {
  readonly choices: readonly { value: string; name: string }[]
  readonly initial: string
  readonly failSet?: boolean
}) {
  let current = options.initial
  const calls: Array<{ kind: 'config'; id: string; value: unknown }> = []
  const promptModes: string[] = []
  return {
    calls,
    promptModes,
    runtime: {
      acpSessionId: 'agent-config-mode',
      agentInfo: { name: 'mode-fixture', version: '1' },
      protocolVersion: 1,
      agentCapabilities: { sessionCapabilities: { resume: {} } },
      get configOptions() {
        return acpConfigOptionsSnapshot([
          {
            id: 'model',
            name: 'Model',
            category: 'model',
            type: 'select',
            currentValue: 'model-a',
            options: [{ value: 'model-a', name: 'Model A' }],
          },
          {
            id: 'mode',
            name: 'Mode',
            category: 'mode',
            type: 'select',
            currentValue: current,
            options: options.choices.map((choice) => ({ ...choice })),
          },
        ])
      },
      start: async () => undefined,
      restore: async () => 'resumed' as const,
      setConfigOption: async (id: string, value: unknown) => {
        calls.push({ kind: 'config', id, value })
        if (options.failSet) throw new Error('mode RPC unavailable')
        if (id === 'mode' && typeof value === 'string') current = value
      },
      prompt: async () => {
        promptModes.push(current)
        return { stopReason: 'end_turn' } as never
      },
      close: async () => undefined,
    } satisfies AcpProfileRuntime,
  }
}

function legacyModeRuntime(options: {
  readonly choices: readonly { id: string; name: string }[]
  readonly initial: string
}) {
  let current = options.initial
  const setMode = vi.fn(async (id: string) => {
    current = id
  })
  const promptModes: string[] = []
  const setConfigOption = vi.fn(async () => undefined)
  return {
    setMode,
    setConfigOption,
    promptModes,
    runtime: {
      acpSessionId: 'agent-legacy-mode',
      agentInfo: { name: 'legacy-mode-fixture', version: '1' },
      protocolVersion: 1,
      agentCapabilities: { sessionCapabilities: { resume: {} } },
      configOptions: acpConfigOptionsSnapshot([
        {
          id: 'model',
          name: 'Model',
          category: 'model',
          type: 'select',
          currentValue: 'model-a',
          options: [{ value: 'model-a', name: 'Model A' }],
        },
      ]),
      get currentModeId() {
        return current
      },
      get modes() {
        return {
          currentModeId: current,
          availableModes: options.choices.map((choice) => ({ ...choice })),
        }
      },
      start: async () => undefined,
      restore: async () => 'resumed' as const,
      setMode,
      setConfigOption,
      prompt: async () => {
        promptModes.push(current)
        return { stopReason: 'end_turn' } as never
      },
      close: async () => undefined,
    } satisfies AcpProfileRuntime,
  }
}

const antigravityChoices = [
  { value: 'default', name: 'Default' },
  { value: 'acceptEdits', name: 'Accept edits' },
  { value: 'auto', name: 'Auto' },
  { value: 'plan', name: 'Plan' },
] as const

describe('AcpProfileAdapter equivalent permission mode on first binding', () => {
  it('maps danger-full-access to default when the ACP choices have no bypass mode', async () => {
    const rt = configModeRuntime({ choices: antigravityChoices, initial: 'acceptEdits' })
    const controlsChanged = vi.fn()
    const f = makeAdapter(() => rt.runtime, {
      extraEvents: [{ type: 'permission/preset', data: { preset: 'danger-full-access' } }],
      controlsChanged,
    })
    try {
      await f.drain()
      expect(rt.calls).toEqual([{ kind: 'config', id: 'mode', value: 'default' }])
      expect(rt.promptModes).toEqual(['default'])
      expect(controlsChanged).toHaveBeenCalledWith(sessionId)
    } finally {
      await f.adapter.close()
    }
  })

  it('maps workspace-write to default when the ACP current mode is auto', async () => {
    const rt = configModeRuntime({ choices: antigravityChoices, initial: 'auto' })
    const f = makeAdapter(() => rt.runtime, {
      extraEvents: [{ type: 'permission/preset', data: { preset: 'workspace-write' } }],
    })
    try {
      await f.drain()
      expect(rt.calls).toEqual([{ kind: 'config', id: 'mode', value: 'default' }])
      expect(rt.promptModes).toEqual(['default'])
    } finally {
      await f.adapter.close()
    }
  })

  it('issues no mode RPC when the ACP choice is already the equivalent default', async () => {
    const rt = configModeRuntime({ choices: antigravityChoices, initial: 'default' })
    const f = makeAdapter(() => rt.runtime, {
      extraEvents: [{ type: 'permission/preset', data: { preset: 'danger-full-access' } }],
    })
    try {
      await f.drain()
      expect(rt.calls).toEqual([])
      expect(rt.promptModes).toEqual(['default'])
    } finally {
      await f.adapter.close()
    }
  })

  it('uses legacy setMode(default) and never setConfigOption when auto has no auto choice in modes', async () => {
    const rt = legacyModeRuntime({
      choices: [
        { id: 'code', name: 'Code' },
        { id: 'default', name: 'Default' },
      ],
      initial: 'code',
    })
    const f = makeAdapter(() => rt.runtime, {
      extraEvents: [{ type: 'permission/preset', data: { preset: 'auto' } }],
    })
    try {
      await f.drain()
      expect(rt.setMode).toHaveBeenCalledTimes(1)
      expect(rt.setMode).toHaveBeenCalledWith('default')
      expect(rt.setConfigOption).not.toHaveBeenCalled()
      expect(rt.promptModes).toEqual(['default'])
    } finally {
      await f.adapter.close()
    }
  })

  it('restores a saved desiredConfig mode plan without applying an automatic default mapping', async () => {
    const rt = configModeRuntime({ choices: antigravityChoices, initial: 'acceptEdits' })
    const f = makeAdapter(() => rt.runtime, {
      extraEvents: [{ type: 'permission/preset', data: { preset: 'danger-full-access' } }],
    })
    try {
      await f.sidecar.updateDesiredConfig(sessionId as never, {
        profileId: 'review',
        values: [{ id: 'mode', value: 'plan' }],
      })
      await f.drain()
      expect(rt.calls).toEqual([{ kind: 'config', id: 'mode', value: 'plan' }])
      expect(rt.calls.some((call) => call.value === 'default')).toBe(false)
      expect(rt.promptModes).toEqual(['plan'])
    } finally {
      await f.adapter.close()
    }
  })

  it('contains a mode RPC failure, logs it and still runs the first prompt', async () => {
    const rt = configModeRuntime({ choices: antigravityChoices, initial: 'acceptEdits', failSet: true })
    const logs: string[] = []
    const f = makeAdapter(() => rt.runtime, {
      extraEvents: [{ type: 'permission/preset', data: { preset: 'danger-full-access' } }],
      log: (message) => logs.push(message),
    })
    try {
      await expect(f.drain()).resolves.toBeUndefined()
      expect(rt.calls).toEqual([{ kind: 'config', id: 'mode', value: 'default' }])
      expect(rt.promptModes).toEqual(['acceptEdits'])
      expect(logs.some((message) => message.includes('ACP equivalent mode mapping skipped for review'))).toBe(true)
    } finally {
      await f.adapter.close()
    }
  })
})

describe('AcpProfileAdapter first-turn equivalent mode preview', () => {
  const previewProbeResult = {
    kind: 'ok',
    models: [{ id: 'model-a', name: 'Model A', provider: 'acp-review' }],
    configOptions: [
      {
        type: 'select',
        id: 'model',
        category: 'model',
        name: 'Model',
        currentValue: 'model-a',
        options: [{ value: 'model-a', name: 'Model A' }],
      },
      {
        type: 'select',
        id: 'mode',
        category: 'mode',
        name: 'Mode',
        currentValue: 'acceptEdits',
        options: antigravityChoices.map((choice) => ({ ...choice })),
      },
    ],
    authMethods: [],
    agentInfo: null,
    agentCapabilities: {},
    cleanup: { close: 'done', delete: 'done' },
    capabilityHash: 'review',
    protocolVersion: 1,
  }

  it('previews the equivalent permission mode synchronously without starting a runtime, RPC, preselected write or event mutation', () => {
    const runtimeFactory = vi.fn(() => {
      throw new Error('firstTurnControls must not start a runtime')
    })
    const hostRoot = new Context()
    contexts.push(hostRoot)
    const probeResult = previewProbeResult
    const f = makeAdapter(runtimeFactory as never, {
      emptyBaseEvents: true,
      firstTurn: true,
      probeResult,
      extraEvents: [{ type: 'permission/preset', data: { preset: 'danger-full-access' } }],
      hostRoot,
      setupHostRoot: (root, live) => {
        root.provide('sessions', { get: (id: string) => (id === sessionId ? live : undefined) } as never)
      },
    })
    try {
      const snapshot = f.adapter.firstTurnControls(sessionId)
      expect(runtimeFactory).not.toHaveBeenCalled()
      expect(snapshot).toMatchObject({
        preselection: true,
        freshness: 'stale',
        editable: true,
        preselectionRevision: 0,
      })
      expect(snapshot?.preselected).toBeUndefined()
      expect(snapshot?.configOptions?.find((option) => option.id === 'mode')).toMatchObject({
        currentValue: 'default',
      })
      expect(snapshot?.configOptions?.find((option) => option.id === 'model')).toMatchObject({
        currentValue: 'model-a',
      })
      expect(f.events).toHaveLength(1)
      expect(f.events[0]).toMatchObject({ type: 'permission/preset', data: { preset: 'danger-full-access' } })
    } finally {
      void f.adapter.close()
    }
  })

  it('lets an explicit pending first-turn mode choice override the equivalent permission preview', () => {
    const runtimeFactory = vi.fn(() => {
      throw new Error('firstTurnControls must not start a runtime')
    })
    const hostRoot = new Context()
    contexts.push(hostRoot)
    const f = makeAdapter(runtimeFactory as never, {
      emptyBaseEvents: true,
      firstTurn: true,
      probeResult: previewProbeResult,
      extraEvents: [
        { type: 'permission/preset', data: { preset: 'danger-full-access' } },
        {
          type: firstTurnOptionsRecord,
          ignorable: true,
          data: {
            provider: 'acp-review',
            generation: 'g1',
            choices: [{ kind: 'config', id: 'mode', value: 'plan' }],
          },
        },
      ],
      hostRoot,
      setupHostRoot: (root, live) => {
        root.provide('sessions', { get: (id: string) => (id === sessionId ? live : undefined) } as never)
      },
    })
    try {
      expect(f.live.facts.firstTurnOptions?.choices).toEqual([{ kind: 'config', id: 'mode', value: 'plan' }])
      const snapshot = f.adapter.firstTurnControls(sessionId)
      expect(runtimeFactory).not.toHaveBeenCalled()
      expect(snapshot?.preselected).toEqual([{ kind: 'config', id: 'mode', value: 'plan' }])
      expect(snapshot?.configOptions?.find((option) => option.id === 'mode')).toMatchObject({
        currentValue: 'plan',
      })
      expect(snapshot?.configOptions?.some((option) => option.id === 'mode' && option.currentValue === 'default')).toBe(
        false,
      )
      expect(f.events).toHaveLength(2)
    } finally {
      void f.adapter.close()
    }
  })
})

describe('AcpProfileAdapter native commands bridge lifecycle', () => {
  it('registers availableCommands at first binding, replaces them on change, clears on undefined/release and stops after close', async () => {
    interface NativeDirectory {
      readonly connectionId: string
      readonly commands: readonly {
        readonly name: string
        readonly description?: string
        readonly inputHint?: string
      }[]
    }
    let directory: NativeDirectory | undefined = {
      connectionId: 'conn-1',
      commands: [
        { name: '/review', description: 'Review code', inputHint: '<file>' },
        { name: 'status' },
        { name: 'compact' },
      ],
    }
    let onChange: (() => void) | undefined
    const pending = new Map<string, { name: string; description: string; input?: unknown }>()
    const disposers: Array<{ name: string; dispose: ReturnType<typeof vi.fn> }> = []
    const registerCalls: Array<{ name: string; description: string; input?: unknown }> = []
    const commands = {
      register: vi.fn((definition: { name: string; description: string; input?: unknown }) => {
        registerCalls.push(definition)
        pending.set(definition.name, definition)
        const dispose = vi.fn(() => {
          if (pending.get(definition.name) === definition) pending.delete(definition.name)
        })
        disposers.push({ name: definition.name, dispose })
        return dispose
      }),
      find: vi.fn((_agent: unknown, name: string) => pending.get(name)),
    }
    const agent = {
      followup: vi.fn(),
      ctx: {
        get: vi.fn((name: string, strict?: boolean) =>
          name === 'commands' && strict === false ? commands : undefined,
        ),
      },
    }
    const hostRoot = new Context()
    contexts.push(hostRoot)
    hostRoot.provide('agents', { get: (id: string) => (id === sessionId ? agent : undefined) } as never)
    const runtime: AcpProfileRuntime = {
      acpSessionId: 'agent-native-commands',
      agentInfo: { name: 'commands-fixture', version: '1' },
      protocolVersion: 1,
      agentCapabilities: { sessionCapabilities: { resume: {} } },
      get nativeCommands() {
        return directory as never
      },
      start: async () => undefined,
      prompt: async () => ({ stopReason: 'end_turn' }) as never,
      close: async () => undefined,
    }
    const f = makeAdapter(
      (options) => {
        onChange = options.onNativeCommandsChanged
        return runtime
      },
      { hostRoot },
    )
    try {
      await f.drain()
      expect(onChange).toBeTypeOf('function')
      expect(pending.size).toBe(2)
      expect([...pending.keys()]).toEqual(['review', 'status'])
      expect(registerCalls[0]).toMatchObject({ name: 'review', input: { hint: '<file>', attachments: true } })
      expect(registerCalls[1]).toMatchObject({ name: 'status', description: '/status' })
      expect(Object.hasOwn(registerCalls[1]!, 'input')).toBe(false)
      expect(registerCalls.map((definition) => definition.name)).not.toContain('compact')
      expect(disposers).toHaveLength(2)
      expect(hostRoot.get('agents', false)).toBeDefined()

      // Changed nativeCommands: old batch disposes, same name can register again.
      directory = {
        connectionId: 'conn-2',
        commands: [
          { name: 'review', description: 'Review again' },
          { name: 'deploy', inputHint: '<env>' },
        ],
      }
      onChange!()
      expect(disposers.slice(0, 2).every((entry) => entry.dispose.mock.calls.length === 1)).toBe(true)
      expect([...pending.keys()]).toEqual(['review', 'deploy'])
      expect(registerCalls.slice(-2)).toMatchObject([
        { name: 'review', description: 'Review again' },
        { name: 'deploy', description: '/deploy', input: { hint: '<env>', attachments: true } },
      ])
      expect(registerCalls.filter((definition) => definition.name === 'review')).toHaveLength(2)

      // undefined clears the active batch.
      directory = undefined
      onChange!()
      expect(pending.size).toBe(0)
      expect(disposers.slice(2).every((entry) => entry.dispose.mock.calls.length === 1)).toBe(true)

      // Reappearing commands register again before close.
      directory = { connectionId: 'conn-3', commands: [{ name: 'audit' }] }
      onChange!()
      expect([...pending.keys()]).toEqual(['audit'])
      const auditDisposer = disposers.at(-1)!
      await f.adapter.close()
      expect(pending.size).toBe(0)
      expect(auditDisposer.dispose).toHaveBeenCalledTimes(1)
      const registerCallsAfterClose = registerCalls.length
      directory = { connectionId: 'conn-4', commands: [{ name: 'after-close' }] }
      onChange!()
      expect(registerCalls).toHaveLength(registerCallsAfterClose)
      expect(pending.size).toBe(0)
    } finally {
      await f.adapter.close().catch(() => undefined)
    }
  })
})

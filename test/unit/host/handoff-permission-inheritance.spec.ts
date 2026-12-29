import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { createHandoffDestination } from '../../../src/host/handoff/destination.ts'
import { HandoffPickerDefault } from '../../../src/host/handoff/picker-default.ts'
import type { AcpHandoffTarget } from '../../../src/contract/handoff.ts'

type Event = { type: string; data?: unknown; seq?: number }

interface FixtureOptions {
  readonly sourcePreset?: string
  readonly targetPreset?: string
  readonly sourceEvents?: readonly Event[]
  readonly targetEvents?: readonly Event[]
}

function makeSession(id: string, events: Event[], log?: string[]) {
  return {
    id,
    events,
    header: { id, cwd: '/workspace' },
    get seq() {
      return events.length
    },
    requestHeader: () => undefined,
    snapshotEvents: () => events,
    readEvents: vi.fn(async () => events),
    append: vi.fn((type: string, data: unknown) => {
      events.push({ type, data, seq: events.length })
      log?.push(`append:${id}:${type}`)
      return [events.at(-1)]
    }),
  }
}

function permissionService(log: string[], state: Map<object, string>, setCalls: Array<[unknown, string]>) {
  const service = {
    names: ['workspace-write', 'danger-full-access', 'auto', 'read-only'],
    current: vi.fn((session: unknown) => state.get(session as object) ?? 'custom'),
    set: vi.fn((session: unknown, name: string) => {
      setCalls.push([session, name])
      log.push(`permission:${(session as { id: string }).id}`)
      state.set(session as object, name)
    }),
  }
  return service
}

function destinationFixture(options: FixtureOptions = {}) {
  const log: string[] = []
  const state = new Map<object, string>()
  const setCalls: Array<[unknown, string]> = []
  const flushState: Array<string | undefined> = []
  const sourceEvents: Event[] = [...(options.sourceEvents ?? [])]
  const targetEvents: Event[] = [...(options.targetEvents ?? [])]
  const target: AcpHandoffTarget = { provider: 'acp-test', model: 'target-model' }
  const sourceSession = makeSession('source-session', sourceEvents, log)
  const agents = new Map<string, ReturnType<typeof makeAgent>>()
  const flush = vi.fn(async (session: object) => {
    log.push('flush')
    flushState.push(state.get(session))
  })
  const permissionPresets = permissionService(log, state, setCalls)
  const workspace = {
    id: 'workspace-1',
    path: '/workspace',
    defaultEnvironmentId: 'env-1',
    sessionIds: ['source-session'] as string[],
    attachSession: vi.fn(async (id: string) => {
      if (!workspace.sessionIds.includes(id)) workspace.sessionIds.push(id)
    }),
  }
  const sessions = {
    get: (id: string) => agents.get(id)?.session,
    flush,
  }
  const observeEvents = new Map<string, Event[]>()
  function makeAgent(id: string, session: ReturnType<typeof makeSession>) {
    const agent = {
      id,
      session,
      status: 'idle',
      inbox: { nextTurn: [] as unknown[], nextStep: [] as unknown[] },
      model: {
        current: () => target,
        select: vi.fn((selection: AcpHandoffTarget) => {
          log.push(`model:${id}`)
          agent.model.selected = selection
        }),
        selected: undefined as AcpHandoffTarget | undefined,
      },
      runMaintenance: vi.fn(async (task: (signal: AbortSignal) => Promise<void>) => task(new AbortController().signal)),
    }
    observeEvents.set(id, session.events)
    return agent
  }
  const sourceAgent = makeAgent('source-session', sourceSession)
  agents.set('source-session', sourceAgent)
  state.set(sourceSession, options.sourcePreset ?? 'danger-full-access')
  const sessionController = {
    resolveAgent: vi.fn(async (id: string) => {
      const agent = agents.get(id)
      return agent === undefined ? { error: new Error('missing agent') } : { agent }
    }),
    create: vi.fn(async (request: { sessionId: string }) => {
      const session = makeSession(request.sessionId, targetEvents, log)
      const agent = makeAgent(request.sessionId, session)
      agents.set(request.sessionId, agent)
      state.set(session, options.targetPreset ?? 'workspace-write')
      return { sessionId: request.sessionId }
    }),
  }
  const services = {
    permissionPresets,
    workspaceRegistry: {
      list: () => [workspace],
      resolveBySession: () => workspace,
      environments: {
        get: () => ({ id: 'env-1', resources: [{ path: '/workspace' }] }),
        mainDirectory: () => '/workspace',
      },
      archivedSessionIds: [] as string[],
    },
    sessionController,
    sessions,
    agents: { get: (id: string) => agents.get(id) },
    sessionQuery: {
      observeSession: (id: string) => {
        const events = observeEvents.get(id) ?? []
        return {
          header: { id, cwd: '/workspace' },
          cursor: events.length - 1,
          data: {
            readEvents: async (from: number, to: number) => events.slice(from, to),
          },
          [Symbol.dispose]() {},
        }
      },
    },
    sessionPersistence: { stat: vi.fn(async () => undefined) },
    llm: {
      listModels: vi.fn(async () => [{ id: target.model }]),
      resolveCallConfig: vi.fn(async () => ({ provider: target.provider, model: target.model })),
    },
    workingDirectory: undefined,
    agentPresets: undefined,
  }
  const ctx = {
    get: vi.fn((name: keyof typeof services) => services[name]),
  }
  return {
    ctx: ctx as unknown as Context,
    target,
    log,
    state,
    setCalls,
    flush,
    flushState,
    sourceAgent,
    targetEvents,
    agents,
    workspace,
    sessionController,
    permissionPresets,
  }
}

describe('createHandoffDestination immediate permission inheritance', () => {
  it('copies danger-full-access after model selection and before flushing the destination', async () => {
    const f = destinationFixture({ sourcePreset: 'danger-full-access', targetPreset: 'workspace-write' })
    const authorize = vi.fn()
    const id = await createHandoffDestination(f.ctx, 'source-session', f.target, 'destination-id', authorize)
    expect(id).toBe('destination-id')
    const destination = f.agents.get('destination-id')!
    expect(f.state.get(destination.session)).toBe('danger-full-access')
    expect(f.setCalls).toEqual([[destination.session, 'danger-full-access']])
    expect(f.permissionPresets.set).toHaveBeenCalledWith(destination.session, 'danger-full-access')
    expect(destination.model.select).toHaveBeenCalledWith(f.target)
    expect(f.log).toEqual(['model:destination-id', 'permission:destination-id', 'flush'])
    expect(f.flush).toHaveBeenCalledWith(destination.session)
    expect(f.flushState).toEqual(['danger-full-access'])
    expect(f.sessionController.create).toHaveBeenCalledWith({
      sessionId: 'destination-id',
      workspaceId: 'workspace-1',
    })
    expect(authorize).toHaveBeenCalled()
  })

  it('copies the auto preset to a new destination before flush', async () => {
    const f = destinationFixture({ sourcePreset: 'auto', targetPreset: 'workspace-write' })
    const id = await createHandoffDestination(f.ctx, 'source-session', f.target, 'destination-id', vi.fn())
    expect(id).toBe('destination-id')
    const destination = f.agents.get('destination-id')!
    expect(f.state.get(destination.session)).toBe('auto')
    expect(f.setCalls).toEqual([[destination.session, 'auto']])
    expect(f.log).toEqual(['model:destination-id', 'permission:destination-id', 'flush'])
    expect(f.flushState).toEqual(['auto'])
  })

  it('still selects the model and flushes when the destination already has the same named preset', async () => {
    const f = destinationFixture({ sourcePreset: 'danger-full-access', targetPreset: 'danger-full-access' })
    const id = await createHandoffDestination(f.ctx, 'source-session', f.target, 'destination-id', vi.fn())
    expect(id).toBe('destination-id')
    const destination = f.agents.get('destination-id')!
    expect(f.state.get(destination.session)).toBe('danger-full-access')
    expect(f.permissionPresets.set).not.toHaveBeenCalled()
    expect(destination.model.select).toHaveBeenCalledTimes(1)
    expect(f.log).toEqual(['model:destination-id', 'flush'])
    expect(f.flushState).toEqual(['danger-full-access'])
  })

  it('copies a custom sandbox/approval pair into the new destination before flush', async () => {
    const f = destinationFixture({
      sourcePreset: 'custom',
      targetPreset: 'custom',
      sourceEvents: [
        { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
        { type: 'approval/policy', data: { policy: 'never' } },
      ],
      targetEvents: [
        { type: 'sandbox/mode', data: { mode: 'workspace-write' } },
        { type: 'approval/policy', data: { policy: 'ask' } },
      ],
    })
    const id = await createHandoffDestination(f.ctx, 'source-session', f.target, 'destination-id', vi.fn())
    expect(id).toBe('destination-id')
    const destination = f.agents.get('destination-id')!
    expect(f.permissionPresets.set).not.toHaveBeenCalled()
    expect(destination.session.append).toHaveBeenNthCalledWith(1, 'sandbox/mode', { mode: 'danger-full-access' })
    expect(destination.session.append).toHaveBeenNthCalledWith(2, 'approval/policy', { policy: 'never' })
    expect(f.targetEvents.slice(-2)).toEqual([
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' }, seq: 2 },
      { type: 'approval/policy', data: { policy: 'never' }, seq: 3 },
    ])
    expect(f.log).toEqual([
      'model:destination-id',
      'append:destination-id:sandbox/mode',
      'append:destination-id:approval/policy',
      'flush',
    ])
    expect(f.flushState).toEqual(['custom'])
  })
})

function pickerFixture(options: FixtureOptions = {}) {
  const log: string[] = []
  const state = new Map<object, string>()
  const setCalls: Array<[unknown, string]> = []
  const target: AcpHandoffTarget = { provider: 'acp-agent', model: 'selected' }
  const sourceEvents: Event[] = [...(options.sourceEvents ?? [])]
  const blankEvents: Event[] = [...(options.targetEvents ?? [])]
  const sourceSession = makeSession('source-session', sourceEvents, log)
  sourceSession.header = { id: 'source-session', cwd: '/workspace', origin: undefined } as never
  sourceSession.requestHeader = () => ({ config: { provider: 'native', model: 'source' } }) as never
  const blankSession = makeSession('blank-session', blankEvents, log)
  const agents = new Map<string, ReturnType<typeof makeAgent>>()
  const sessions = {
    get: (id: string) => agents.get(id)?.session,
    flush: vi.fn(async (session: object) => {
      log.push(`flush:${(session as { id: string }).id}`)
    }),
  }
  const workspace = { id: 'workspace-1', path: '/workspace', sessionIds: ['source-session', 'blank-session'] }
  const permissionPresets = permissionService(log, state, setCalls)
  function makeAgent(id: string, session: ReturnType<typeof makeSession>) {
    const agent = {
      id,
      session,
      status: 'idle',
      inbox: { nextTurn: [] as unknown[], nextStep: [] as unknown[] },
      model: {
        current: () => target,
        select: vi.fn((selection: AcpHandoffTarget) => {
          log.push(`model:${id}`)
          agent.model.selected = selection
        }),
        selected: undefined as AcpHandoffTarget | undefined,
      },
      runMaintenance: vi.fn(async (task: (signal: AbortSignal) => Promise<void>) => task(new AbortController().signal)),
    }
    return agent
  }
  const sourceAgent = makeAgent('source-session', sourceSession)
  const blankAgent = makeAgent('blank-session', blankSession)
  agents.set(sourceAgent.id, sourceAgent)
  agents.set(blankAgent.id, blankAgent)
  state.set(sourceSession, options.sourcePreset ?? 'danger-full-access')
  state.set(blankSession, options.targetPreset ?? 'workspace-write')
  const services = {
    permissionPresets,
    workspaceRegistry: { list: () => [workspace], archivedSessionIds: [] as string[] },
    sessionController: {
      resolveAgent: vi.fn(async (id: string) => {
        const agent = agents.get(id)
        return agent === undefined ? { error: new Error('missing agent') } : { agent }
      }),
    },
    sessions,
    agents: { get: (id: string) => agents.get(id) },
    sessionQuery: {
      observeSession: (id: string) => {
        const events = agents.get(id)?.session.events ?? []
        return {
          header: { id, cwd: '/workspace' },
          cursor: events.length - 1,
          data: { readEvents: async (from: number, to: number) => events.slice(from, to) },
          [Symbol.dispose]() {},
        }
      },
    },
    llm: {
      listModels: vi.fn(async () => [{ id: target.model }]),
      resolveCallConfig: vi.fn(async () => ({ provider: target.provider, model: target.model })),
    },
    workingDirectory: undefined,
    configEditor: { entries: () => [] },
    settings: undefined,
  }
  const ctx = {
    effect: vi.fn((start: () => () => void) => {
      start()
      return () => {}
    }),
    on: vi.fn(() => () => {}),
    logger: { warn: vi.fn() },
    get: vi.fn((name: keyof typeof services) => services[name]),
  }
  const owner = new HandoffPickerDefault(
    ctx as unknown as Context,
    (provider) => provider.startsWith('acp-'),
    () => false,
  )
  return {
    owner,
    target,
    log,
    state,
    setCalls,
    sourceAgent,
    blankAgent,
    sessions,
    permissionPresets,
    sourceEvents,
    blankEvents,
  }
}

describe('HandoffPickerDefault.selectBlank immediate permission inheritance', () => {
  it('copies the live source permission preset before selecting the model, and the repeat is idempotent', async () => {
    const f = pickerFixture()
    const authorize = vi.fn()
    await f.owner.selectBlank('blank-session', f.target, authorize, 'source-session')
    expect(f.state.get(f.blankAgent.session)).toBe('danger-full-access')
    expect(f.permissionPresets.set).toHaveBeenCalledTimes(1)
    expect(f.permissionPresets.set).toHaveBeenCalledWith(f.blankAgent.session, 'danger-full-access')
    expect(f.blankAgent.model.select).toHaveBeenCalledWith(f.target)
    expect(f.log).toEqual(['permission:blank-session', 'model:blank-session', 'flush:blank-session'])
    expect(authorize).toHaveBeenCalledTimes(1)

    f.log.length = 0
    await f.owner.selectBlank('blank-session', f.target, authorize, 'source-session')
    expect(f.permissionPresets.set).toHaveBeenCalledTimes(1)
    expect(f.log).toEqual(['model:blank-session', 'flush:blank-session'])
    expect(authorize).toHaveBeenCalledTimes(2)
    expect(f.state.get(f.blankAgent.session)).toBe('danger-full-access')
  })

  it('copies the auto preset from the live source before selecting the blank model', async () => {
    const f = pickerFixture({ sourcePreset: 'auto', targetPreset: 'workspace-write' })
    await f.owner.selectBlank('blank-session', f.target, vi.fn(), 'source-session')
    expect(f.state.get(f.blankAgent.session)).toBe('auto')
    expect(f.setCalls).toEqual([[f.blankAgent.session, 'auto']])
    expect(f.log).toEqual(['permission:blank-session', 'model:blank-session', 'flush:blank-session'])
  })

  it('copies custom sandbox/approval events from the live source before selecting the blank model', async () => {
    const f = pickerFixture({
      sourcePreset: 'custom',
      targetPreset: 'custom',
      sourceEvents: [
        { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
        { type: 'approval/policy', data: { policy: 'never' } },
      ],
      targetEvents: [
        { type: 'sandbox/mode', data: { mode: 'workspace-write' } },
        { type: 'approval/policy', data: { policy: 'ask' } },
      ],
    })
    await f.owner.selectBlank('blank-session', f.target, vi.fn(), 'source-session')
    expect(f.permissionPresets.set).not.toHaveBeenCalled()
    expect(f.state.get(f.blankAgent.session)).toBe('custom')
    expect(f.blankAgent.session.append).toHaveBeenNthCalledWith(1, 'sandbox/mode', { mode: 'danger-full-access' })
    expect(f.blankAgent.session.append).toHaveBeenNthCalledWith(2, 'approval/policy', { policy: 'never' })
    expect(f.blankEvents.slice(-2)).toEqual([
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' }, seq: 2 },
      { type: 'approval/policy', data: { policy: 'never' }, seq: 3 },
    ])
    expect(f.log).toEqual([
      'append:blank-session:sandbox/mode',
      'append:blank-session:approval/policy',
      'model:blank-session',
      'flush:blank-session',
    ])
  })

  it.each([undefined, '', 'missing-source'])(
    'treats sourceSessionId=%j as the legacy call and copies nothing',
    async (sourceSessionId) => {
      const f = pickerFixture()
      const authorize = vi.fn()
      await f.owner.selectBlank('blank-session', f.target, authorize, sourceSessionId)
      expect(f.permissionPresets.set).not.toHaveBeenCalled()
      expect(f.state.get(f.blankAgent.session)).toBe('workspace-write')
      expect(f.blankAgent.model.select).toHaveBeenCalledWith(f.target)
      expect(f.log).toEqual(['model:blank-session', 'flush:blank-session'])
      expect(authorize).toHaveBeenCalledTimes(1)
    },
  )
})

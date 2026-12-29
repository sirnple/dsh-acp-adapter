import { describe, expect, it, vi } from 'vitest'
import {
  NATIVE_COMMAND_NAME_PATTERN,
  NativeCommandsBridge,
  RESERVED_NATIVE_COMMAND_NAMES,
} from '../../../src/host/composition/native-commands-bridge.ts'

interface Definition {
  readonly name: string
  readonly description: string
  readonly input?: { readonly hint: string; readonly attachments: true }
  readonly handler: (invocation: {
    readonly agent: { followup(message: unknown): unknown }
    readonly rawInput: string
    readonly attachments: readonly unknown[]
  }) => { readonly kind: 'success' }
}

function makeScope(failing: readonly string[] = []) {
  const pending = new Map<string, Definition>()
  const definitions: Definition[] = []
  const registeredBy: unknown[] = []
  const disposed: string[] = []
  const globalNames = new Set<string>([
    'taken',
    'file',
    'goal',
    'plan',
    'feedback',
    'compact',
    'permission',
    'model',
    'export',
  ])
  let agent!: {
    ctx: { get: ReturnType<typeof vi.fn> }
    followup: ReturnType<typeof vi.fn>
  }
  const commands = {
    register: vi.fn((definition: Definition) => {
      if (failing.includes(definition.name)) throw new Error(`register failed for ${definition.name}`)
      pending.set(definition.name, definition)
      definitions.push(definition)
      registeredBy.push(agent)
      let active = true
      return () => {
        if (!active) return
        active = false
        disposed.push(definition.name)
        if (pending.get(definition.name) === definition) pending.delete(definition.name)
      }
    }),
    find: vi.fn((candidateAgent: unknown, name: string) => {
      const local = pending.get(name)
      if (local !== undefined) return local
      if (globalNames.has(name))
        return { name, layer: globalNames.has('taken') && name === 'taken' ? 'foreign' : 'global' }
      void candidateAgent
      return undefined
    }),
  }
  agent = {
    ctx: {
      get: vi.fn((name: string, strict?: boolean) => (name === 'commands' && strict === false ? commands : undefined)),
    },
    followup: vi.fn(),
  }
  return { agent, commands, pending, definitions, registeredBy, disposed, globalNames }
}

function fixture() {
  const scopes = new Map<string, ReturnType<typeof makeScope>>()
  const logs: string[] = []
  let rootThrows = false
  const hostRoot = {
    get: vi.fn((name: string, strict?: boolean) => {
      if (rootThrows) throw new Error('agents unavailable')
      if (name === 'agents' && strict === false) {
        return { get: (id: string) => scopes.get(id)?.agent }
      }
      return undefined
    }),
  }
  const bridge = new NativeCommandsBridge(hostRoot as never, (message) => logs.push(message))
  return {
    scopes,
    logs,
    hostRoot,
    bridge,
    addScope(id: string, failing: readonly string[] = []) {
      const scope = makeScope(failing)
      scopes.set(id, scope)
      return scope
    },
    setRootThrows(value: boolean) {
      rootThrows = value
    },
  }
}

describe('NativeCommandsBridge constants', () => {
  it('exports the reserved command set and lowercase command name pattern', () => {
    expect([...RESERVED_NATIVE_COMMAND_NAMES].sort()).toEqual([
      'compact',
      'export',
      'feedback',
      'file',
      'goal',
      'model',
      'permission',
      'plan',
    ])
    for (const accepted of ['a', 'review', 'a_b-c9', 'a1'])
      expect(NATIVE_COMMAND_NAME_PATTERN.test(accepted)).toBe(true)
    for (const rejected of ['', 'A', '1abc', '_x', 'a b', 'a/b', 'a.b'])
      expect(NATIVE_COMMAND_NAME_PATTERN.test(rejected)).toBe(false)
  })
})

describe('NativeCommandsBridge.sync filtering, definitions and handler', () => {
  it('filters invalid/reserved/duplicate/conflicting names, trims fields, warns per failed register and registers through agent.ctx commands', () => {
    const f = fixture()
    const scope = f.addScope('session-1', ['explode'])
    const directory = {
      connectionId: 'conn-1',
      commands: [
        { name: '/review', description: '  Review code  ', inputHint: ' <file> ' },
        { name: 'status' },
        { name: 'compact' },
        { name: 'Bad Name' },
        { name: 'review', description: 'duplicate' },
        { name: 'taken' },
        { name: 'explode', description: 'Boom', inputHint: 'x' },
        { name: 'flag', description: 'Flag desc', inputHint: '   ' },
        { name: 'after', description: '   ' },
        { name: '///' },
        { name: '1abc' },
        { name: '_private' },
        { name: 123 },
        null,
        'string-entry',
        { name: '  //a_b-c9  ', inputHint: '' },
        { name: 'file' },
        { name: 'goal' },
        { name: 'plan' },
        { name: 'feedback' },
        { name: 'permission' },
        { name: 'model' },
        { name: 'export' },
      ],
    }
    f.bridge.sync('session-1', 'profile-1', directory as never)
    expect(scope.definitions.map((definition) => definition.name)).toEqual([
      'review',
      'status',
      'flag',
      'after',
      'a_b-c9',
    ])
    expect(scope.commands.register).toHaveBeenCalledTimes(6)
    expect(scope.registeredBy).toEqual(Array(5).fill(scope.agent))
    expect(scope.commands.find.mock.calls.map(([, name]) => name)).toEqual([
      'review',
      'status',
      'taken',
      'explode',
      'flag',
      'after',
      'a_b-c9',
    ])
    expect(f.hostRoot.get).toHaveBeenCalledWith('agents', false)
    expect(scope.agent.ctx.get).toHaveBeenCalledWith('commands', false)
    expect(f.logs).toHaveLength(1)
    expect(f.logs[0]).toContain('explode')
    expect(f.logs[0]).toContain('profile-1')
    expect(f.logs[0]).toContain('register failed for explode')

    const byName = new Map(scope.definitions.map((definition) => [definition.name, definition]))
    const review = byName.get('review')!
    expect(review).toMatchObject({
      name: 'review',
      description: 'Review code',
      input: { hint: '<file>', attachments: true },
    })
    expect(Object.keys(review).sort()).toEqual(['description', 'handler', 'input', 'name'])
    const status = byName.get('status')!
    expect(status.description).toBe('/status')
    expect(Object.hasOwn(status, 'input')).toBe(false)
    const flag = byName.get('flag')!
    expect(flag.description).toBe('Flag desc')
    expect(Object.hasOwn(flag, 'input')).toBe(false)
    const after = byName.get('after')!
    expect(after.description).toBe('/after')
    expect(Object.hasOwn(after, 'input')).toBe(false)
    const underscored = byName.get('a_b-c9')!
    expect(underscored.description).toBe('/a_b-c9')
    expect(Object.hasOwn(underscored, 'input')).toBe(false)

    const attachments = [{ type: 'text', text: 'ATT' }]
    const result = review.handler({ agent: scope.agent as never, rawInput: ' src/app.ts', attachments })
    expect(result).toEqual({ kind: 'success' })
    expect(scope.agent.followup).toHaveBeenCalledTimes(1)
    const message = scope.agent.followup.mock.calls[0]![0] as {
      role: string
      content: unknown[]
      source: unknown
    }
    expect(message.role).toBe('user')
    expect(message.content).toEqual([
      { type: 'text', text: 'ATT' },
      { type: 'text', text: '/review src/app.ts' },
    ])
    expect(message.source).toEqual({ kind: 'user' })

    expect(status.handler({ agent: scope.agent as never, rawInput: '', attachments: [] })).toEqual({ kind: 'success' })
    expect(scope.agent.followup).toHaveBeenCalledTimes(2)
    const statusMessage = scope.agent.followup.mock.calls[1]![0] as { content: unknown[] }
    expect(statusMessage.content).toEqual([{ type: 'text', text: '/status' }])
  })
})

describe('NativeCommandsBridge lifecycle and isolation', () => {
  it('is idempotent for an identical signature/agent/service and rebuilds after dispose-old on changes', () => {
    const f = fixture()
    const scope = f.addScope('session-1')
    const firstDirectory = {
      connectionId: 'c1',
      commands: [{ name: 'review', inputHint: '<file>' }, { name: 'status' }],
    }
    f.bridge.sync('session-1', 'profile-1', firstDirectory as never)
    expect(scope.definitions.map((definition) => definition.name)).toEqual(['review', 'status'])
    const firstDefinitions = [...scope.definitions]
    f.bridge.sync('session-1', 'profile-2', {
      connectionId: 'c1',
      commands: [{ name: 'review', inputHint: '<file>' }, { name: 'status' }],
    } as never)
    expect(scope.commands.register).toHaveBeenCalledTimes(2)
    expect(scope.disposed).toEqual([])
    expect(scope.commands.find).toHaveBeenCalledTimes(2)
    expect(f.logs).toEqual([])

    // A new connection id changes the signature: old batch is disposed before conflict checks.
    f.bridge.sync('session-1', 'profile-1', {
      connectionId: 'c2',
      commands: [{ name: 'review', inputHint: '<file>' }, { name: 'status' }],
    } as never)
    expect(scope.disposed).toEqual(['status', 'review'])
    expect(scope.commands.register).toHaveBeenCalledTimes(4)
    expect(scope.definitions.slice(2).map((definition) => definition.name)).toEqual(['review', 'status'])
    expect([...scope.pending.keys()].sort()).toEqual(['review', 'status'])
    expect(f.logs).toEqual([])
    expect(scope.definitions[0]).not.toBe(scope.definitions[2])

    // Commands list content changes with the same connection id: rebuild with the new descriptions/hints.
    f.bridge.sync('session-1', 'profile-1', {
      connectionId: 'c2',
      commands: [
        { name: 'review', description: 'New review', inputHint: '<dir>' },
        { name: 'status' },
        { name: 'extra' },
      ],
    } as never)
    expect(scope.disposed).toEqual(['status', 'review', 'status', 'review'])
    expect(scope.definitions.slice(-3).map((definition) => definition.name)).toEqual(['review', 'status', 'extra'])
    expect(scope.definitions.at(-3)).toMatchObject({
      description: 'New review',
      input: { hint: '<dir>', attachments: true },
    })
    expect(scope.definitions[0]!.description).toBe('/review')
    expect(firstDefinitions).toHaveLength(2)
  })

  it('keeps sessions isolated, clears only the selected session and tolerates missing agents/empty directories', () => {
    const f = fixture()
    const first = f.addScope('session-a')
    const second = f.addScope('session-b')
    const directory = (name: string) => ({
      connectionId: `conn-${name}`,
      commands: [{ name }, { name: `${name}-two` }],
    })
    f.bridge.sync('session-a', 'profile', directory('alpha') as never)
    f.bridge.sync('session-b', 'profile', directory('beta') as never)
    expect(first.definitions.map((definition) => definition.name)).toEqual(['alpha', 'alpha-two'])
    expect(second.definitions.map((definition) => definition.name)).toEqual(['beta', 'beta-two'])

    f.bridge.clear('session-a')
    expect(first.disposed).toEqual(['alpha-two', 'alpha'])
    expect(first.pending.size).toBe(0)
    expect(second.disposed).toEqual([])
    expect(second.pending.size).toBe(2)
    f.bridge.clear('unknown-session')
    f.bridge.clear('session-a')
    expect(first.disposed).toEqual(['alpha-two', 'alpha'])

    f.bridge.sync('session-b', 'profile', undefined as never)
    expect(second.disposed).toEqual(['beta-two', 'beta'])
    expect(second.pending.size).toBe(0)
    f.bridge.sync('session-b', 'profile', { connectionId: 'empty', commands: [] } as never)
    expect(second.commands.register).toHaveBeenCalledTimes(2)
    f.bridge.sync('missing', 'profile', directory('missing') as never)
    f.bridge.sync('session-b', 'profile', { commands: [{ name: 'Bad Name' }, { name: 'compact' }] } as never)

    const third = f.addScope('session-c')
    expect(() => f.bridge.sync('session-c', 'profile', directory('gamma') as never)).not.toThrow()
    expect(third.definitions).toHaveLength(2)
    // Missing commands service / agent with no followup clears the existing batch without throwing.
    third.agent.ctx.get.mockReturnValue(undefined)
    f.bridge.sync('session-c', 'profile', directory('gamma') as never)
    expect(third.disposed).toEqual(['gamma-two', 'gamma'])
    third.agent.ctx.get.mockImplementation(() => {
      throw new Error('ctx.get unavailable')
    })
    expect(() => f.bridge.sync('session-c', 'profile', directory('gamma') as never)).not.toThrow()
    expect(third.disposed).toEqual(['gamma-two', 'gamma'])
  })

  it('dispose releases every session, rejects further sync/register and is idempotent', () => {
    const f = fixture()
    const first = f.addScope('session-a')
    const second = f.addScope('session-b')
    const directory = (name: string) => ({ connectionId: `c-${name}`, commands: [{ name }, { name: `${name}-two` }] })
    f.bridge.sync('session-a', 'profile', directory('a') as never)
    f.bridge.sync('session-b', 'profile', directory('b') as never)
    f.bridge.dispose()
    expect(first.disposed).toEqual(['a-two', 'a'])
    expect(second.disposed).toEqual(['b-two', 'b'])
    expect(first.pending.size).toBe(0)
    expect(second.pending.size).toBe(0)
    const registerCalls = first.commands.register.mock.calls.length + second.commands.register.mock.calls.length
    f.bridge.sync('session-a', 'profile', directory('after') as never)
    expect(first.commands.register.mock.calls.length + second.commands.register.mock.calls.length).toBe(registerCalls)
    expect(first.pending.size).toBe(0)
    expect(() => f.bridge.dispose()).not.toThrow()
    expect(() => f.bridge.clear('session-a')).not.toThrow()
  })

  it('contains host lookup failures, command registration failures and throwing log sinks', () => {
    const f = fixture()
    const scope = f.addScope('session-1', ['explode'])
    f.setRootThrows(true)
    expect(() =>
      f.bridge.sync('session-1', 'profile', { connectionId: 'c', commands: [{ name: 'ok' }] } as never),
    ).not.toThrow()
    expect(scope.commands.register).not.toHaveBeenCalled()
    f.setRootThrows(false)
    const throwingLog = vi.fn(() => {
      throw new Error('log sink failed')
    })
    const bridge = new NativeCommandsBridge(f.hostRoot as never, throwingLog)
    expect(() =>
      bridge.sync('session-1', 'profile', {
        connectionId: 'c',
        commands: [{ name: 'explode' }, { name: 'ok' }],
      } as never),
    ).not.toThrow()
    expect(throwingLog).toHaveBeenCalledTimes(1)
    expect(scope.definitions.map((definition) => definition.name)).toEqual(['ok'])
    expect(scope.commands.find).toHaveBeenCalledTimes(2)
  })
})

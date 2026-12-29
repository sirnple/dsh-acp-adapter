import { describe, expect, it, vi } from 'vitest'
import {
  copySessionPermissionMode,
  readSessionPermissionIntent,
  resolveAcpEquivalentMode,
  type AcpModeChoiceLike,
} from '../../../src/host/composition/permission-inheritance.ts'

type Event = { type: string; data?: unknown }

function liveSession(initial: readonly Event[] = []) {
  const events: Event[] = initial.map((event) => ({ ...event }))
  const append = vi.fn((type: string, data: unknown) => {
    events.push({ type, data })
    return [events.at(-1)]
  })
  return {
    events,
    append,
    snapshotEvents: vi.fn(() => events),
    readEvents: vi.fn(async () => events),
  }
}

function presetService(initial: ReadonlyMap<unknown, string> = new Map()) {
  const state = new Map(initial)
  const calls: Array<[unknown, string]> = []
  const presets = {
    names: ['workspace-write', 'danger-full-access', 'auto', 'read-only'],
    current: vi.fn((session: unknown) => state.get(session) ?? 'custom'),
    set: vi.fn((session: unknown, name: string) => {
      calls.push([session, name])
      state.set(session, name)
    }),
  }
  const ctx = {
    get: vi.fn((name: string) => (name === 'permissionPresets' ? presets : undefined)),
  }
  return { state, calls, presets, ctx }
}

describe('resolveAcpEquivalentMode', () => {
  const choice = (id: string, current = false): AcpModeChoiceLike & { label: string } => ({
    id,
    label: id,
    current,
    write: { kind: 'config', id: 'mode', value: id },
  })
  const choices = (...ids: string[]) => ids.map((id) => choice(id))

  it.each([
    'bypassPermissions',
    'bypass-permissions',
    'bypass_permissions',
    'bypass',
    'yolo',
    'dontAsk',
    'full-access',
    'unrestricted',
  ])('maps danger-full-access to the equivalent %s alias', (alias) => {
    const target = choice(alias)
    expect(resolveAcpEquivalentMode('danger-full-access', [target])).toBe(target)
  })

  it('prefers the full-access priority order and falls back to default/standard for Antigravity-like choices', () => {
    const ordered = choices('default', 'bypass', 'bypassPermissions', 'yolo')
    expect(resolveAcpEquivalentMode('danger-full-access', ordered)?.id).toBe('bypassPermissions')
    const antigravity = choices('default', 'acceptEdits', 'auto', 'plan')
    expect(resolveAcpEquivalentMode('danger-full-access', antigravity)?.id).toBe('default')
    expect(resolveAcpEquivalentMode('danger-full-access', choices('standard'))?.id).toBe('standard')
    expect(resolveAcpEquivalentMode('danger-full-access', choices('default'))?.id).toBe('default')
    expect(resolveAcpEquivalentMode('danger-full-access', choices('acceptEdits', 'auto', 'plan'))).toBeUndefined()
  })

  it.each([['auto'], ['autoApprove'], ['auto_approve'], ['auto-approve']])(
    'maps auto preset to the equivalent %s alias',
    (alias) => {
      const target = choice(alias)
      expect(resolveAcpEquivalentMode('auto', [target])).toBe(target)
    },
  )

  it('prefers auto over event pairs, supports structured auto intent and falls back to default/standard', () => {
    const both = choices('bypassPermissions', 'auto', 'default')
    expect(
      resolveAcpEquivalentMode({ preset: 'auto', sandbox: 'danger-full-access', approval: 'never' }, both)?.id,
    ).toBe('auto')
    expect(resolveAcpEquivalentMode({ sandbox: 'danger-full-access', approval: 'ask' }, both)?.id).toBe('auto')
    expect(resolveAcpEquivalentMode({ preset: 'auto' }, choices('default', 'standard'))?.id).toBe('default')
    expect(resolveAcpEquivalentMode('auto', choices('acceptEdits', 'plan'))).toBeUndefined()
  })

  it.each([['read-only'], ['readonly'], ['Read_Only']])(
    'maps read-only variants to plan/readonly/equivalent fallback for %s',
    (intent) => {
      expect(resolveAcpEquivalentMode(intent, choices('plan', 'readonly', 'default'))?.id).toBe('plan')
      expect(resolveAcpEquivalentMode(intent, choices('readOnly', 'default'))?.id).toBe('readOnly')
      expect(resolveAcpEquivalentMode(intent, choices('acceptEdits', 'default'))?.id).toBe('default')
      expect(resolveAcpEquivalentMode(intent, choices('standard'))?.id).toBe('standard')
      expect(resolveAcpEquivalentMode(intent, choices('acceptEdits'))).toBeUndefined()
      expect(resolveAcpEquivalentMode({ sandbox: 'read-only' }, choices('readonly', 'default'))?.id).toBe('readonly')
    },
  )

  it.each(['workspace-write', 'Workspace_Write', 'custom', 'anything-else'])(
    'maps %s and other non-empty intents to default/standard',
    (intent) => {
      expect(resolveAcpEquivalentMode(intent, choices('default', 'standard'))?.id).toBe('default')
      expect(resolveAcpEquivalentMode(intent, choices('standard'))?.id).toBe('standard')
      expect(resolveAcpEquivalentMode(intent, choices('auto', 'plan'))).toBeUndefined()
    },
  )

  it('maps structured custom/default intents by sandbox/approval pair and ignores unrecognised pair values', () => {
    const full = choices('bypassPermissions', 'default', 'auto')
    expect(
      resolveAcpEquivalentMode({ preset: 'custom', sandbox: 'danger-full-access', approval: 'never' }, full)?.id,
    ).toBe('bypassPermissions')
    expect(resolveAcpEquivalentMode({ sandbox: 'danger-full-access', approval: 'never' }, choices('default'))?.id).toBe(
      'default',
    )
    expect(resolveAcpEquivalentMode({ sandbox: 'workspace-write', approval: 'ask' }, full)?.id).toBe('default')
    expect(resolveAcpEquivalentMode({ approval: 'ask' }, choices('default', 'standard'))?.id).toBe('default')
    expect(resolveAcpEquivalentMode({ sandbox: 'invalid', approval: 'invalid' }, choices('default'))?.id).toBe(
      'default',
    )
  })

  it.each([
    '',
    '   ',
    null,
    undefined,
    {},
    { preset: null, sandbox: null, approval: null },
    { preset: '   ', sandbox: '', approval: '' },
  ])('returns undefined for an empty intent %j', (intent) => {
    expect(resolveAcpEquivalentMode(intent, choices('default', 'standard'))).toBeUndefined()
  })

  it('returns undefined when choices are missing/empty, no option matches, or the primary match is already current', () => {
    expect(resolveAcpEquivalentMode('danger-full-access', null)).toBeUndefined()
    expect(resolveAcpEquivalentMode('danger-full-access', undefined)).toBeUndefined()
    expect(resolveAcpEquivalentMode('danger-full-access', [])).toBeUndefined()
    expect(resolveAcpEquivalentMode('danger-full-access', [choice('')])).toBeUndefined()
    expect(resolveAcpEquivalentMode('auto', choices('default', 'standard'))).toBeDefined()
    expect(resolveAcpEquivalentMode('auto', [choice('default', true), choice('standard')])).toBeUndefined()
    expect(
      resolveAcpEquivalentMode('danger-full-access', [choice('default', true), choice('standard')]),
    ).toBeUndefined()
    expect(resolveAcpEquivalentMode('read-only', [choice('plan', true), choice('readonly')])).toBeUndefined()
  })

  it('trims and normalizes whitespace/case/underscore/hyphen in option ids and returns the original choice including write', () => {
    const target = {
      id: '  BYPASS-Permissions  ',
      current: false,
      write: { kind: 'mode' as const, id: 'bypassPermissions' },
    }
    expect(resolveAcpEquivalentMode('danger-full-access', [target])).toBe(target)
    const modeTarget = { id: 'default', current: false, write: { kind: 'mode' as const, id: 'default' } }
    expect(resolveAcpEquivalentMode('workspace-write', [modeTarget])).toBe(modeTarget)
    expect(resolveAcpEquivalentMode('workspace-write', [modeTarget])?.write).toEqual({ kind: 'mode', id: 'default' })
    const mixed = [choice(''), choice('Default')]
    expect(resolveAcpEquivalentMode('workspace-write', mixed)?.id).toBe('Default')
  })
})

describe('readSessionPermissionIntent', () => {
  it('returns synchronously for snapshotEvents and prefers permissionPresets.current including custom', () => {
    const session = liveSession([
      { type: 'permission/preset', data: { preset: 'workspace-write' } },
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
      { type: 'approval/policy', data: { policy: 'never' } },
      { type: 'sandbox/mode', data: { mode: 'invalid-mode' } },
      { type: 'approval/policy', data: { policy: 'maybe' } },
    ])
    const { ctx, presets } = presetService()
    presets.current.mockReturnValue('custom')
    const result = readSessionPermissionIntent(ctx, session)
    expect(result).not.toBeInstanceOf(Promise)
    expect(result).toEqual({ preset: 'custom', sandbox: 'danger-full-access', approval: 'never' })
    expect(presets.current).toHaveBeenCalledWith(session)
  })

  it('falls back to the event preset when permissionPresets.current throws or is absent', () => {
    const events = [
      { type: 'permission/preset', data: { preset: 'auto' } },
      { type: 'sandbox/mode', data: { mode: 'workspace-write' } },
      { type: 'approval/policy', data: { policy: 'ask' } },
    ]
    const { ctx, presets } = presetService()
    presets.current.mockImplementation(() => {
      throw new Error('service unavailable')
    })
    expect(readSessionPermissionIntent(ctx, liveSession(events))).toEqual({
      preset: 'auto',
      sandbox: 'workspace-write',
      approval: 'ask',
    })
    expect(readSessionPermissionIntent(undefined, liveSession(events))).toEqual({
      preset: 'auto',
      sandbox: 'workspace-write',
      approval: 'ask',
    })
  })

  it('reads synchronous ownEvents() and .events arrays', () => {
    const events = [
      { type: 'permission/preset', data: { preset: 'workspace-write' } },
      { type: 'sandbox/mode', data: { mode: 'read-only' } },
      { type: 'approval/policy', data: { policy: 'never' } },
    ]
    for (const session of [{ ownEvents: () => events }, { events }]) {
      const result = readSessionPermissionIntent(undefined, session)
      expect(result).not.toBeInstanceOf(Promise)
      expect(result).toEqual({ preset: 'workspace-write', sandbox: 'read-only', approval: 'never' })
    }
  })

  it('awaits readEvents() when no synchronous event source exists', async () => {
    const session = {
      readEvents: vi.fn(async () => [
        { type: 'permission/preset', data: { preset: 'danger-full-access' } },
        { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
        { type: 'approval/policy', data: { policy: 'never' } },
      ]),
    }
    const result = readSessionPermissionIntent(undefined, session)
    expect(result).toBeInstanceOf(Promise)
    await expect(result).resolves.toEqual({
      preset: 'danger-full-access',
      sandbox: 'danger-full-access',
      approval: 'never',
    })
    expect(session.readEvents).toHaveBeenCalledTimes(1)
  })

  it('returns null fields for missing sessions, invalid/empty events, throwing readers and invalid ctx.get', async () => {
    const empty = { preset: null, sandbox: null, approval: null }
    expect(readSessionPermissionIntent(undefined, null)).toEqual(empty)
    expect(readSessionPermissionIntent(undefined, undefined)).toEqual(empty)
    expect(readSessionPermissionIntent(undefined, 'bad')).toEqual(empty)
    await expect(readSessionPermissionIntent(undefined, {})).resolves.toEqual(empty)
    const invalidEvents = [
      { type: 'permission/preset', data: { preset: '' } },
      { type: 'permission/preset', data: { preset: 42 } },
      { type: 'sandbox/mode', data: { mode: 'invalid' } },
      { type: 'approval/policy', data: { policy: 'maybe' } },
      null,
    ]
    expect(await readSessionPermissionIntent(undefined, { readEvents: async () => invalidEvents })).toEqual(empty)
    expect(
      await readSessionPermissionIntent(undefined, {
        snapshotEvents: () => {
          throw new Error('broken snapshot')
        },
        readEvents: async () => {
          throw new Error('broken reader')
        },
      }),
    ).toEqual(empty)
    expect(
      await readSessionPermissionIntent(
        {
          get: () => {
            throw new Error('ctx unavailable')
          },
        },
        liveSession([{ type: 'sandbox/mode', data: { mode: 'workspace-write' } }]),
      ),
    ).toEqual({ preset: null, sandbox: 'workspace-write', approval: null })
  })
})

describe('copySessionPermissionMode', () => {
  it('copies a named preset via set, then skips set on the idempotent repeat', async () => {
    const { state, calls, presets, ctx } = presetService()
    const source = { id: 'source' }
    const target = { id: 'target' }
    state.set(source, 'danger-full-access')
    state.set(target, 'workspace-write')
    await expect(copySessionPermissionMode(ctx, source, target)).resolves.toEqual({ changed: true, full: true })
    expect(calls).toEqual([[target, 'danger-full-access']])
    expect(state.get(target)).toBe('danger-full-access')
    await expect(copySessionPermissionMode(ctx, source, target)).resolves.toEqual({ changed: false, full: true })
    expect(presets.set).toHaveBeenCalledTimes(1)
    expect(presets.set).toHaveBeenCalledWith(target, 'danger-full-access')
  })

  it.each([
    ['auto', 'auto', { changed: false, full: false }, 0],
    ['auto', 'workspace-write', { changed: true, full: false }, 1],
    ['workspace-write', 'workspace-write', { changed: false, full: false }, 0],
    ['workspace-write', 'auto', { changed: true, full: false }, 1],
    ['danger-full-access', 'danger-full-access', { changed: false, full: true }, 0],
  ] as const)(
    'named preset %s over target %s returns %j with %i set call(s)',
    async (sourcePreset, targetPreset, expected, setCalls) => {
      const { state, presets, ctx } = presetService()
      const source = { id: 'source' }
      const target = { id: 'target' }
      state.set(source, sourcePreset)
      state.set(target, targetPreset)
      await expect(copySessionPermissionMode(ctx, source, target)).resolves.toEqual(expected)
      expect(presets.set).toHaveBeenCalledTimes(setCalls)
    },
  )

  it('treats custom or non-listed preset as knob copy and avoids writes when values already match', async () => {
    const { state, presets, ctx } = presetService()
    const source = liveSession([
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
      { type: 'approval/policy', data: { policy: 'never' } },
    ])
    const target = liveSession([
      { type: 'sandbox/mode', data: { mode: 'workspace-write' } },
      { type: 'approval/policy', data: { policy: 'ask' } },
    ])
    state.set(source, 'custom')
    state.set(target, 'custom')
    await expect(copySessionPermissionMode(ctx, source, target)).resolves.toEqual({ changed: true, full: true })
    expect(presets.set).not.toHaveBeenCalled()
    expect(target.append).toHaveBeenCalledTimes(2)
    expect(target.append).toHaveBeenNthCalledWith(1, 'sandbox/mode', { mode: 'danger-full-access' })
    expect(target.append).toHaveBeenNthCalledWith(2, 'approval/policy', { policy: 'never' })
    await expect(copySessionPermissionMode(ctx, source, target)).resolves.toEqual({ changed: false, full: true })
    expect(target.append).toHaveBeenCalledTimes(2)
    expect(presets.set).not.toHaveBeenCalled()

    // Source preset is a known name but the service does not list it -> custom knob path.
    presets.names = ['auto']
    state.set(source, 'danger-full-access')
    const target2 = liveSession([{ type: 'sandbox/mode', data: { mode: 'workspace-write' } }])
    await expect(copySessionPermissionMode(ctx, source, target2)).resolves.toEqual({ changed: true, full: true })
    expect(target2.append).toHaveBeenCalledTimes(2)
    expect(target2.append).toHaveBeenNthCalledWith(1, 'sandbox/mode', { mode: 'danger-full-access' })
    expect(target2.append).toHaveBeenNthCalledWith(2, 'approval/policy', { policy: 'never' })
    expect(presets.set).not.toHaveBeenCalled()
  })

  it('uses async readEvents() for knob copy, appends only differences and computes full via source ?? target', async () => {
    const sourceEvents = [
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
      { type: 'approval/policy', data: { policy: 'ask' } },
    ]
    const targetEvents: Event[] = [
      { type: 'sandbox/mode', data: { mode: 'workspace-write' } },
      { type: 'approval/policy', data: { policy: 'never' } },
    ]
    const append = vi.fn((type: string, data: unknown) => {
      targetEvents.push({ type, data })
    })
    const source = { readEvents: vi.fn(async () => sourceEvents) }
    const target = { readEvents: vi.fn(async () => targetEvents), append }
    await expect(copySessionPermissionMode(undefined, source, target)).resolves.toEqual({ changed: true, full: false })
    expect(append).toHaveBeenCalledTimes(2)
    expect(append).toHaveBeenNthCalledWith(1, 'sandbox/mode', { mode: 'danger-full-access' })
    expect(append).toHaveBeenNthCalledWith(2, 'approval/policy', { policy: 'ask' })

    const sourcePartial = liveSession([{ type: 'sandbox/mode', data: { mode: 'danger-full-access' } }])
    const targetPartial = liveSession([
      { type: 'sandbox/mode', data: { mode: 'workspace-write' } },
      { type: 'approval/policy', data: { policy: 'never' } },
    ])
    await expect(copySessionPermissionMode(undefined, sourcePartial, targetPartial)).resolves.toEqual({
      changed: true,
      full: true,
    })
    expect(targetPartial.append).toHaveBeenCalledTimes(1)
    expect(targetPartial.append).toHaveBeenCalledWith('sandbox/mode', { mode: 'danger-full-access' })
  })

  it('returns false without appends for empty/invalid source knobs, missing target append or throwing append', async () => {
    const emptySource = liveSession([{ type: 'sandbox/mode', data: { mode: 'not-a-mode' } }])
    const target = liveSession([{ type: 'sandbox/mode', data: { mode: 'workspace-write' } }])
    await expect(copySessionPermissionMode(undefined, emptySource, target)).resolves.toEqual({
      changed: false,
      full: false,
    })
    expect(target.append).not.toHaveBeenCalled()

    const source = liveSession([
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
      { type: 'approval/policy', data: { policy: 'never' } },
    ])
    const readOnlyTarget = { readEvents: async () => [{ type: 'sandbox/mode', data: { mode: 'workspace-write' } }] }
    await expect(copySessionPermissionMode(undefined, source, readOnlyTarget)).resolves.toEqual({
      changed: false,
      full: false,
    })
    const throwingTarget = liveSession([{ type: 'sandbox/mode', data: { mode: 'workspace-write' } }])
    throwingTarget.append.mockImplementation(() => {
      throw new Error('append failed')
    })
    await expect(copySessionPermissionMode(undefined, source, throwingTarget)).resolves.toEqual({
      changed: false,
      full: false,
    })
  })

  it('falls back to knob copy when presets.set throws and events are readable', async () => {
    const { state, presets, ctx } = presetService()
    const source = liveSession([
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
      { type: 'approval/policy', data: { policy: 'never' } },
    ])
    const target = liveSession([
      { type: 'sandbox/mode', data: { mode: 'workspace-write' } },
      { type: 'approval/policy', data: { policy: 'ask' } },
    ])
    state.set(source, 'auto')
    state.set(target, 'workspace-write')
    presets.set.mockImplementation(() => {
      throw new Error('set rejected')
    })
    await expect(copySessionPermissionMode(ctx, source, target)).resolves.toEqual({ changed: true, full: true })
    expect(presets.set).toHaveBeenCalledTimes(1)
    expect(target.append).toHaveBeenCalledTimes(2)

    const noEventsSource = liveSession()
    const noEventsTarget = liveSession()
    await expect(copySessionPermissionMode(ctx, noEventsSource, noEventsTarget)).resolves.toEqual({
      changed: false,
      full: false,
    })
  })

  it('contains missing ctx, throwing ctx.get/current/readEvents and null arguments without rejecting', async () => {
    const target = liveSession()
    await expect(copySessionPermissionMode(undefined, null, target)).resolves.toEqual({ changed: false, full: false })
    await expect(copySessionPermissionMode(undefined, {}, null)).resolves.toEqual({ changed: false, full: false })
    const throwingCtx = {
      get: () => {
        throw new Error('ctx.get failed')
      },
    }
    await expect(copySessionPermissionMode(throwingCtx, liveSession(), liveSession())).resolves.toEqual({
      changed: false,
      full: false,
    })
    const throwingCurrent = presetService()
    throwingCurrent.presets.current.mockImplementation(() => {
      throw new Error('current failed')
    })
    const noEvents = liveSession([{ type: 'turn/start', data: {} }])
    await expect(
      copySessionPermissionMode(throwingCurrent.ctx, noEvents, liveSession([{ type: 'turn/start', data: {} }])),
    ).resolves.toEqual({
      changed: false,
      full: false,
    })
    expect(throwingCurrent.presets.set).not.toHaveBeenCalled()
    const source = { readEvents: async () => Promise.reject(new Error('source log failed')) }
    const target2 = { readEvents: async () => Promise.reject(new Error('target log failed')) }
    await expect(copySessionPermissionMode(undefined, source, target2)).resolves.toEqual({
      changed: false,
      full: false,
    })
    const sourceThrows = presetService()
    const eventsSource = liveSession([
      { type: 'sandbox/mode', data: { mode: 'danger-full-access' } },
      { type: 'approval/policy', data: { policy: 'never' } },
    ])
    const eventsTarget = liveSession([{ type: 'sandbox/mode', data: { mode: 'workspace-write' } }])
    sourceThrows.presets.current.mockImplementation(() => {
      throw new Error('current failed')
    })
    await expect(copySessionPermissionMode(sourceThrows.ctx, eventsSource, eventsTarget)).resolves.toEqual({
      changed: true,
      full: true,
    })
    expect(eventsTarget.append).toHaveBeenCalledTimes(2)
    expect(sourceThrows.presets.set).not.toHaveBeenCalled()
  })
})

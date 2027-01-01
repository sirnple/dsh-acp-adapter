import type { AcpOwnedRoutesView } from '../../../src/contract/remote.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AcpAgentSessionSnapshotView } from '../../../src/contract/remote.ts'
import type { AgentControlChoice } from '../../../src/client/ui/agent-session-controls.ts'
import {
  IconChevronDownOutlineRegular,
  PermissionIconReadOnlyMedium,
} from '@deepseek-ai/dsh-client-ui-primitives/client'

const runtime = vi.hoisted(() => ({
  cursor: 0,
  cells: [] as unknown[],
  effects: [] as (() => void)[],
  cleanups: new Map<number, () => void>(),
  streamEvents: [] as string[],
  agentReadFailed: undefined as (() => void) | undefined,
  managed: false,
  withdrawn: false,
  initialReadFails: false,
  initialReadEmpty: false,
  beforeFirstTurn: false,
  cold: false,
  withNativeCommands: false,
  contextUsage: null as {
    used: number
    size: number
    percent: number
    cost: { amount: number; currency: string } | null
  } | null,
}))
const nativeIcons = vi.hoisted(() => ({
  readOnly: () => null,
  chevron: () => null,
}))

vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  IconCheckOutlineMedium: () => null,
  IconCodeOutlineMedium: () => null,
  IconEnhanceOutlineMedium: () => null,
  IconGaugeOutlineMedium: () => null,
  IconPlanOutlineMedium: () => null,
  IconQuestionOutlineMedium: () => null,
  IconRefreshOutlineMedium: () => null,
  IconSlidersTwoOutlineMedium: () => null,
  IconTerminalOutlineMedium: () => null,
  IconWarningTriangleOutlineMedium: () => null,
  IconWarningOutlineRegular: () => null,
  PermissionIconAutoReviewMedium: () => null,
  PermissionIconAutoReviewRegular: () => null,
  PermissionIconFullAccessMedium: () => null,
  PermissionIconFullAccessRegular: () => null,
  PermissionIconReadOnlyMedium: nativeIcons.readOnly,
  PermissionIconReadOnlyRegular: () => null,
  PermissionIconWorkspaceWriteMedium: () => null,
  PermissionIconWorkspaceWriteRegular: () => null,
  IconShieldOutlineMedium: () => null,
  IconShieldOutlineRegular: () => null,
  IconChevronDownOutlineRegular: nativeIcons.chevron,
  Toast: () => null,
}))

// Run the component's actual handlers and effect cleanup around a held RPC.
// The browser scenario owns native React rendering and navigation geometry.
vi.mock('react', () => ({
  Fragment: Symbol.for('react.fragment'),
  createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
    type,
    props: { ...props, ...(children.length === 0 ? {} : { children }) },
  }),
  useLayoutEffect: () => {},
  useState: (initial: unknown) => {
    const index = runtime.cursor++
    if (!(index in runtime.cells)) runtime.cells[index] = typeof initial === 'function' ? initial() : initial
    return [
      runtime.cells[index],
      (value: unknown) => {
        runtime.cells[index] = typeof value === 'function' ? value(runtime.cells[index]) : value
      },
    ]
  },
  useRef: (initial: unknown) => {
    const index = runtime.cursor++
    if (!(index in runtime.cells)) runtime.cells[index] = { current: initial }
    return runtime.cells[index]
  },
  useEffect: (effect: () => (() => void) | undefined, dependencies: readonly unknown[]) => {
    const index = runtime.cursor++
    const previous = runtime.cells[index] as readonly unknown[] | undefined
    if (previous !== undefined && dependencies.every((value, position) => Object.is(value, previous[position]))) return
    runtime.cells[index] = dependencies
    runtime.effects.push(() => {
      runtime.cleanups.get(index)?.()
      const cleanup = effect()
      if (cleanup === undefined) runtime.cleanups.delete(index)
      else runtime.cleanups.set(index, cleanup)
    })
  },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}))

const agentSnapshot = (sessionId: string): AcpAgentSessionSnapshotView => ({
  sessionId,
  profileId: 'codex',
  freshness: runtime.cold ? 'stale' : 'live',
  editable: !runtime.cold,
  modeWritable: runtime.cold,
  modes: [
    { id: 'code', name: 'Code' },
    { id: 'plan', name: 'Plan' },
  ],
  currentModeId: 'code',
  configOptions: runtime.managed
    ? [
        {
          type: 'select',
          category: 'model',
          id: 'engine',
          name: 'Engine',
          currentValue: 'a',
          options: [
            { value: 'a', name: 'Large' },
            { value: 'b', name: 'Small' },
          ],
        },
      ]
    : null,
  ...(runtime.managed
    ? {
        managedModel: {
          optionId: 'engine',
          confirmed: 'a',
          capacityRisks: [{ model: 'b', lastUsed: 16280, targetSize: 12288 }],
        },
      }
    : {}),
  contextUsage: runtime.contextUsage,
  ...(runtime.withNativeCommands
    ? {
        nativeCommands: {
          connectionId: 'conn-1',
          commands: [{ name: 'review', description: 'Review code', inputHint: '<file>' }],
        },
      }
    : {}),
  note: null,
})

vi.mock('../../../src/client/data/agent-session-stream.ts', () => ({
  agentSessionStream: (
    _remote: unknown,
    _factory: unknown,
    target: string | { sessionId: string; provider: string },
    changed: (value: unknown) => void,
    failed: () => void,
  ) => ({
    start: () => {
      const sessionId = typeof target === 'string' ? target : target.sessionId
      runtime.streamEvents.push(`agent:start:${sessionId}`)
      runtime.agentReadFailed = failed
      if (runtime.initialReadFails) return failed()
      if (runtime.initialReadEmpty) return changed(null)
      const snapshot = agentSnapshot(sessionId)
      changed(
        !runtime.beforeFirstTurn
          ? snapshot
          : {
              ...snapshot,
              freshness: 'stale',
              preselection: true,
              preselectionRevision: 1,
              preselected: [{ kind: 'mode', id: 'plan' }],
              modes: runtime.withdrawn ? [] : snapshot.modes,
            },
      )
    },
    dispose: async () => {
      runtime.streamEvents.push(`agent:dispose:${typeof target === 'string' ? target : target.sessionId}`)
    },
  }),
}))
import { AcpAgentControl } from '../../../src/client/ui/AcpAgentControl.ts'
import { AgentSessionMenu } from '../../../src/client/ui/AgentSessionMenu.ts'
import { AcpOutcomeToast } from '../../../src/client/ui/AcpOutcomeToast.ts'
import { AcpUiFeedback } from '../../../src/client/data/feedback.ts'
import { createComposerAgentControls } from '../../../src/client/data/stores/composer-agent-controls.ts'
import { en, zh } from '../../../src/client/ui/locales.ts'

type Props = ComponentProps<typeof AcpAgentControl>
type Menu = {
  props: {
    disabled: boolean
    open: boolean
    onOpenChange(open: boolean): void
    footer: readonly { id?: string; text: string }[]
    nativeCommands?: unknown
    groups: readonly { choices: readonly AgentControlChoice[] }[]
    actions: readonly { id: string; run(anchor: HTMLElement | null): void }[]
    onSelect(choice: AgentControlChoice): void
  }
}
type Response = { ok: true; value: AcpAgentSessionSnapshotView } | { ok: false; error: { message: string } }

function translate(dictionary: typeof en): Props['t'] {
  const hasKey = (key: string): key is keyof typeof dictionary => Object.hasOwn(dictionary, key)
  return (key, params) => {
    if (!hasKey(key)) throw new Error(`Missing ACP translation: ${key}`)
    let text = dictionary[key]
    for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value))
    return text
  }
}

const english = translate(en)
const chinese = translate(zh)

function render(props: Props): Menu {
  let menu: Menu
  // One pass commits changed effects; the second observes their stream baselines.
  for (let pass = 0; pass < 2; pass++) {
    runtime.cursor = 0
    const controls = AcpAgentControl(props) as (Menu & { type: unknown }) | null
    menu = (controls?.type === AgentSessionMenu ? controls : undefined)!
    for (const effect of runtime.effects.splice(0)) effect()
  }
  return menu!
}

function setup(beforeFirstTurn = false) {
  runtime.beforeFirstTurn = beforeFirstTurn
  let resolve!: (response: Response) => void
  let reject!: (reason: Error) => void
  const pending = new Promise<Response>((accept, refuse) => {
    resolve = accept
    reject = refuse
  })
  const remote = {
    setAgentSessionOption: vi.fn((_sessionId: string, _request: unknown) => pending),
    clearAgentPreselection: vi.fn(async () => ({ ok: true as const, value: undefined })),
    agentSessionSnapshot: vi.fn(async (sessionId: string) => ({ ok: true, value: agentSnapshot(sessionId) })),
  }
  const feedback = new AcpUiFeedback()
  const report = vi.spyOn(feedback, 'report')
  let permitted = true
  const props = {
    page: undefined,
    sessionId: 'session-source',
    useProjection: (key: string) =>
      key === 'agentPreset'
        ? 'standard'
        : key === 'title'
          ? 'Source conversation'
          : { lastUsed: { provider: 'acp-codex' }, next: { provider: 'acp-codex' } },
    useSession: (selector: (state: { running: boolean }) => unknown) => selector({ running: false }),
    useAccess: () => permitted,
    sessionAccessSource: () => ({ getSnapshot: () => permitted }),
    t: english,
    remote,
    streamFactory: {},
    useAgentSettings: () => false,
    publishReview: () => () => {},
    nativeStopLabel: () => 'Stop',
    useRouteOwnership: (select: (value: AcpOwnedRoutesView) => unknown) =>
      select({ providers: ['acp-codex'], historicalProviders: [] }),
    defaults: { getSnapshot: () => ({ provider: 'acp-codex', model: 'a' }), subscribe: () => () => {} },
    feedback,
  } as unknown as Props & PropsRuntime<'conversation.input.permission'>
  return {
    props,
    remote,
    feedback,
    report,
    resolve,
    reject,
    revoke: () => {
      permitted = false
    },
  }
}

function choice(menu: Menu): AgentControlChoice {
  return menu.props.groups.flatMap((group) => group.choices).find((entry) => entry.id === 'mode:plan')!
}

beforeEach(() => {
  runtime.cursor = 0
  runtime.cells = []
  runtime.effects = []
  runtime.cleanups.clear()
  runtime.streamEvents = []
  runtime.agentReadFailed = undefined
  runtime.managed = false
  runtime.withdrawn = false
  runtime.beforeFirstTurn = false
  runtime.cold = false
  runtime.initialReadFails = false
  runtime.withNativeCommands = false
  runtime.contextUsage = null
  runtime.initialReadEmpty = false
})
afterEach(() => {
  for (const cleanup of runtime.cleanups.values()) cleanup()
})

it('reserves a non-interactive menu only until the stream confirms there are no controls', () => {
  runtime.initialReadEmpty = true
  const { props } = setup()
  expect(AcpAgentControl(props)).toMatchObject({ type: 'span', props: { 'aria-hidden': true } })
  for (const effect of runtime.effects.splice(0)) effect()
  runtime.cursor = 0
  expect(AcpAgentControl(props)).toBeNull()
})

it('allows a cold mode choice but locks it after a stream failure', async () => {
  runtime.cold = true
  const fixture = setup()
  const menu = render(fixture.props)
  expect(choice(menu).disabled).toBe(false)
  menu.props.onSelect(choice(menu))
  expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledWith(
    'session-source',
    { kind: 'mode', id: 'plan' },
    undefined,
  )
  fixture.resolve({ ok: true, value: agentSnapshot('session-source') })
  await Promise.resolve()
  runtime.agentReadFailed?.()
  const failed = render(fixture.props)
  expect(choice(failed).disabled).toBe(true)
})

it.each(['running', 'permission'] as const)('does not enable cold mode while %s is blocked', (blocked) => {
  runtime.cold = true
  const fixture = setup()
  if (blocked === 'permission') fixture.revoke()
  const menu = render({ ...fixture.props, useSession: (select) => select({ running: blocked === 'running' } as never) })
  expect(choice(menu).disabled).toBe(true)
  menu.props.onSelect(choice(menu))
  expect(fixture.remote.setAgentSessionOption).not.toHaveBeenCalled()
})

it('keeps mode available without a second model selector on old conversations', () => {
  runtime.managed = true
  const fixture = setup()
  const menu = render(fixture.props)
  const choices = menu.props.groups.flatMap((group) => group.choices)
  expect(choices.some((choice) => choice.write.kind === 'mode')).toBe(true)
  expect(choices.some((choice) => choice.write.kind === 'config' && choice.write.id === 'engine')).toBe(false)
})

it('selects a reported choice even when another settings group and an action use the same ID', () => {
  const plan = {
    id: 'mode:plan',
    label: 'Plan',
    write: { kind: 'mode' as const, id: 'plan' },
    current: true,
    disabled: false,
  }
  const primary = { kind: 'mode' as const, id: 'mode', name: 'Mode', current: 'Plan', choices: [plan] }
  const onSelect = vi.fn()
  const run = vi.fn()
  const menu = AgentSessionMenu({
    groups: [primary, { ...primary, id: plan.id, name: 'Another setting' }],
    primaryGroup: primary,
    actions: [{ id: plan.id, label: 'Another action', run }],
    label: 'Plan',
    t: english,
    open: true,
    onOpenChange: vi.fn(),
    onSelect,
  }) as {
    props: { children: [{ props: { selectedId: string; items: { id: string }[]; onSelect(id: string): void } }] }
  }
  const native = menu.props.children[0].props
  expect(new Set(native.items.map(({ id }) => id)).size).toBe(native.items.length)
  native.onSelect(native.selectedId)
  expect(onSelect).toHaveBeenCalledWith(plan)
  expect(run).not.toHaveBeenCalled()
})

it('leaves a withdrawn first-turn choice clearable and rechecks access on click', () => {
  runtime.withdrawn = true
  const fixture = setup(true)
  const menu = render(fixture.props)
  expect(menu.props.groups).toEqual([])
  const clear = menu.props.actions.find((action) => action.id === 'agent-defaults')!
  clear.run(null)
  expect(fixture.remote.clearAgentPreselection).toHaveBeenCalledWith(
    {
      sessionId: 'session-source',
      provider: 'acp-codex',
      preselectionRevision: 1,
    },
    expect.any(AbortSignal),
  )
  fixture.revoke()
  clear.run(null)
  expect(fixture.remote.clearAgentPreselection).toHaveBeenCalledOnce()
})

it('keeps the full source identity and limits wrapping to source-session failure toasts', () => {
  const feedback = new AcpUiFeedback()
  const sourceSession = { id: 'session-source', title: 'W'.repeat(80) }
  type ToastView = { props: { text: string; tone?: string; icon?: { props: { className?: string } } } }
  feedback.report('session-option-failed', sourceSession)
  const source = AcpOutcomeToast({ feedback, t: english }) as ToastView
  expect(source.props.text).toContain(sourceSession.title)
  expect(feedback.getSnapshot()?.sourceSession).toEqual(sourceSession)
  expect(source.props.icon?.props.className).toBeTruthy()
  feedback.report('save-failed')
  const ordinary = AcpOutcomeToast({ feedback, t: english }) as ToastView
  expect(ordinary.props.icon?.props.className).toBeUndefined()
  feedback.report('saved')
  const success = AcpOutcomeToast({ feedback, t: english }) as ToastView
  expect(success.props.tone).toBe('success')
  expect(success.props.icon).toBeUndefined()
})

describe('late session option write feedback', () => {
  it.each([
    ['session', 'response'],
    ['session', 'rejection'],
    ['locale', 'response'],
    ['locale', 'rejection'],
  ] as const)('keeps a %s change and a %s failure scoped to the source session', async (change, failure) => {
    const fixture = setup()
    const initial = render(fixture.props)
    const selected = choice(initial)
    expect(selected.disabled).toBe(false)
    initial.props.onSelect(selected)
    const rpc = fixture.remote.setAgentSessionOption
    expect(rpc).toHaveBeenCalledOnce()
    expect(rpc.mock.calls[0]?.[0]).toBe('session-source')
    expect(render(fixture.props).props.disabled).toBe(true)

    const next =
      change === 'session'
        ? { ...fixture.props, sessionId: 'session-next' as Props['sessionId'] }
        : {
            ...fixture.props,
            t: chinese,
          }
    const changedMenu = render(next)
    expect(changedMenu.props.disabled).toBe(change === 'locale')
    if (change === 'locale') expect(runtime.streamEvents).toEqual(['agent:start:session-source'])
    expect(fixture.report).not.toHaveBeenCalled()
    if (failure === 'response')
      fixture.resolve({ ok: false, error: { message: 'PRIVATE_RPC_FAILURE ACP_SETTING_FAILED' } })
    else fixture.reject(new Error('PRIVATE_RPC_FAILURE ACP_SETTING_FAILED'))
    await vi.waitFor(() => expect(fixture.report).toHaveBeenCalledOnce())

    const current = render(next)
    expect(current.props.disabled).toBe(false)
    expect(current.props.footer.some((entry) => entry.text.includes('PRIVATE_RPC_FAILURE'))).toBe(false)
    expect(choice(current).current).toBe(false)
    expect(fixture.feedback.getSnapshot()).toMatchObject({
      outcome: 'session-option-failed',
      ...(change === 'session' ? { sourceSession: { id: 'session-source', title: 'Source conversation' } } : {}),
    })
    if (change === 'locale') {
      expect(fixture.feedback.getSnapshot()?.sourceSession).toBeUndefined()
      expect(current.props.footer.some((entry) => entry.text.includes('请重试'))).toBe(true)
      expect(current.props.footer.some((entry) => entry.text.includes('ACP_SETTING_FAILED'))).toBe(true)
    }
    const toast = AcpOutcomeToast({ feedback: fixture.feedback, t: next.t }) as { props: { text: string } }
    if (change === 'session') expect(toast.props.text).toContain('Source conversation')
    else expect(toast.props.text).not.toContain('Source conversation')
    expect(toast.props.text).toContain(change === 'locale' ? '请重试' : 'Try again')
    expect(toast.props.text).not.toContain('PRIVATE_RPC_FAILURE')
    expect(render(fixture.props).props.footer.some((entry) => entry.text.includes('PRIVATE_RPC_FAILURE'))).toBe(false)
    expect(rpc).toHaveBeenCalledOnce()
  })

  it('rechecks native write access before sending the selected operation', () => {
    const fixture = setup()
    const menu = render(fixture.props)
    fixture.revoke()
    menu.props.onSelect(choice(menu))
    expect(fixture.remote.setAgentSessionOption).not.toHaveBeenCalled()
    expect(fixture.report).not.toHaveBeenCalled()
  })
})

it.each([
  ['en', english, en],
  ['zh', chinese, zh],
] as const)('shows an actionable reconnect label after the first read fails in %s', (_lang, t, copy) => {
  runtime.initialReadFails = true
  const props = { ...setup().props, t }
  render(props)
  runtime.cursor = 0
  const retry = AcpAgentControl(props) as { type: string; props: { children: readonly unknown[]; onClick(): void } }
  expect(retry.type).toBe('button')
  expect(retry.props.children).toContain(copy.agentControlUnavailable)
  expect(retry.props.children).toContain(copy.agentControlRetry)
  runtime.initialReadFails = false
  retry.props.onClick()
  expect(render(props).props.groups.length).toBeGreaterThan(0)
})

it('translates open control errors through a stable native translator without reconnecting the remote stream', () => {
  const fixture = setup()
  let locale = english
  const props = { ...fixture.props, t: ((key, params) => locale(key, params)) as Props['t'] }
  render(props).props.onOpenChange(true)
  runtime.agentReadFailed?.()
  const before = render(props)
  expect(before.props.open).toBe(true)
  expect(before.props.footer.map((entry) => entry.text)).toContain(en.agentControlUnavailable)
  locale = chinese
  const after = render(props)
  expect(after.props.open).toBe(true)
  expect(after.props.footer.map((entry) => entry.text)).toContain(zh.agentControlUnavailable)
  expect(after.props.footer.map((entry) => entry.text)).not.toContain(en.agentControlUnavailable)
  expect(runtime.streamEvents).toEqual(['agent:start:session-source'])
})

it('does not forward native commands or context/cost/commands-pending footer entries from AcpAgentControl', () => {
  runtime.withNativeCommands = true
  runtime.contextUsage = {
    used: 229_000,
    size: 1_000_000,
    percent: 22.9,
    cost: { amount: 0.42, currency: 'USD' },
  }
  const fixture = setup()
  const menu = render(fixture.props)
  expect(menu.props.nativeCommands).toBeUndefined()
  const footer = menu.props.footer ?? []
  expect(footer.some((entry) => entry.id === 'context-usage')).toBe(false)
  expect(footer.some((entry) => entry.id === 'session-cost')).toBe(false)
  expect(footer.some((entry) => entry.id === 'commands-pending')).toBe(false)
  const text = footer.map((entry) => entry.text).join('\n')
  expect(text).not.toContain('229')
  expect(text).not.toContain('USD')
  expect(text).not.toContain(english('agentContextUsage', { used: '1k', size: '1k', percent: 1 }))
  expect(text).not.toContain(english('agentCommandsPending'))
})

it('does not add commands-pending when a first-turn preselection exists without native commands', () => {
  const fixture = setup(true)
  const menu = render(fixture.props)
  const footer = menu.props.footer ?? []
  expect(footer.some((entry) => entry.id === 'commands-pending')).toBe(false)
  expect(footer.map((entry) => entry.id)).not.toContain('commands-pending')
})

it('publishes the permission control’s one live snapshot for the native model menu', () => {
  const controls = createComposerAgentControls()
  const fixture = setup()
  render({ ...fixture.props, agentControls: controls })
  expect(controls.store.getSnapshot()).toMatchObject({
    sessionId: 'session-source',
    provider: 'acp-codex',
    intentKey: expect.stringContaining('session-source'),
    snapshot: { sessionId: 'session-source', profileId: 'codex', freshness: 'live' },
  })
})

it('AgentSessionMenu ignores the deprecated nativeCommands prop and renders no Agent command entry or directory dialog', () => {
  runtime.cursor = 0
  runtime.cells = []
  runtime.effects = []
  const plan = {
    id: 'mode:plan',
    label: 'Plan',
    write: { kind: 'mode' as const, id: 'plan' },
    current: true,
    disabled: false,
  }
  const primary = { kind: 'mode' as const, id: 'mode', name: 'Mode', current: 'Plan', choices: [plan] }
  const menu = AgentSessionMenu({
    groups: [primary],
    primaryGroup: primary,
    nativeCommands: {
      connectionId: 'conn-1',
      owner: 'codex',
      commands: [{ name: 'review', description: 'Review code', inputHint: '<file>' }],
    },
    footer: [{ type: 'label', id: 'stale', text: english('agentStateStale') }],
    label: 'Plan',
    t: english,
    open: true,
    onOpenChange: vi.fn(),
    onSelect: vi.fn(),
  }) as {
    props: {
      children: [
        {
          props: {
            selectedId: string
            items: { id: string; label?: unknown }[]
            footer?: unknown[]
            anchor: {
              props: {
                children: {
                  props: {
                    children: { type: unknown; props: Record<string, unknown> }[]
                  }
                }
              }
            }
          }
        },
      ]
    }
  }
  expect(menu.props.children).toHaveLength(1)
  const native = menu.props.children[0]!.props
  expect(native.items.some((item) => item.id === 'native-commands')).toBe(false)
  expect(native.items.some((item) => item.label === english('agentCommands'))).toBe(false)
  expect(native.items).toHaveLength(1)
  expect(native.items.some((item) => item.id === 'setting-title')).toBe(false)
  expect(native.items.some((item) => item.id === JSON.stringify(['mode', 'mode:plan']))).toBe(true)
  expect(native.footer).toEqual([{ type: 'label', id: 'stale', text: english('agentStateStale') }])
  const triggerChildren = (
    (native.anchor.props.children as { props: { children: unknown[] } }).props.children as (
      { type: unknown; props: Record<string, unknown> } | undefined
    )[]
  ).filter((child): child is { type: unknown; props: Record<string, unknown> } => child !== undefined)
  const triggerIconSlot = triggerChildren[0] as {
    type: unknown
    props: { children?: unknown[] }
  }
  expect(triggerIconSlot.type).toBe('span')
  const permissionIcon = triggerIconSlot.props.children?.[0] as {
    type: unknown
    props: Record<string, unknown>
  }
  expect(permissionIcon.type).toBe(PermissionIconReadOnlyMedium)
  expect(permissionIcon.props.size).toBe(16)
  const chevron = triggerChildren.find((child) => child.type === IconChevronDownOutlineRegular)
  expect(chevron?.props.size).toBe(12)
})

it('keeps only primary permission rows in the left menu and shows the title when an action is available', () => {
  runtime.cursor = 0
  runtime.cells = []
  runtime.effects = []
  const plan = {
    id: 'mode:plan',
    label: 'Plan',
    write: { kind: 'mode' as const, id: 'plan' },
    current: true,
    disabled: false,
  }
  const primary = { kind: 'mode' as const, id: 'mode', name: 'Mode', current: 'Plan', choices: [plan] }
  const secondary = {
    kind: 'config' as const,
    id: 'config:theme',
    name: 'Theme',
    current: 'Dark',
    choices: [
      {
        id: 'config:theme:dark',
        label: 'Dark',
        current: true,
        disabled: false,
        write: { kind: 'config' as const, id: 'theme', value: 'dark' },
      },
    ],
  }
  const renderItems = (overrides: Record<string, unknown> = {}) => {
    runtime.cursor = 0
    runtime.cells = []
    runtime.effects = []
    const menu = AgentSessionMenu({
      groups: [primary],
      primaryGroup: primary,
      label: 'Plan',
      t: english,
      open: true,
      onOpenChange: vi.fn(),
      onSelect: vi.fn(),
      ...overrides,
    }) as { props: { children: [{ props: { items: { id: string; type?: string }[] } }] } }
    return menu.props.children[0]!.props.items
  }
  const withSecondGroup = renderItems({ groups: [primary, secondary] })
  expect(withSecondGroup.some((item) => item.id === 'setting-title')).toBe(false)
  expect(withSecondGroup.some((item) => item.id === 'settings-divider')).toBe(false)
  expect(withSecondGroup.some((item) => item.id === JSON.stringify(['mode', 'mode:plan']))).toBe(true)
  expect(withSecondGroup.some((item) => item.id === 'setting:config:theme')).toBe(false)
  expect(withSecondGroup.some((item) => item.id === JSON.stringify(['config:theme', 'config:theme:dark']))).toBe(false)
  const withAction = renderItems({ actions: [{ id: 'reset', label: 'Reset', run: vi.fn() }] })
  expect(withAction.some((item) => item.id === 'setting-title')).toBe(true)
  expect(withAction.some((item) => item.id === 'settings-divider')).toBe(true)
  expect(withAction.some((item) => item.id === 'action:reset')).toBe(true)
})

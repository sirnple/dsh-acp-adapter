import { describe, expect, it, vi } from 'vitest'
import {
  AcpAgentConfigOptionPane,
  AcpAgentModelOptions,
  buildAgentControlView,
} from '../../../src/client/ui/AcpModelConfigOptions.ts'
import { createComposerAgentControls } from '../../../src/client/data/stores/composer-agent-controls.ts'
import { readFirstTurnIntent } from '../../../src/client/data/first-turn-intent.ts'
import { en, zh } from '../../../src/client/ui/locales.ts'
import type { AcpLocaleKey } from '../../../src/client/ui/locales.ts'
import { AgentIcon } from '../../../src/client/ui/AgentIcon.ts'
import type { AcpAgentSessionSnapshotView } from '../../../src/contract/remote.ts'

const icons = vi.hoisted(() => ({ check: () => null, chevron: () => null, terminal: () => null }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', () => ({
  IconCheckOutlineMedium: icons.check,
  IconChevronRightOutlineRegular: icons.chevron,
  IconTerminalOutlineMedium: icons.terminal,
}))

type ElementNode = { readonly type: unknown; readonly props: Record<string, unknown> & { children?: unknown } }
type Dictionary = Record<AcpLocaleKey, string>

function nodes(value: unknown): ElementNode[] {
  if (Array.isArray(value)) return value.flatMap(nodes)
  if (typeof value !== 'object' || value === null || !('props' in value)) return []
  const node = value as ElementNode
  return [node, ...nodes(node.props.children)]
}

function text(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) return value.map(text).join(' ')
  if (typeof value === 'object' && value !== null && 'props' in value)
    return text((value as ElementNode).props.children)
  return ''
}

function buttons(tree: unknown): ElementNode[] {
  return nodes(tree).filter((node) => node.type === 'button')
}

/** Inert element-tree tests do not mount function components, so expand the real AgentIcon output here. */
function agentMarks(tree: unknown): ElementNode[] {
  return nodes(tree).flatMap((node) =>
    node.type === AgentIcon
      ? [AgentIcon(node.props as { id: string | undefined; size?: number }) as unknown as ElementNode]
      : [],
  )
}

function agentIcons(tree: unknown): ElementNode[] {
  return nodes(tree).filter((node) => node.props['data-acp-non-dsh-icon'] === 'true')
}

function translate(dictionary: Dictionary) {
  return (key: string, params?: Record<string, unknown>): string => {
    let value = (dictionary as Record<string, string>)[key]
    if (value === undefined) throw new Error(`Missing ACP translation: ${key}`)
    for (const [name, replacement] of Object.entries(params ?? {}))
      value = value.replaceAll(`{${name}}`, String(replacement))
    return value
  }
}

const english = translate(en)

const codeBuddyPermission = {
  type: 'select' as const,
  id: 'permission_mode',
  name: 'Permissions',
  category: 'mode',
  currentValue: 'default',
  options: [
    { value: 'default', name: 'Vendor default' },
    { value: 'acceptEdits', name: 'Vendor accept' },
    { value: 'plan', name: 'Vendor plan' },
    { value: 'auto', name: 'Vendor auto' },
    { value: 'dontAsk', name: 'Vendor dont ask' },
    { value: 'bypassPermissions', name: 'Vendor bypass' },
    { value: 'fullAccess', name: 'Vendor full' },
  ],
}

const agentOptions = [
  {
    type: 'select' as const,
    id: 'sandbox',
    name: 'Sandbox',
    description: 'Vendor sandbox description',
    currentValue: 'true',
    options: [
      { value: 'true', name: 'Sandboxed' },
      { value: 'false', name: 'On host' },
    ],
  },
  { type: 'boolean' as const, id: '_codebuddy.ai/multitask', name: 'Multitask', currentValue: false },
  { type: 'boolean' as const, id: '_codebuddy.ai/delegate', name: 'Delegate', currentValue: false },
  {
    type: 'select' as const,
    id: 'speed',
    name: 'Speed',
    currentValue: 'fast',
    options: [
      { value: 'standard', name: 'Standard', description: 'Balanced responses' },
      { value: 'fast', name: 'Fast', description: 'Quicker responses' },
    ],
  },
  { type: 'boolean' as const, id: 'fast_mode', name: 'Fast mode', currentValue: true },
  {
    type: 'select' as const,
    id: 'collaboration_mode',
    name: 'Collaboration mode',
    currentValue: 'plan',
    options: [
      { value: 'plan', name: 'Plan', description: 'Plan before acting' },
      { value: 'default', name: 'Default' },
    ],
  },
  {
    type: 'select' as const,
    id: 'custom_accent',
    name: 'Vendor Accent',
    description: 'Agent accent theme',
    currentValue: 'midnight',
    options: [
      { value: 'midnight', name: 'Midnight', description: 'Deep blue' },
      { value: 'dawn', name: 'Dawn' },
    ],
  },
]

function makeSnapshot(): AcpAgentSessionSnapshotView {
  return {
    sessionId: 's',
    profileId: 'codebuddy',
    freshness: 'live',
    editable: true,
    modes: [],
    currentModeId: null,
    contextUsage: null,
    note: null,
    configOptions: [codeBuddyPermission, ...agentOptions],
  }
}

const codebuddyProfile = {
  name: 'CodeBuddy',
  command: 'codebuddy',
  args: [],
  env: {},
  runtime: 'codebuddy',
  catalogId: 'codebuddy-code',
}

const readySettings = {
  status: 'ready',
  writable: true,
  revision: 1,
  value: { agents: { codebuddy: codebuddyProfile } },
}

interface SetupOptions {
  readonly preselection?: boolean
  readonly running?: boolean
  readonly locked?: boolean
  readonly setOption?: (...args: unknown[]) => Promise<unknown>
  readonly clear?: (...args: unknown[]) => Promise<unknown>
  readonly settings?: unknown
}

function setup(dictionary: Dictionary = en, options: SetupOptions = {}) {
  const controls = createComposerAgentControls()
  let snapshot = makeSnapshot()
  if (options.preselection) {
    snapshot = {
      ...snapshot,
      freshness: 'stale',
      preselection: true,
      preselectionRevision: 7,
      preselected: [{ kind: 'config', id: 'speed', value: 'standard' }],
      configOptions: snapshot.configOptions!.map((option) =>
        option.id === 'speed' && option.type === 'select' ? { ...option, currentValue: 'standard' } : option,
      ),
    }
  }
  const intentKey = options.preselection ? 'test:first-turn' : undefined
  controls.publish({}, { snapshot, sessionId: 's', provider: 'acp-codebuddy', intentKey })
  const access = { write: true, clear: true }
  const remote = {
    setAgentSessionOption: vi.fn(options.setOption ?? (async () => ({ ok: true as const, value: snapshot }))),
    clearAgentPreselection: vi.fn(options.clear ?? (async () => ({ ok: true as const, value: undefined }))),
  }
  const feedback = { report: vi.fn() }
  const reportFailure = vi.fn()
  const openPane = vi.fn()
  const dismiss = vi.fn()
  const accessFor = (action: string) =>
    action === 'dshAcp/setAgentSessionOption'
      ? access.write
      : action === 'dshAcp/clearAgentPreselection'
        ? access.clear
        : false
  const props = {
    sessionId: 's',
    agentControls: controls,
    remote,
    feedback,
    reportFailure,
    openPane,
    dismiss,
    locked: options.locked === true,
    t: translate(dictionary),
    defaults: {
      getSnapshot: () => ({ provider: 'acp-codebuddy', model: 'gpt' }),
      subscribe: () => () => {},
    },
    useProjection: (key: string) =>
      key === 'modelSelection'
        ? { lastUsed: { provider: 'acp-codebuddy', model: 'gpt' }, next: { provider: 'acp-codebuddy', model: 'gpt' } }
        : undefined,
    useSession: (select: (value: { running: boolean }) => unknown) => select({ running: options.running === true }),
    useAccess: (action: string) => accessFor(action),
    sessionAccessSource: (_id: string, action: string) => ({ getSnapshot: () => accessFor(action) }),
    useAgentSettings:
      options.settings === undefined
        ? undefined
        : (selector: (state: unknown) => unknown) => selector(options.settings),
  }
  return { props, controls, remote, feedback, reportFailure, openPane, dismiss, access, snapshot, intentKey }
}

const renderOptions = (fixture: ReturnType<typeof setup>) => AcpAgentModelOptions(fixture.props as never) as unknown
const renderPane = (fixture: ReturnType<typeof setup>) => AcpAgentConfigOptionPane(fixture.props as never) as unknown
const option = (tree: unknown, id: string) => buttons(tree).find((node) => node.props['data-acp-agent-option'] === id)!
const click = (node: ElementNode): void => {
  ;(node.props.onClick as () => void)()
}

describe('AcpModelConfigOptions root rows', () => {
  it('renders every non-permission option with localized Chinese names, values, descriptions and roles', () => {
    const fixture = setup(zh)
    const tree = renderOptions(fixture)
    expect(buttons(tree).some((node) => node.props['data-acp-agent-option'] === 'config:permission_mode')).toBe(false)
    const sandbox = option(tree, 'config:sandbox')
    expect(sandbox.props).toMatchObject({ role: 'menuitem', 'data-model-menu-pane': 'acp-agent-options' })
    expect(text(sandbox)).toContain(zh.agentOptionSandbox)
    expect(text(sandbox)).toContain(zh.agentOptionSandboxEnabled)
    expect(text(sandbox)).not.toContain('Sandboxed')
    expect(nodes(sandbox).some((node) => node.type === icons.chevron)).toBe(true)
    const speed = option(tree, 'config:speed')
    expect(text(speed)).toContain(zh.agentOptionSpeed)
    expect(text(speed)).toContain(zh.agentOptionSpeedFast)
    const collaboration = option(tree, 'config:collaboration_mode')
    expect(text(collaboration)).toContain(zh.agentOptionCollaborationMode)
    expect(text(collaboration)).toContain('Plan')
    const multitask = option(tree, 'config:_codebuddy.ai/multitask')
    expect(multitask.props).toMatchObject({ role: 'switch', 'aria-checked': false })
    expect(text(multitask)).toContain(zh.agentOptionMultitask)
    expect(text(multitask)).toContain(zh.agentControlOff)
    const delegate = option(tree, 'config:_codebuddy.ai/delegate')
    expect(delegate.props).toMatchObject({ role: 'switch', 'aria-checked': false })
    expect(text(delegate)).toContain(zh.agentOptionDelegate)
    expect(text(delegate)).toContain(zh.agentControlOff)
    const fast = option(tree, 'config:fast_mode')
    expect(fast.props).toMatchObject({ role: 'switch', 'aria-checked': true })
    expect(text(fast)).toContain(zh.agentOptionFastMode)
    expect(text(fast)).toContain(zh.agentControlOn)
    const custom = option(tree, 'config:custom_accent')
    expect(text(custom)).toContain('Vendor Accent')
    expect(text(custom)).toContain('Midnight')
  })

  it('renders localized English rows and keeps unknown Agent option values', () => {
    const tree = renderOptions(setup(en))
    expect(text(option(tree, 'config:sandbox'))).toContain('Sandbox')
    expect(text(option(tree, 'config:sandbox'))).toContain('Sandbox isolation')
    expect(text(option(tree, 'config:speed'))).toContain('Speed')
    expect(text(option(tree, 'config:speed'))).toContain('Fast')
    expect(text(option(tree, 'config:collaboration_mode'))).toContain('Collaboration mode')
    expect(text(option(tree, 'config:_codebuddy.ai/multitask'))).toContain('Multitask')
    expect(text(option(tree, 'config:_codebuddy.ai/multitask'))).toContain(en.agentControlOff)
    expect(text(option(tree, 'config:_codebuddy.ai/delegate'))).toContain('Delegate')
    expect(text(option(tree, 'config:_codebuddy.ai/delegate'))).toContain(en.agentControlOff)
    expect(text(option(tree, 'config:fast_mode'))).toContain('Fast mode')
    expect(text(option(tree, 'config:fast_mode'))).toContain(en.agentControlOn)
    const custom = option(tree, 'config:custom_accent')
    expect(text(custom)).toContain('Vendor Accent')
    expect(text(custom)).toContain('Midnight')
  })

  it('localizes every known alias for the fast mode option', () => {
    for (const [dictionary, expected] of [
      [zh, zh.agentOptionFastMode],
      [en, en.agentOptionFastMode],
    ] as const) {
      const value = {
        ...makeSnapshot(),
        configOptions: [
          codeBuddyPermission,
          { type: 'boolean' as const, id: 'fast', name: 'Fast', currentValue: false },
          { type: 'boolean' as const, id: 'fast_mode', name: 'Fast mode', currentValue: false },
          { type: 'boolean' as const, id: 'fast-mode', name: 'Fast Mode', currentValue: false },
        ],
      } as AcpAgentSessionSnapshotView
      const controls = createComposerAgentControls()
      controls.publish({}, { snapshot: value, sessionId: 's', provider: 'acp-codebuddy', intentKey: undefined })
      const fixture = setup(dictionary)
      const tree = AcpAgentModelOptions({ ...fixture.props, agentControls: controls } as never) as unknown
      for (const id of ['config:fast', 'config:fast_mode', 'config:fast-mode'])
        expect(text(option(tree, id))).toContain(expected)
    }
  })

  it('states that multitask and delegate stay inside the current Agent, separate from DSH Agent Teams', () => {
    for (const [dictionary, separate] of [
      [zh, '独立于 DSH 子智能体'],
      [en, 'separate from DSH Agent Teams'],
    ] as const) {
      const tree = renderOptions(setup(dictionary))
      const multitask = option(tree, 'config:_codebuddy.ai/multitask')
      const delegate = option(tree, 'config:_codebuddy.ai/delegate')
      expect(multitask.props.role).toBe('switch')
      expect(delegate.props.role).toBe('switch')
      expect(multitask.props.title).toBe(dictionary.agentOptionMultitaskDescription)
      expect(delegate.props.title).toBe(dictionary.agentOptionDelegateDescription)
      expect(multitask.props.title).toContain(separate)
      expect(delegate.props.title).toContain(separate)
    }
  })

  it('exposes Agent-supplied descriptions as hover titles on secondary rows', () => {
    const zhTree = renderOptions(setup(zh))
    expect(option(zhTree, 'config:sandbox').props.title).toBe(zh.agentOptionSandboxDescription)
    expect(option(zhTree, 'config:custom_accent').props.title).toBe('Agent accent theme')
    expect(option(zhTree, 'config:speed').props.title).toBeUndefined()
    const enTree = renderOptions(setup(en))
    expect(option(enTree, 'config:sandbox').props.title).toBe(en.agentOptionSandboxDescription)
    expect(option(enTree, 'config:custom_accent').props.title).toBe('Agent accent theme')
  })
})

describe('Agent-native icon markers', () => {
  it.each([
    ['zh', zh],
    ['en', en],
  ] as const)('leads every secondary option row with the connected Agent icon (%s)', (_language, dictionary) => {
    const tree = renderOptions(setup(dictionary, { settings: readySettings }))
    const rows = buttons(tree).filter((node) => typeof node.props['data-acp-agent-option'] === 'string')
    expect(rows.map((node) => [node.props['data-acp-agent-option'], node.props.role])).toEqual([
      ['config:sandbox', 'menuitem'],
      ['config:_codebuddy.ai/multitask', 'switch'],
      ['config:_codebuddy.ai/delegate', 'switch'],
      ['config:speed', 'menuitem'],
      ['config:fast_mode', 'switch'],
      ['config:collaboration_mode', 'menuitem'],
      ['config:custom_accent', 'menuitem'],
    ])
    for (const row of rows) {
      const id = String(row.props['data-acp-agent-option'])
      const icons = agentIcons(row)
      expect(icons, id).toHaveLength(1)
      expect((row.props.children as unknown[])[0], id).toBe(icons[0])
      expect(nodes(icons[0]).find((node) => node.type === AgentIcon)?.props, id).toMatchObject({
        id: 'codebuddy-code',
        size: 14,
      })
      const marks = agentMarks(icons[0])
      expect(marks, id).toHaveLength(1)
      expect(marks[0]!.props['data-acp-agent-icon'], id).toBe('codebuddy-code')
    }
    expect(agentIcons(tree)).toHaveLength(rows.length)
  })

  it('renders the fallback Agent mark when the settings store or profile is unavailable', () => {
    for (const fixture of [
      setup(en),
      setup(en, { settings: { ...readySettings, writable: false } }),
      setup(en, { settings: { ...readySettings, value: { agents: {} } } }),
    ]) {
      const tree = renderOptions(fixture)
      for (const row of buttons(tree).filter((node) => typeof node.props['data-acp-agent-option'] === 'string')) {
        const icons = agentIcons(row)
        expect(icons).toHaveLength(1)
        expect(nodes(icons[0]).find((node) => node.type === AgentIcon)?.props).toMatchObject({
          id: undefined,
          size: 14,
        })
        expect(agentMarks(icons[0])[0]!.props['data-acp-agent-icon']).toBe('custom')
      }
    }
  })
})

describe('AcpModelConfigOptions writes', () => {
  it('toggles boolean and On-Off switch rows immediately through setAgentSessionOption', async () => {
    const fixture = setup(en)
    const tree = renderOptions(fixture)
    click(option(tree, 'config:_codebuddy.ai/multitask'))
    await vi.waitFor(() => expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledOnce())
    expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledWith(
      's',
      { kind: 'config', id: '_codebuddy.ai/multitask', value: true },
      expect.any(AbortSignal),
    )
    fixture.remote.setAgentSessionOption.mockClear()
    click(option(tree, 'config:fast_mode'))
    await vi.waitFor(() => expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledOnce())
    expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledWith(
      's',
      { kind: 'config', id: 'fast_mode', value: false },
      expect.any(AbortSignal),
    )
    expect(fixture.feedback.report).not.toHaveBeenCalled()
    expect(fixture.reportFailure).not.toHaveBeenCalled()
  })

  it('records the selected option and opens the keyed detail pane for multi-choice rows', () => {
    const fixture = setup(en)
    const tree = renderOptions(fixture)
    click(option(tree, 'config:speed'))
    expect(fixture.controls.store.getSnapshot().paneOptionId).toBe('config:speed')
    expect(fixture.openPane).toHaveBeenCalledWith({ key: 'acp-agent-options', title: 'Speed' })
    click(option(tree, 'config:sandbox'))
    expect(fixture.controls.store.getSnapshot().paneOptionId).toBe('config:sandbox')
    expect(fixture.openPane).toHaveBeenLastCalledWith({ key: 'acp-agent-options', title: 'Sandbox' })
    expect(fixture.remote.setAgentSessionOption).not.toHaveBeenCalled()
  })

  it('rechecks native write access at click time and never dispatches a denied toggle', async () => {
    const fixture = setup(en)
    const tree = renderOptions(fixture)
    fixture.access.write = false
    click(option(tree, 'config:_codebuddy.ai/multitask'))
    await Promise.resolve()
    expect(fixture.remote.setAgentSessionOption).not.toHaveBeenCalled()
    expect(fixture.reportFailure).not.toHaveBeenCalled()
  })

  it('reports a rejected write through the native menu toast and the shared outcome feedback', async () => {
    const fixture = setup(en, {
      setOption: async () => ({ ok: false as const, error: { message: 'PRIVATE ACP_CONFIG_SYNC_FAILED' } }),
    })
    const tree = renderOptions(fixture)
    click(option(tree, 'config:_codebuddy.ai/multitask'))
    await vi.waitFor(() => expect(fixture.reportFailure).toHaveBeenCalledOnce())
    expect(fixture.feedback.report).toHaveBeenCalledWith('session-option-failed')
    expect(fixture.reportFailure).toHaveBeenCalledWith(expect.stringContaining('ACP_CONFIG_SYNC_FAILED'))
    expect(fixture.reportFailure.mock.calls[0]?.[0]).not.toContain('PRIVATE')
  })

  it('supports preselection writes with the first-turn target, confirmation intent and clearing', async () => {
    let accept!: (value: unknown) => void
    const pending = new Promise((resolve) => {
      accept = resolve
    })
    const fixture = setup(en, { preselection: true, setOption: () => pending })
    const tree = renderOptions(fixture)
    const clear = buttons(tree).find((node) => node.props['data-acp-clear-agent-options'] === '')
    expect(clear).toBeDefined()
    // Clearing the preselection is a DSH-side action, not an Agent-owned setting.
    expect(agentIcons(clear!)).toEqual([])
    click(option(tree, 'config:speed'))
    expect(fixture.controls.store.getSnapshot().paneOptionId).toBe('config:speed')
    const pane = renderPane(fixture)
    const choices = () => buttons(pane).filter((node) => node.props.role === 'menuitemradio')
    expect(choices().map((node) => text(node))).toEqual([
      expect.stringContaining('Standard'),
      expect.stringContaining('Fast'),
    ])
    // The pending first-turn choice is previewed as the current value.
    expect(choices()[0]!.props['aria-checked']).toBe(true)
    expect(choices()[1]!.props['aria-checked']).toBe(false)
    expect(nodes(choices()[0]!).some((node) => node.type === icons.check)).toBe(true)
    click(choices()[1]!)
    await vi.waitFor(() => expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledOnce())
    const write = { kind: 'config', id: 'speed', value: 'fast' }
    expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledWith(
      { sessionId: 's', provider: 'acp-codebuddy', preselectionRevision: 7 },
      write,
      expect.any(AbortSignal),
    )
    expect(readFirstTurnIntent(fixture.intentKey)).toBe(JSON.stringify({ revision: 7, choice: write }))
    accept({ ok: true, value: fixture.snapshot })
    await vi.waitFor(() => expect(readFirstTurnIntent(fixture.intentKey)).toBeNull())
    click(clear!)
    await vi.waitFor(() => expect(fixture.remote.clearAgentPreselection).toHaveBeenCalledOnce())
    expect(fixture.remote.clearAgentPreselection).toHaveBeenCalledWith(
      { sessionId: 's', provider: 'acp-codebuddy', preselectionRevision: 7 },
      expect.any(AbortSignal),
    )
  })
})

describe('AcpAgentConfigOptionPane', () => {
  it.each([
    ['zh', zh],
    ['en', en],
  ] as const)('renders the connected Agent icon next to the pane title (%s)', (_language, dictionary) => {
    const fixture = setup(dictionary, { settings: readySettings })
    fixture.controls.selectPaneOption('config:custom_accent')
    const tree = renderPane(fixture)
    const pane = nodes(tree).find((node) => node.props['data-acp-agent-option-pane'] === 'config:custom_accent')!
    const header = (pane.props.children as ElementNode[])[0]!
    const icons = agentIcons(pane)
    expect(icons).toHaveLength(1)
    expect((header.props.children as unknown[])[0]).toBe(icons[0])
    expect(text(header)).toContain('Vendor Accent')
    expect(nodes(icons[0]).find((node) => node.type === AgentIcon)?.props).toMatchObject({
      id: 'codebuddy-code',
      size: 14,
    })
    expect(agentMarks(icons[0])[0]!.props['data-acp-agent-icon']).toBe('codebuddy-code')
    for (const choice of buttons(tree)) expect(agentIcons(choice)).toEqual([])
  })

  it('renders localized radio rows, descriptions, current check and writes the chosen value', async () => {
    const fixture = setup(zh)
    fixture.controls.selectPaneOption('config:speed')
    const tree = renderPane(fixture)
    expect(text(tree)).toContain(zh.agentOptionSpeed)
    const rows = buttons(tree).filter((node) => node.props.role === 'menuitemradio')
    expect(rows.map((node) => node.props['aria-checked'])).toEqual([false, true])
    expect(text(rows[0])).toContain(zh.agentOptionSpeedStandard)
    expect(text(rows[0])).toContain('Balanced responses')
    expect(text(rows[1])).toContain(zh.agentOptionSpeedFast)
    expect(text(rows[1])).toContain('Quicker responses')
    expect(nodes(rows[0]).some((node) => node.type === icons.check)).toBe(false)
    expect(nodes(rows[1]).some((node) => node.type === icons.check)).toBe(true)
    click(rows[0]!)
    await vi.waitFor(() => expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledOnce())
    expect(fixture.remote.setAgentSessionOption).toHaveBeenCalledWith(
      's',
      { kind: 'config', id: 'speed', value: 'standard' },
      expect.any(AbortSignal),
    )
  })

  it('disables choices while running, read-only or locked and shows the reason', () => {
    const running = setup(en, { running: true })
    running.controls.selectPaneOption('config:speed')
    const runningTree = renderPane(running)
    expect(buttons(runningTree).every((node) => node.props.disabled === true)).toBe(true)
    expect(text(runningTree)).toContain(en.agentControlRunning)
    const locked = setup(en, { locked: true })
    locked.controls.selectPaneOption('config:speed')
    expect(buttons(renderPane(locked)).every((node) => node.props.disabled === true)).toBe(true)
    const fixture = setup(en)
    fixture.access.write = false
    fixture.controls.selectPaneOption('config:speed')
    const tree = renderPane(fixture)
    expect(buttons(tree).every((node) => node.props.disabled === true)).toBe(true)
    expect(text(tree)).toContain(en.agentControlReadOnly)
    click(buttons(tree)[0]!)
    expect(fixture.remote.setAgentSessionOption).not.toHaveBeenCalled()
  })

  it('clears the recorded pane selection on Escape and returns nothing for an unknown option', () => {
    const fixture = setup(en)
    fixture.controls.selectPaneOption('config:speed')
    const tree = renderPane(fixture)
    const pane = nodes(tree).find((node) => node.props['data-acp-agent-option-pane'] === 'config:speed')!
    ;(pane.props.onKeyDown as (event: { key: string }) => void)({ key: 'Escape' })
    expect(fixture.controls.store.getSnapshot().paneOptionId).toBeNull()
    fixture.controls.selectPaneOption('config:missing')
    expect(renderPane(fixture)).toBeNull()
  })
})

describe('vendor reasoning options in the native model picker', () => {
  it.each(['thinking_level', 'thinking-level', 'reasoning', 'reasoning-effort', 'effort', 'thinking'])(
    'keeps the %s select option out of generic Agent rows and groups',
    (id) => {
      const reasoning = {
        type: 'select' as const,
        id,
        name: 'Vendor thinking',
        currentValue: 'high',
        options: [
          { value: 'low', name: 'Low' },
          { value: 'high', name: 'High' },
        ],
      }
      const base = makeSnapshot()
      const snapshot: AcpAgentSessionSnapshotView = {
        ...base,
        configOptions: [...base.configOptions!, reasoning],
      }
      const fixture = setup(en)
      fixture.controls.publish({}, { snapshot, sessionId: 's', provider: 'acp-codebuddy', intentKey: undefined })
      const tree = AcpAgentModelOptions(fixture.props as never) as unknown
      expect(buttons(tree).some((node) => node.props['data-acp-agent-option'] === `config:${id}`)).toBe(false)
      expect(text(option(tree, 'config:speed'))).toContain('Speed')
      const view = buildAgentControlView(fixture.controls.store.getSnapshot(), {
        model: 'gpt',
        running: false,
        optionWriteAllowed: true,
        t: english,
      })
      expect(view?.groups.map((group) => group.id)).not.toContain(`config:${id}`)
      expect(view?.secondary.map((group) => group.id)).not.toContain(`config:${id}`)
    },
  )
})

describe('shared composer Agent controls store', () => {
  it('shares one live snapshot across menus, restores the previous publisher and clears on withdrawal', () => {
    const controls = createComposerAgentControls()
    const first = makeSnapshot()
    const second = { ...first, editable: false }
    const owner = {}
    const other = {}
    controls.publish(owner, { snapshot: first, sessionId: 's', provider: 'acp-codebuddy', intentKey: undefined })
    expect(controls.store.getSnapshot()).toMatchObject({ snapshot: first, paneOptionId: null })
    controls.publish(other, { snapshot: second, sessionId: 's', provider: 'acp-codebuddy', intentKey: undefined })
    expect(controls.store.getSnapshot().snapshot).toBe(second)
    controls.selectPaneOption('config:speed')
    expect(controls.store.getSnapshot().paneOptionId).toBe('config:speed')
    controls.withdraw(other)
    expect(controls.store.getSnapshot()).toMatchObject({ snapshot: first, paneOptionId: 'config:speed' })
    controls.withdraw(owner)
    expect(controls.store.getSnapshot().snapshot).toBeUndefined()
  })

  it('only projects a snapshot that matches the composer session and selected ACP provider', () => {
    const state = {
      snapshot: makeSnapshot(),
      sessionId: 's',
      provider: 'acp-codebuddy',
      intentKey: undefined,
      paneOptionId: null,
    }
    const view = buildAgentControlView(state, { model: 'gpt', running: false, optionWriteAllowed: true, t: english })
    expect(view?.secondary.map((group) => group.id)).toContain('config:speed')
    expect(view?.primary?.id).toBe('config:permission_mode')
    expect(
      buildAgentControlView(
        { ...state, provider: 'acp-other' },
        { model: 'gpt', running: false, optionWriteAllowed: true, t: english },
      ),
    ).toBeUndefined()
    expect(
      buildAgentControlView(
        { ...state, sessionId: 'other' },
        { model: 'gpt', running: false, optionWriteAllowed: true, t: english },
      ),
    ).toBeUndefined()
    expect(
      buildAgentControlView(
        { ...state, snapshot: null },
        { model: 'gpt', running: false, optionWriteAllowed: true, t: english },
      ),
    ).toBeUndefined()
  })
})

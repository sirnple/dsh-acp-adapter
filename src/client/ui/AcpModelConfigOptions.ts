import { createElement as h, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { IconCheckOutlineMedium, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-store'
import type { AcpAgentSessionOptionWrite, AcpAgentSessionSnapshotView } from '../../contract/remote.ts'
import type { AcpRemoteLike } from '../data/acp-remote.ts'
import type { AcpUiFeedback } from '../data/feedback.ts'
import type { ComposerDefaults } from '../coordinator/composer-catalog.ts'
import type { AcpAgentControlsState, AcpComposerAgentControls } from '../data/stores/composer-agent-controls.ts'
import type { AcpScopeSnapshot } from '../data/logic.ts'
import { writeAgentOption } from '../data/agent-option-write.ts'
import { localizedDiagnostic } from '../data/diagnostics.ts'
import { composerSelection, useComposerDefault } from './composer-provider.ts'
import type { SessionAccessSource } from './session-action-access.ts'
import { iconProfiles, profileIcon } from './AgentIcon.ts'
import {
  agentControlMenuGroups,
  agentToggleOn,
  primaryAgentControlGroup,
  secondaryAgentControlGroups,
  showAgentToggleName,
  visibleAgentControlSnapshot,
} from './agent-session-controls.ts'
import type { AgentControlChoice, AgentControlGroup, AgentControlTranslate } from './agent-session-controls.ts'
import css from './AcpModelConfigOptions.module.css'

export const ACP_AGENT_OPTIONS_PANE = 'acp-agent-options'

export interface AcpAgentModelControlsInjected {
  readonly agentControls: AcpComposerAgentControls
  readonly remote: AcpRemoteLike
  readonly sessionAccessSource: SessionAccessSource
  readonly feedback: Pick<AcpUiFeedback, 'report'>
  readonly defaults: ComposerDefaults
  /** Resolves the connected Agent's artwork. The slot runtime supplies it; isolated component tests may omit it. */
  readonly useAgentSettings?: SnapshotSelectorHook<AcpScopeSnapshot> | undefined
}

type OptionsProps = PropsRuntime<'conversation.input.model.options'> &
  PropsLocale<'acpActivity'> &
  AcpAgentModelControlsInjected

type PaneProps = PropsRuntime<'conversation.input.model.pane'> &
  PropsLocale<'acpActivity'> &
  AcpAgentModelControlsInjected & {
    readonly ownerSignal?: AbortSignal | undefined
  }

export interface AgentControlView {
  readonly state: AcpAgentControlsState
  readonly snapshot: AcpAgentSessionSnapshotView
  readonly visible: AcpAgentSessionSnapshotView
  readonly sessionId: string
  readonly provider: string
  readonly intentKey: string | undefined
  readonly model: string | undefined
  readonly running: boolean
  readonly optionWriteAllowed: boolean
  readonly groups: readonly AgentControlGroup[]
  readonly primary: AgentControlGroup | undefined
  readonly secondary: readonly AgentControlGroup[]
}

/** Pure projection of the shared composer snapshot for both the root rows and the detail pane. */
export function buildAgentControlView(
  state: AcpAgentControlsState,
  options: {
    readonly model: string | undefined
    readonly running: boolean
    readonly optionWriteAllowed: boolean
    readonly t: AgentControlTranslate
  },
): AgentControlView | undefined {
  const snapshot = state.snapshot
  if (!snapshot || state.sessionId === undefined || state.provider === undefined) return undefined
  if (snapshot.sessionId !== state.sessionId || `acp-${snapshot.profileId}` !== state.provider) return undefined
  const visible = visibleAgentControlSnapshot(snapshot, options)
  const groups = agentControlMenuGroups(visible, options.t, options.model)
  return {
    state,
    snapshot,
    visible,
    sessionId: state.sessionId,
    provider: state.provider,
    intentKey: state.intentKey,
    model: options.model,
    running: options.running,
    optionWriteAllowed: options.optionWriteAllowed,
    groups,
    primary: primaryAgentControlGroup(groups),
    secondary: secondaryAgentControlGroups(groups),
  }
}

type RuntimeHooks = Pick<PropsRuntime<'conversation.input.model.options'>, 'useProjection' | 'useSession' | 'useAccess'>

function useAgentControlView(props: RuntimeHooks & Pick<OptionsProps, 'agentControls' | 'defaults' | 't'>) {
  const state = useSyncExternalStore(props.agentControls.store.subscribe, props.agentControls.store.getSnapshot)
  const projection = props.useProjection('modelSelection')
  const selection = composerSelection(projection, useComposerDefault(props.defaults) ?? undefined)
  const running = props.useSession((current) => current.running)
  const optionWriteAllowed = props.useAccess('dshAcp/setAgentSessionOption')
  return buildAgentControlView(state, {
    model: selection?.model,
    running,
    optionWriteAllowed,
    t: props.t,
  })
}

function useAgentOptionWriter(
  props: Pick<OptionsProps, 'remote' | 'sessionAccessSource' | 'feedback' | 'reportFailure' | 't' | 'locked'> & {
    readonly sessionId: string
  },
  view: AgentControlView | undefined,
) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      abort.current?.abort()
    }
  }, [])
  const write = async (request: AcpAgentSessionOptionWrite | null, clear = false): Promise<void> => {
    if (busy || props.locked || view === undefined || !view.visible.editable) return
    const allowed = (action: string) => props.sessionAccessSource(props.sessionId, action)?.getSnapshot() === true
    if (!allowed('dshAcp/setAgentSessionOption')) return
    if (clear && (!view.snapshot.preselection || !allowed('dshAcp/clearAgentPreselection'))) return
    setBusy(true)
    setError(null)
    const controller = new AbortController()
    abort.current = controller
    const outcome = await writeAgentOption({
      remote: props.remote,
      snapshot: view.snapshot,
      sessionId: props.sessionId,
      provider: view.provider,
      intentKey: view.intentKey,
      write: request,
      abort: controller,
    })
    if (abort.current === controller) abort.current = null
    if (!alive.current) return
    setBusy(false)
    if (outcome.ok) return
    const message = localizedDiagnostic(props.t, 'actionSaveFailed', outcome.detail)
    setError(message)
    props.feedback.report('session-option-failed')
    props.reportFailure(message)
  }
  return { busy, error, write }
}

function sameOptionWrite(left: AcpAgentSessionOptionWrite, right: AcpAgentSessionOptionWrite): boolean {
  return (
    left.kind === right.kind &&
    left.id === right.id &&
    (left.kind === 'mode' || (right.kind === 'config' && left.value === right.value))
  )
}

const useFallbackAgentSettings: SnapshotSelectorHook<AcpScopeSnapshot> = () => undefined as never

/** The Agent's own icon marks every control it owns; DSH-native rows never carry it. */
function nonDshIcon(icon: ReactNode) {
  return h('span', { className: css.optionIcon, 'data-acp-non-dsh-icon': 'true' }, icon)
}

function useAgentIconProfile(
  view: AgentControlView | undefined,
  useAgentSettings: SnapshotSelectorHook<AcpScopeSnapshot> | undefined,
) {
  const read = useAgentSettings ?? useFallbackAgentSettings
  return read((state) => {
    const id = view?.snapshot.profileId
    const agents = id ? iconProfiles(state) : undefined
    return id && agents && Object.hasOwn(agents, id) ? agents[id] : undefined
  })
}

/** Non-permission Agent settings appended to the native model selector's root menu. */
export function AcpAgentModelOptions(props: OptionsProps): ReactNode {
  const { locked, openPane, agentControls, t } = props
  const view = useAgentControlView(props)
  const { busy, error, write } = useAgentOptionWriter(props, view)
  const clearAllowed = props.useAccess('dshAcp/clearAgentPreselection')
  const profile = useAgentIconProfile(view, props.useAgentSettings)
  if (view === undefined || view.secondary.length === 0) return null
  const { snapshot, secondary } = view
  const agentIcon = profileIcon(snapshot.profileId, profile, 14)
  const toggles = (group: AgentControlGroup) => {
    const current = group.choices.find((choice) => choice.current)
    const next = group.choices.find((choice) => !choice.current)
    const on = agentToggleOn(group, current)
    const disabled = locked || busy || next === undefined || next.disabled
    return h(
      'button',
      {
        key: group.id,
        type: 'button',
        role: 'switch',
        'aria-checked': on,
        'data-acp-agent-option': group.id,
        className: css.option,
        title: group.description ?? undefined,
        disabled,
        onClick: () => {
          if (!disabled && next !== undefined) void write(next.write)
        },
      },
      nonDshIcon(agentIcon),
      h(
        'span',
        { className: css.optionText },
        h('span', { className: css.optionName }, group.name),
        h('span', { className: css.optionValue }, t(on ? 'agentControlOn' : 'agentControlOff')),
      ),
    )
  }
  const optionRow = (group: AgentControlGroup) => {
    const disabled = locked || busy || group.choices.every((choice) => choice.disabled)
    return h(
      'button',
      {
        key: group.id,
        type: 'button',
        role: 'menuitem',
        'data-model-menu-pane': ACP_AGENT_OPTIONS_PANE,
        'data-acp-agent-option': group.id,
        className: css.option,
        title: group.description ?? undefined,
        disabled,
        onClick: () => {
          if (disabled) return
          agentControls.selectPaneOption(group.id)
          openPane({ key: ACP_AGENT_OPTIONS_PANE, title: group.name })
        },
      },
      nonDshIcon(agentIcon),
      h(
        'span',
        { className: css.optionText },
        h('span', { className: css.optionName }, group.name),
        h('span', { className: css.optionValue }, group.current),
      ),
      h(IconChevronRightOutlineRegular, { size: 12 }),
    )
  }
  const preselectedSecondary =
    snapshot.preselection === true &&
    snapshot.preselected?.some((selected) =>
      secondary.some((group) => group.choices.some((choice) => sameOptionWrite(choice.write, selected))),
    ) === true
  const canClear =
    preselectedSecondary &&
    snapshot.preselectionRevision !== undefined &&
    view.visible.editable &&
    clearAllowed &&
    view.optionWriteAllowed &&
    !view.running
  return h(
    'div',
    { className: css.options, 'data-acp-agent-options': '' },
    error && h('p', { role: 'alert', className: css.error }, error),
    secondary.map((group) => (showAgentToggleName(group) ? toggles(group) : optionRow(group))),
    canClear &&
      h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          'data-acp-clear-agent-options': '',
          className: css.option,
          disabled: locked || busy,
          onClick: () => {
            if (!locked && !busy) void write(null, true)
          },
        },
        h('span', { className: css.optionName }, t('agentControlClearPreselection')),
      ),
  )
}

/** Detail pane for one multi-choice Agent option, keyed by `acp-agent-options`. */
export function AcpAgentConfigOptionPane(props: PaneProps): ReactNode {
  const { locked, dismiss, sessionId, agentControls, ownerSignal, t } = props
  const view = useAgentControlView(props)
  const { busy, error, write } = useAgentOptionWriter(props, view)
  const profile = useAgentIconProfile(view, props.useAgentSettings)
  const state = useSyncExternalStore(agentControls.store.subscribe, agentControls.store.getSnapshot)
  useEffect(() => {
    if (ownerSignal === undefined) return
    const clear = (): void => {
      agentControls.selectPaneOption(null)
      dismiss()
    }
    if (ownerSignal.aborted) return clear()
    ownerSignal.addEventListener('abort', clear, { once: true })
    return () => ownerSignal.removeEventListener('abort', clear)
  }, [ownerSignal, agentControls, dismiss])
  const group = view?.secondary.find((candidate) => candidate.id === state.paneOptionId)
  useEffect(() => {
    if (state.paneOptionId !== null && group === undefined && !ownerSignal?.aborted) dismiss()
  }, [state.paneOptionId, group, dismiss, ownerSignal])
  if (view === undefined || group === undefined) return null
  const agentIcon = profileIcon(view.snapshot.profileId, profile, 14)
  const choose = (choice: AgentControlChoice) => {
    if (locked || busy || choice.disabled) return
    void write(choice.write)
  }
  const readOnlyHint = view.running
    ? t('agentControlRunning')
    : !view.visible.editable
      ? t('agentControlReadOnly')
      : undefined
  return h(
    'div',
    {
      key: sessionId,
      className: css.pane,
      'data-acp-agent-option-pane': group.id,
      onKeyDown: (event: { readonly key?: string }) => {
        if (event.key === 'Escape') agentControls.selectPaneOption(null)
      },
    },
    h('p', { className: css.paneHeader }, nonDshIcon(agentIcon), h('span', { className: css.paneTitle }, group.name)),
    group.description && h('p', { className: css.hint }, group.description),
    readOnlyHint && h('p', { className: css.hint }, readOnlyHint),
    error && h('p', { role: 'alert', className: css.error }, error),
    group.choices.map((choice) =>
      h(
        'button',
        {
          key: choice.id,
          type: 'button',
          role: 'menuitemradio',
          'aria-checked': choice.current,
          'data-acp-agent-choice': choice.id,
          className: css.choice,
          disabled: locked || busy || choice.disabled,
          onClick: () => choose(choice),
        },
        h(
          'span',
          { className: css.choiceText },
          h('span', { className: css.choiceLabel }, choice.label),
          choice.description && h('small', { className: css.choiceDescription }, choice.description),
        ),
        choice.current && h('span', { className: css.check }, h(IconCheckOutlineMedium, { size: 14 })),
      ),
    ),
  )
}

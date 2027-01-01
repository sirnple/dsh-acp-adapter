import type { ViewerPageTarget } from '@deepseek-ai/dsh-experimental-liveshare-protocol'
import type { AcpAgentSessionSnapshotView, AcpAgentSessionOptionWrite } from '../data/acp-remote.ts'
import type { AcpLocaleKey } from './locales.ts'
import { acpConfigOptionKind, acpSelectOption, normalizeAcpConfigOptionKey } from '../../contract/config-options.ts'
import { acpModelSelection } from '../../contract/model-selection.ts'
import { teamModeChoices, teamModeLabel } from '../../contract/session-modes.ts'
import { disambiguateModelLabels } from '../../contract/model-labels.ts'

export function firstTurnIntentKey(
  sessionId: string,
  provider: string,
  base?: string,
  viewer?: ViewerPageTarget,
): string {
  // Each DSH mount on one origin has a separate gateway and cookie path but shares tab storage.
  // Its shell resolves API paths relative to the document directory, including from index.html.
  const path = base ? new URL(base).pathname : ''
  const mount = path.slice(0, path.lastIndexOf('/') + 1)
  // A LiveShare relay serves multiple shares from one mount. Use its injected
  // page identity, so arbitrary URL parameters never become persisted identifiers.
  return 'dsh-acp:first-turn:' + JSON.stringify([mount, viewer?.shareId ?? null, sessionId, provider])
}

export type AgentControlTranslate = (key: AcpLocaleKey, params?: Record<string, unknown>) => string
type Translate = AgentControlTranslate

export type NativePermissionPreset =
  'read-only' | 'workspace-write' | 'auto' | 'danger-full-access' | 'default' | 'dont-ask' | 'bypass'

/** Map Agent-reported mode values onto DSH's native permission presets. */
export function nativePermissionPresetOf(value: string | boolean | undefined): NativePermissionPreset | undefined {
  if (typeof value !== 'string') return undefined
  switch (
    value
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '')
  ) {
    case 'plan':
    case 'readonly':
    case 'architect':
      return 'read-only'
    case 'acceptedits':
    case 'workspacewrite':
    case 'code':
    case 'build':
    case 'agent':
      return 'workspace-write'
    case 'auto':
    case 'autoapprove':
    case 'smart':
      return 'auto'
    case 'bypass':
    case 'bypasspermissions':
    case 'yolo':
      return 'bypass'
    case 'dontask':
      return 'dont-ask'
    case 'fullaccess':
    case 'unrestricted':
    case 'dangerfullaccess':
      return 'danger-full-access'
    case 'default':
    case 'standard':
    case 'ask':
    case 'alwaysask':
      return 'default'
    default:
      return undefined
  }
}

const nativePermissionLabelKeys: Record<NativePermissionPreset, AcpLocaleKey> = {
  'read-only': 'permissionPresetReadOnly',
  'workspace-write': 'permissionPresetWorkspaceWrite',
  auto: 'permissionPresetAuto',
  'danger-full-access': 'permissionPresetFullAccess',
  default: 'permissionPresetDefault',
  'dont-ask': 'permissionPresetDontAsk',
  // A bypass switch without a separate full-access choice reads as full access.
  bypass: 'permissionPresetFullAccess',
}

const nativePermissionDescriptionKeys: Record<NativePermissionPreset, AcpLocaleKey> = {
  'read-only': 'permissionPresetReadOnlyDescription',
  'workspace-write': 'permissionPresetWorkspaceWriteDescription',
  auto: 'permissionPresetAutoDescription',
  'danger-full-access': 'permissionPresetFullAccessDescription',
  default: 'permissionPresetDefaultDescription',
  'dont-ask': 'permissionPresetDontAskDescription',
  bypass: 'permissionPresetBypassOnlyDescription',
}

export function nativePermissionPresetLabel(preset: NativePermissionPreset, t: Translate): string {
  return t(nativePermissionLabelKeys[preset])
}

/** CodeBuddy reports a bypass switch next to a separate unrestricted choice. */
export function nativePermissionPresetText(
  preset: NativePermissionPreset,
  separateFullAccess: boolean,
  t: Translate,
): { readonly label: string; readonly description: string } {
  if (preset === 'bypass' && separateFullAccess)
    return { label: t('permissionPresetBypass'), description: t('permissionPresetBypassDescription') }
  return {
    label: nativePermissionPresetLabel(preset, t),
    description: t(nativePermissionDescriptionKeys[preset]),
  }
}

export interface AgentControlChoice {
  readonly id: string
  readonly label: string
  readonly description?: string | null
  readonly group?: string
  readonly current: boolean
  readonly write: AcpAgentSessionOptionWrite
  readonly disabled: boolean
}
export interface AgentControlGroup {
  readonly kind: 'mode' | 'config'
  readonly id: string
  readonly name: string
  readonly current: string
  readonly description?: string | null
  readonly choices: readonly AgentControlChoice[]
}

export function permissionGroup(group: AgentControlGroup) {
  return ['config:permission_mode', 'config:permissionmode', 'config:approval_mode', 'config:approvalmode'].includes(
    normalizeAcpConfigOptionKey(group.id),
  )
}

function permissionRawValue(choice: AgentControlChoice): string | boolean | undefined {
  const write = choice.write
  return write.kind === 'mode' ? write.id : write.value
}

/** Permission selectors can omit the mode category. Never infer a warning from an unrelated option. */
export function bypassChoice(group: AgentControlGroup | undefined, choice: AgentControlChoice | undefined) {
  if (!group || (group.kind !== 'mode' && !permissionGroup(group))) return false
  const write = choice?.write
  const value = write?.kind === 'mode' ? write.id : write?.value
  const preset = nativePermissionPresetOf(value)
  return preset === 'bypass' || preset === 'danger-full-access'
}

/** Promote only a reported permission control or Agent mode. Other custom options stay reachable. */
export function primaryAgentControlGroup(groups: readonly AgentControlGroup[]): AgentControlGroup | undefined {
  const selectable = groups.filter((group) => group.choices.length > 0)
  return selectable.find(permissionGroup) ?? selectable.find((group) => group.kind === 'mode')
}

/** Non-permission Agent settings live in the native model menu, never in the permission dropdown. */
export function secondaryAgentControlGroups(groups: readonly AgentControlGroup[]): AgentControlGroup[] {
  const primary = primaryAgentControlGroup(groups)
  return groups.filter((group) => group.id !== primary?.id && group.choices.length > 0)
}

/** The live/preselected view both composer menus read. Running turns and denied writes lock every control. */
export function visibleAgentControlSnapshot(
  snapshot: AcpAgentSessionSnapshotView,
  options: { readonly running: boolean; readonly optionWriteAllowed: boolean },
): AcpAgentSessionSnapshotView {
  return {
    ...snapshot,
    modeWritable: snapshot.modeWritable === true && !options.running && options.optionWriteAllowed,
    editable:
      snapshot.editable &&
      !options.running &&
      options.optionWriteAllowed &&
      (!snapshot.preselection || snapshot.preselectionRevision !== undefined),
  }
}

/** ACP adapters can model the same switch as a boolean or as an On/Off select. */
export function showAgentToggleName(group: AgentControlGroup): boolean {
  return (
    group.choices.some((item) => item.write.kind === 'config' && typeof item.write.value === 'boolean') ||
    (group.choices.length === 2 &&
      group.choices.every(({ label }) =>
        /^(?:on|off|yes|no|enabled|disabled|true|false|开|关|开启|关闭|启用|禁用)$/i.test(label.trim()),
      ))
  )
}

/** Whether a two-choice Agent toggle currently represents its enabled state. */
export function agentToggleOn(group: AgentControlGroup, choice: AgentControlChoice | undefined): boolean {
  const write = choice?.write
  if (write?.kind !== 'config') return false
  if (typeof write.value === 'boolean') return write.value
  const label = choice?.label.trim() ?? ''
  if (/^(?:on|yes|enabled|true|开|开启|启用)$/i.test(label)) return true
  if (/^(?:off|no|disabled|false|关|关闭|禁用)$/i.test(label)) return false
  return choice !== undefined && group.choices.findIndex((item) => item.id === choice.id) > 0
}

/** Recovery can restore only a previously delivered model which this Agent still offers. */
export function lastSuccessfulModelChoice(snapshot: AcpAgentSessionSnapshotView) {
  const model = snapshot.managedModel
  if (!model?.lastSuccessfulModel) return undefined
  const option = snapshot.configOptions?.find(({ id }) => id === model.optionId)
  if (option?.type !== 'select') return undefined
  const choices = option.options.flatMap((entry) => ('value' in entry ? [entry] : entry.options))
  const last = disambiguateModelLabels(choices.map((choice) => ({ ...choice, id: choice.value }))).find(
    ({ id }) => id === model.lastSuccessfulModel,
  )
  if (!last) return undefined
  return {
    id: last.id,
    label: last.name,
    write: { kind: 'config' as const, id: option.id, value: last.id },
    current: model.confirmed === last.id,
    disabled: !snapshot.editable && snapshot.freshness !== 'stale',
    capacityRisk: model.capacityRisks?.find(({ model }) => model === last.id),
  }
}

/** Normalize ACP settings once; native Menu owns selection styling and keyboard navigation. */
export function agentControlMenuGroups(
  snapshot: AcpAgentSessionSnapshotView,
  t: Translate,
  model?: string,
): AgentControlGroup[] {
  const groups: AgentControlGroup[] = []
  // DSH may already show the next model while the bound Agent still reports the previous one.
  const target = model ? acpModelSelection(model) : undefined
  const reported = acpSelectOption(snapshot.configOptions, 'model')
  const switching = target?.kind === 'declared-model' && reported && target.value !== reported.currentValue
  const disabled = !snapshot.editable || (snapshot.freshness !== 'live' && snapshot.preselection !== true)
  const deferredModes = snapshot.modeWritable === true ? teamModeChoices(snapshot) : []
  const disabledFor = (write: AcpAgentSessionOptionWrite) =>
    disabled &&
    !deferredModes.some(
      ({ write: offered }) =>
        offered.kind === write.kind &&
        offered.id === write.id &&
        (offered.kind !== 'config' || (write.kind === 'config' && offered.value === write.value)),
    )
  // configOptions is canonical; legacy modes are only a fallback.
  if (!acpSelectOption(snapshot.configOptions, 'mode') && (snapshot.modes?.length ?? 0) > 0) {
    groups.push({
      kind: 'mode',
      id: 'mode',
      name: t('agentControlMode'),
      current: teamModeLabel(snapshot, t('agentControlDefault')),
      choices: (snapshot.modes ?? []).map((mode) => ({
        id: `mode:${mode.id}`,
        label: mode.name,
        ...(mode.description == null ? {} : { description: mode.description }),
        current: mode.id === (snapshot.pendingModeId ?? snapshot.currentModeId),
        write: { kind: 'mode', id: mode.id },
        disabled: disabledFor({ kind: 'mode', id: mode.id }),
      })),
    })
  }
  for (const option of snapshot.configOptions ?? []) {
    if (switching && normalizeAcpConfigOptionKey(option.category ?? '') === 'model_config') continue
    const kind = acpConfigOptionKind(option)
    if (option.id === snapshot.managedModel?.optionId || kind === 'model' || kind === 'reasoning') continue
    const choices: AgentControlChoice[] =
      option.type === 'boolean'
        ? [false, true].map((value) => ({
            id: `config:${option.id}:${value}`,
            label: t(value ? 'agentControlOn' : 'agentControlOff'),
            current: value === option.currentValue,
            write: { kind: 'config', id: option.id, value },
            disabled,
          }))
        : option.options.flatMap((entry) =>
            ('value' in entry ? [entry] : entry.options).map((value) => ({
              id: `config:${option.id}:${value.value}`,
              label: value.name,
              ...(value.description == null ? {} : { description: value.description }),
              ...('group' in entry ? { group: entry.name } : {}),
              current:
                value.value ===
                (kind === 'mode' ? (snapshot.pendingModeId ?? option.currentValue) : option.currentValue),
              write: { kind: 'config' as const, id: option.id, value: value.value },
              disabled: disabledFor({ kind: 'config', id: option.id, value: value.value }),
            })),
          )
    groups.push({
      kind: kind === 'mode' ? 'mode' : 'config',
      id: `config:${option.id}`,
      name: option.name,
      current: choices.find((choice) => choice.current)?.label ?? String(option.currentValue),
      ...(option.description == null ? {} : { description: option.description }),
      choices,
    })
  }
  return groups.map((group) => {
    if (group.kind !== 'mode' && !permissionGroup(group)) return localizeKnownAgentOption(group, t)
    const presets = group.choices.map((choice) => nativePermissionPresetOf(permissionRawValue(choice)))
    const counts = new Map<NativePermissionPreset, number>()
    for (const preset of presets) {
      if (preset !== undefined) counts.set(preset, (counts.get(preset) ?? 0) + 1)
    }
    const separateFullAccess = presets.includes('danger-full-access')
    const choices: AgentControlChoice[] = group.choices.map((choice, index) => {
      const preset = presets[index]
      if (preset === undefined || counts.get(preset) !== 1) return choice
      const text = nativePermissionPresetText(preset, separateFullAccess, t)
      return {
        id: choice.id,
        label: text.label,
        description: text.description,
        ...(choice.group === undefined ? {} : { group: choice.group }),
        current: choice.current,
        write: choice.write,
        disabled: choice.disabled,
      }
    })
    return {
      ...group,
      name: /^(?:mode|session mode|permissions?|permission mode|approval mode)$/i.test(group.name.trim())
        ? t('agentControlMode')
        : group.name,
      current: choices.find((choice) => choice.current)?.label ?? group.current,
      choices,
    }
  })
}

type KnownAgentOption =
  'sandbox' | 'multitask' | 'delegate' | 'context_window' | 'fast' | 'speed' | 'collaboration_mode'

const knownAgentOptionNames: Record<KnownAgentOption, AcpLocaleKey> = {
  sandbox: 'agentOptionSandbox',
  multitask: 'agentOptionMultitask',
  delegate: 'agentOptionDelegate',
  context_window: 'agentOptionContextWindow',
  fast: 'agentOptionFastMode',
  speed: 'agentOptionSpeed',
  collaboration_mode: 'agentOptionCollaborationMode',
}

const knownAgentOptionDescriptions: Partial<Record<KnownAgentOption, AcpLocaleKey>> = {
  sandbox: 'agentOptionSandboxDescription',
  multitask: 'agentOptionMultitaskDescription',
  delegate: 'agentOptionDelegateDescription',
}

function knownAgentOption(id: string): KnownAgentOption | undefined {
  const key = normalizeAcpConfigOptionKey(id)
  // CodeBuddy prefixes some settings with its own vendor namespace.
  switch (key.slice(key.lastIndexOf('/') + 1)) {
    case 'sandbox':
      return 'sandbox'
    case 'multitask':
      return 'multitask'
    case 'delegate':
      return 'delegate'
    case 'context_window':
      return 'context_window'
    case 'fast':
    case 'fast_mode':
      return 'fast'
    case 'speed':
      return 'speed'
    case 'collaboration_mode':
      return 'collaboration_mode'
    default:
      return undefined
  }
}

function localizedKnownAgentOptionChoice(
  key: KnownAgentOption,
  choice: AgentControlChoice,
  t: Translate,
): AgentControlChoice {
  const write = choice.write
  if (write.kind !== 'config') return choice
  const value = typeof write.value === 'string' ? write.value.trim().toLowerCase() : write.value
  if (key === 'sandbox') {
    const sandboxed =
      value === true || value === 'true' ? true : value === false || value === 'false' ? false : undefined
    if (sandboxed !== undefined)
      return {
        ...choice,
        label: t(sandboxed ? 'agentOptionSandboxEnabled' : 'agentOptionSandboxDisabled'),
        description: t(sandboxed ? 'agentOptionSandboxEnabledDescription' : 'agentOptionSandboxDisabledDescription'),
      }
  }
  if (key === 'speed' && typeof value === 'string') {
    if (value === 'standard') return { ...choice, label: t('agentOptionSpeedStandard') }
    if (value === 'fast') return { ...choice, label: t('agentOptionSpeedFast') }
  }
  return choice
}

/** Localize known adapter-reported settings while unknown Agent options keep their own copy. */
function localizeKnownAgentOption(group: AgentControlGroup, t: Translate): AgentControlGroup {
  const key = knownAgentOption(group.id.startsWith('config:') ? group.id.slice('config:'.length) : group.id)
  if (key === undefined) return group
  const choices = group.choices.map((choice) => localizedKnownAgentOptionChoice(key, choice, t))
  const descriptionKey = knownAgentOptionDescriptions[key]
  const description = descriptionKey === undefined ? group.description : t(descriptionKey)
  return {
    ...group,
    name: t(knownAgentOptionNames[key]),
    ...(description == null ? {} : { description }),
    current: choices.find((choice) => choice.current)?.label ?? group.current,
    choices,
  }
}

export function agentControlLabel(snapshot: AcpAgentSessionSnapshotView, t: Translate): string {
  const raw = teamModeLabel(snapshot, t('agentControlDefault'))
  const choices = teamModeChoices(snapshot)
  const selected =
    (snapshot.pendingModeId === undefined || snapshot.pendingModeId === null
      ? undefined
      : choices.find((choice) => choice.id === snapshot.pendingModeId)) ?? choices.find((choice) => choice.current)
  const modeOption = acpSelectOption(snapshot.configOptions, 'mode')
  const currentId =
    selected?.id ??
    (modeOption !== undefined && modeOption.currentValue !== ''
      ? modeOption.currentValue
      : (snapshot.currentModeId ?? undefined))
  const preset = nativePermissionPresetOf(currentId)
  const count =
    preset === undefined ? 0 : choices.filter((choice) => nativePermissionPresetOf(choice.id) === preset).length
  const separateFullAccess =
    preset !== undefined && choices.some((choice) => nativePermissionPresetOf(choice.id) === 'danger-full-access')
  const label =
    preset !== undefined && count === 1 ? nativePermissionPresetText(preset, separateFullAccess, t).label : raw
  return `${t('agentControlTitle')} · ${label}`
}

/** Compact ACP token counts without falling back to an unqualified raw count. */
export function formatContextTokenCount(value: number): string {
  const unit = value >= 1_000_000 ? 'm' : 'k'
  const divisor = unit === 'm' ? 1_000_000 : 1_000
  const scaled = value / divisor
  // Match the host's compact context figures for ordinary K/M values while
  // retaining enough precision below 1k to avoid displaying a non-zero count
  // as zero. The raw count determines the unit, so rounding never promotes it.
  const fractionDigits = scaled < 1 ? 3 : scaled < 100 ? 1 : 0
  const factor = 10 ** fractionDigits
  return `${String(Math.round(scaled * factor) / factor)}${unit}`
}

export function agentControlFooter(
  snapshot: AcpAgentSessionSnapshotView,
  t: Translate,
): readonly { readonly type: 'label'; readonly id: string; readonly text: string }[] {
  const footer: { readonly type: 'label'; readonly id: string; readonly text: string }[] = []
  if (snapshot.freshness === 'stale' && snapshot.preselection !== true)
    footer.push({ type: 'label', id: 'stale', text: t('agentStateStale') })
  return footer
}

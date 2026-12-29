/**
 * Host-side permission inheritance and DSH-to-ACP mode equivalence.
 *
 * This module only talks to the optional `permissionPresets` service through a
 * structural interface: it adds no npm dependency and stays usable from Host
 * compositions that do not mount the service.
 */

/** Minimal context surface needed to read the optional permission service. */
export interface PermissionServiceHost {
  get?(name: never, strict?: boolean): unknown
}

/** Effective permission facts of one live session. */
export interface SessionPermissionIntent {
  readonly preset: string | null
  readonly sandbox: string | null
  readonly approval: string | null
}

/** Outcome of copying a source session's permission mode to a target session. */
export interface SessionPermissionCopyResult {
  readonly changed: boolean
  readonly full: boolean
}

/** One option of `teamModeChoices(snapshot)`; only the fields used for mapping are named. */
export interface AcpModeChoiceLike {
  readonly id: string
  readonly current?: boolean
  readonly write: {
    readonly kind: 'config' | 'mode'
    readonly id: string
    readonly value?: string | boolean
  }
}

/** DSH preset name or the structured intent returned by {@link readSessionPermissionIntent}. */
export type AcpModeIntentInput =
  | string
  | {
      readonly preset?: string | null | undefined
      readonly sandbox?: string | null | undefined
      readonly approval?: string | null | undefined
    }
  | null
  | undefined

const SANDBOX_MODES = new Set(['read-only', 'workspace-write', 'danger-full-access'])
const APPROVAL_POLICIES = new Set(['ask', 'never'])

interface EventLike {
  readonly type?: unknown
  readonly data?: { readonly preset?: unknown; readonly mode?: unknown; readonly policy?: unknown } | undefined
}

interface EventSessionLike {
  readEvents?: () => Promise<readonly EventLike[]> | readonly EventLike[]
  snapshotEvents?: () => readonly EventLike[]
  ownEvents?: () => readonly EventLike[]
  events?: readonly EventLike[]
  append?: (type: string, data: unknown) => unknown
}

function syncEventsOf(session: unknown): readonly EventLike[] | undefined {
  if (session === undefined || session === null || typeof session !== 'object') return []
  const source = session as EventSessionLike
  try {
    for (const read of [source.snapshotEvents, source.ownEvents]) {
      if (typeof read !== 'function') continue
      const events = read.call(source)
      if (Array.isArray(events)) return events
    }
    if (Array.isArray(source.events)) return source.events
  } catch {
    return undefined
  }
  return undefined
}

interface PermissionPresetsLike {
  readonly names?: readonly string[]
  current?(session: unknown): unknown
  set?(session: unknown, preset: string): unknown
}

interface PermissionKnobs {
  readonly preset: string | null
  readonly sandbox: string | null
  readonly approval: string | null
}

const EMPTY_KNOBS: PermissionKnobs = { preset: null, sandbox: null, approval: null }

function permissionPresetsOf(ctx: PermissionServiceHost | undefined): PermissionPresetsLike | undefined {
  if (ctx === undefined || ctx === null || typeof ctx.get !== 'function') return undefined
  try {
    const service = ctx.get('permissionPresets' as never)
    return service && typeof service === 'object' ? (service as PermissionPresetsLike) : undefined
  } catch {
    return undefined
  }
}

async function eventsOf(session: unknown): Promise<readonly EventLike[]> {
  if (session === undefined || session === null || typeof session !== 'object') return []
  const source = session as EventSessionLike
  try {
    if (typeof source.readEvents === 'function') {
      const events = await source.readEvents()
      if (Array.isArray(events)) return events
    }
  } catch {
    /* fall through to the synchronous snapshots */
  }
  try {
    for (const read of [source.snapshotEvents, source.ownEvents]) {
      if (typeof read !== 'function') continue
      const events = read.call(source)
      if (Array.isArray(events)) return events
    }
    if (Array.isArray(source.events)) return source.events
  } catch {
    /* an unreadable log copies nothing */
  }
  return []
}

function knobsFromEvents(events: readonly EventLike[]): PermissionKnobs {
  let preset: string | null = null
  let sandbox: string | null = null
  let approval: string | null = null
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    if (event.type === 'permission/preset' && typeof event.data?.preset === 'string' && event.data.preset.length > 0) {
      preset = event.data.preset
    } else if (event.type === 'sandbox/mode' && typeof event.data?.mode === 'string' && SANDBOX_MODES.has(event.data.mode)) {
      sandbox = event.data.mode
    } else if (
      event.type === 'approval/policy' &&
      typeof event.data?.policy === 'string' &&
      APPROVAL_POLICIES.has(event.data.policy)
    ) {
      approval = event.data.policy
    }
  }
  return { preset, sandbox, approval }
}

async function knobsOf(session: unknown): Promise<PermissionKnobs> {
  return knobsFromEvents(await eventsOf(session))
}

function intentFromEvents(
  ctx: PermissionServiceHost | undefined,
  session: unknown,
  knobs: PermissionKnobs,
): SessionPermissionIntent {
  let preset: string | null = knobs.preset
  const presets = permissionPresetsOf(ctx)
  if (presets !== undefined && typeof presets.current === 'function') {
    try {
      const value = presets.current(session)
      if (typeof value === 'string' && value.length > 0) preset = value
    } catch {
      /* retain the event-derived preset */
    }
  }
  return { preset, sandbox: knobs.sandbox, approval: knobs.approval }
}

/**
 * Read one live session's effective permission intent for ACP mode mapping.
 * Synchronous when the session exposes its event snapshot synchronously (the
 * normal DSH Session shape); otherwise awaits `readEvents`. Never throws: an
 * absent service or unreadable session yields null fields.
 */
export function readSessionPermissionIntent(
  ctx: PermissionServiceHost | undefined,
  session: unknown,
): SessionPermissionIntent | Promise<SessionPermissionIntent> {
  if (session === undefined || session === null || typeof session !== 'object') {
    return { preset: null, sandbox: null, approval: null }
  }
  const snapshot = syncEventsOf(session)
  if (snapshot !== undefined) return intentFromEvents(ctx, session, knobsFromEvents(snapshot))
  return (async () => {
    let knobs = EMPTY_KNOBS
    try {
      knobs = await knobsOf(session)
    } catch {
      knobs = EMPTY_KNOBS
    }
    return intentFromEvents(ctx, session, knobs)
  })()
}

/**
 * Immediately copy the source session's effective permission mode to a target
 * session. Named presets use `permissionPresets.set` when the target differs;
 * a custom mixture copies the differing `sandbox/mode` and `approval/policy`
 * events. Failures are contained so session creation never fails because of
 * permission inheritance.
 */
export async function copySessionPermissionMode(
  ctx: PermissionServiceHost | undefined,
  sourceSession: unknown,
  targetSession: unknown,
): Promise<SessionPermissionCopyResult> {
  if (
    sourceSession === undefined ||
    sourceSession === null ||
    targetSession === undefined ||
    targetSession === null
  ) {
    return { changed: false, full: false }
  }
  try {
    const presets = permissionPresetsOf(ctx)
    let sourcePreset: string | null = null
    if (presets !== undefined && typeof presets.current === 'function') {
      try {
        const value = presets.current(sourceSession)
        if (typeof value === 'string' && value.length > 0) sourcePreset = value
      } catch {
        sourcePreset = null
      }
    }
    if (
      sourcePreset !== null &&
      sourcePreset !== 'custom' &&
      presets !== undefined &&
      typeof presets.set === 'function' &&
      Array.isArray(presets.names) &&
      presets.names.includes(sourcePreset)
    ) {
      let targetPreset: string | null = null
      try {
        const value = presets.current?.(targetSession)
        if (typeof value === 'string' && value.length > 0) targetPreset = value
      } catch {
        targetPreset = null
      }
      if (targetPreset === sourcePreset) {
        return { changed: false, full: sourcePreset === 'danger-full-access' }
      }
      try {
        presets.set(targetSession, sourcePreset)
        return { changed: true, full: sourcePreset === 'danger-full-access' }
      } catch {
        /* fall through to the knob-by-knob copy */
      }
    }
    const source = await knobsOf(sourceSession)
    if (source.sandbox === null && source.approval === null) return { changed: false, full: false }
    const target = await knobsOf(targetSession)
    const append = (targetSession as EventSessionLike).append
    let changed = false
    if (source.sandbox !== null && source.sandbox !== target.sandbox) {
      if (typeof append !== 'function') return { changed: false, full: false }
      append.call(targetSession, 'sandbox/mode', { mode: source.sandbox })
      changed = true
    }
    if (source.approval !== null && source.approval !== target.approval) {
      if (typeof append !== 'function') return { changed: false, full: false }
      append.call(targetSession, 'approval/policy', { policy: source.approval })
      changed = true
    }
    const sandbox = source.sandbox ?? target.sandbox
    const approval = source.approval ?? target.approval
    return { changed, full: sandbox === 'danger-full-access' && approval === 'never' }
  } catch {
    return { changed: false, full: false }
  }
}

function normalizeModeChoiceId(id: unknown): string {
  return typeof id === 'string' ? id.trim().toLowerCase().replace(/[\s_-]+/g, '') : ''
}

type ModeClass = 'full' | 'auto' | 'read-only' | 'default'

const MODE_PRIORITIES: Readonly<Record<ModeClass, readonly (readonly string[])[]>> = {
  full: [['bypasspermissions', 'bypass', 'yolo', 'dontask', 'fullaccess', 'unrestricted'], ['default', 'standard']],
  auto: [['auto', 'autoapprove'], ['default', 'standard']],
  'read-only': [['plan', 'readonly'], ['default', 'standard']],
  default: [['default', 'standard']],
}

function classifyModeIntent(intent: AcpModeIntentInput): ModeClass | undefined {
  let preset = ''
  let sandbox = ''
  let approval = ''
  if (typeof intent === 'string') {
    preset = intent.trim().toLowerCase()
  } else if (intent !== null && intent !== undefined && typeof intent === 'object') {
    preset = typeof intent.preset === 'string' ? intent.preset.trim().toLowerCase() : ''
    sandbox = typeof intent.sandbox === 'string' ? intent.sandbox.trim().toLowerCase() : ''
    approval = typeof intent.approval === 'string' ? intent.approval.trim().toLowerCase() : ''
  }
  if (preset.length === 0 && sandbox.length === 0 && approval.length === 0) return undefined
  const compactPreset = preset.replace(/[\s_-]+/g, '')
  if (preset === 'danger-full-access' || compactPreset === 'dangerfullaccess') return 'full'
  if (preset === 'auto' || compactPreset === 'auto') return 'auto'
  if (preset === 'read-only' || compactPreset === 'readonly') return 'read-only'
  if (preset === 'workspace-write' || compactPreset === 'workspacewrite') return 'default'
  if (sandbox === 'danger-full-access' && approval === 'never') return 'full'
  if (sandbox === 'danger-full-access' && approval === 'ask') return 'auto'
  if (sandbox === 'read-only') return 'read-only'
  return 'default'
}

/**
 * Pick the ACP mode option equivalent to a DSH permission intent, preferring a
 * peer permission mode and otherwise falling back to `default`/`standard`.
 * Returns `undefined` when the chosen option is already current or no option
 * matches, so callers never issue a redundant RPC.
 */
export function resolveAcpEquivalentMode<Choice extends AcpModeChoiceLike>(
  intent: AcpModeIntentInput,
  choices: readonly Choice[] | null | undefined,
): Choice | undefined {
  if (!Array.isArray(choices) || choices.length === 0) return undefined
  const modeClass = classifyModeIntent(intent)
  if (modeClass === undefined) return undefined
  const normalized = choices
    .map((choice) => ({ choice, key: normalizeModeChoiceId(choice?.id) }))
    .filter((entry) => entry.key.length > 0)
  let selected: Choice | undefined
  for (const group of MODE_PRIORITIES[modeClass]) {
    for (const candidate of group) {
      const hit = normalized.find((entry) => entry.key === candidate)
      if (hit !== undefined) {
        selected = hit.choice
        break
      }
    }
    if (selected !== undefined) break
  }
  if (selected === undefined || selected.current === true) return undefined
  return selected
}

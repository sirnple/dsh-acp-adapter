/** Durable DSH-owned session controls. Native Agent state is never authoritative for these values. */
const DESIRED_CONFIG_IDENTIFIER_MAX = 512 as const

export interface AcpDesiredConfigValue {
  readonly id: string
  readonly value: string | boolean
}

/** One DSH Session's desired ACP controls, independent of transient native process identity. */
export interface AcpDesiredConfig {
  readonly profileId: string
  readonly revision: number
  readonly values: readonly AcpDesiredConfigValue[]
  readonly legacyModeId?: string
}

/** Merge-only updates; omitted fields preserve earlier choices. */
export interface AcpDesiredConfigPatch {
  readonly profileId: string
  readonly values?: readonly AcpDesiredConfigValue[]
  readonly legacyModeId?: string
}

export const ACP_DESIRED_CONFIG_VALUE_LIMIT = 128 as const

function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= DESIRED_CONFIG_IDENTIFIER_MAX &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  )
}

function configurationString(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length <= DESIRED_CONFIG_IDENTIFIER_MAX && !/[\u0000-\u001f\u007f]/u.test(value)
  )
}

/** Keep protocol identifiers exact; never coerce values or normalize casing. */
export function normalizeDesiredConfigPatch(patch: AcpDesiredConfigPatch): AcpDesiredConfigPatch {
  if (!identifier(patch.profileId)) throw new TypeError('Invalid desired ACP profile identifier')
  const values = new Map<string, AcpDesiredConfigValue>()
  for (const entry of patch.values ?? []) {
    if (!identifier(entry.id) || (typeof entry.value !== 'string' && typeof entry.value !== 'boolean'))
      throw new TypeError('Invalid desired ACP configuration value')
    if (typeof entry.value === 'string' && !configurationString(entry.value))
      throw new TypeError('Invalid desired ACP configuration value')
    values.set(entry.id, { id: entry.id, value: entry.value })
  }
  if (values.size > ACP_DESIRED_CONFIG_VALUE_LIMIT) throw new TypeError('Too many desired ACP configuration values')
  if (patch.legacyModeId !== undefined && !identifier(patch.legacyModeId))
    throw new TypeError('Invalid desired legacy ACP mode')
  return {
    profileId: patch.profileId,
    ...(values.size === 0 ? {} : { values: [...values.values()] }),
    ...(patch.legacyModeId === undefined ? {} : { legacyModeId: patch.legacyModeId }),
  }
}

export function mergeDesiredConfig(
  current: AcpDesiredConfig | undefined,
  patch: AcpDesiredConfigPatch,
): AcpDesiredConfig {
  const normalized = normalizeDesiredConfigPatch(patch)
  const sameProfile = current?.profileId === normalized.profileId
  const values = new Map<string, AcpDesiredConfigValue>(
    sameProfile ? current.values.map((entry) => [entry.id, entry]) : [],
  )
  for (const entry of normalized.values ?? []) values.set(entry.id, entry)
  if (values.size > ACP_DESIRED_CONFIG_VALUE_LIMIT) throw new TypeError('Too many desired ACP configuration values')
  const legacyModeId = normalized.legacyModeId ?? (sameProfile ? current.legacyModeId : undefined)
  return {
    profileId: normalized.profileId,
    revision: (sameProfile ? current.revision : 0) + 1,
    values: [...values.values()],
    ...(legacyModeId === undefined ? {} : { legacyModeId }),
  }
}

export function desiredConfigFromJson(raw: unknown): AcpDesiredConfig | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const value = raw as Record<string, unknown>
  if (!identifier(value['profileId']) || !Number.isSafeInteger(value['revision']) || (value['revision'] as number) < 1)
    return undefined
  const rawValues = value['values']
  if (!Array.isArray(rawValues) || rawValues.length > ACP_DESIRED_CONFIG_VALUE_LIMIT) return undefined
  const ids = new Set<string>()
  const values: AcpDesiredConfigValue[] = []
  for (const candidate of rawValues) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) return undefined
    const entry = candidate as Record<string, unknown>
    if (
      !identifier(entry['id']) ||
      ids.has(entry['id']) ||
      (typeof entry['value'] !== 'string' && typeof entry['value'] !== 'boolean') ||
      (typeof entry['value'] === 'string' && !configurationString(entry['value']))
    )
      return undefined
    ids.add(entry['id'])
    values.push({ id: entry['id'], value: entry['value'] as string | boolean })
  }
  const legacyModeId = value['legacyModeId']
  if (legacyModeId !== undefined && !identifier(legacyModeId)) return undefined
  return {
    profileId: value['profileId'],
    revision: value['revision'] as number,
    values,
    ...(legacyModeId === undefined ? {} : { legacyModeId }),
  }
}

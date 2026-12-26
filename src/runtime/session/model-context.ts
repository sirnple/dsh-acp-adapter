/**
 * Read Grok ACP's optional model metadata attached to session/new and
 * session/resume responses. `models` is outside the published ACP response
 * type, so every field is validated before its values reach DSH model info.
 */
export interface AcpNativeModelContexts {
  readonly currentModelId?: string
  readonly windows: ReadonlyMap<string, number>
}

const IDENTIFIER_MAX = 512
const MODEL_LIMIT = 256
const WINDOW_MAX = 100_000_000

export function readNativeModelContexts(value: unknown): AcpNativeModelContexts | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const models = value as Record<string, unknown>
  const current = modelId(models['currentModelId'])
  const windows = new Map<string, number>()
  const entries = models['availableModels']
  if (Array.isArray(entries)) {
    for (const entry of entries.slice(0, MODEL_LIMIT)) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
      const model = entry as Record<string, unknown>
      const id = modelId(model['modelId'])
      const meta = model['_meta']
      if (id === undefined || meta === null || typeof meta !== 'object' || Array.isArray(meta)) continue
      const total = (meta as Record<string, unknown>)['totalContextTokens']
      if (typeof total !== 'number' || !Number.isSafeInteger(total) || total <= 0 || total > WINDOW_MAX) continue
      windows.set(id, total)
    }
  }
  return current === undefined && windows.size === 0
    ? undefined
    : { ...(current === undefined ? {} : { currentModelId: current }), windows }
}

function modelId(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= IDENTIFIER_MAX &&
    value.trim() === value &&
    !/[\u0000-\u001f\u007f]/u.test(value)
    ? value
    : undefined
}

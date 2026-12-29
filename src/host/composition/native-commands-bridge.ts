/**
 * Bridge ACP Agent native slash commands into the DSH command registry at the
 * agent's own scope. Each active ACP runtime owns one batch of registrations;
 * a new directory, runtime release, or adapter close releases the old batch.
 */
import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage, type ContentBlock } from '@deepseek-ai/dsh-llm'

/** One native command as announced by the connected ACP session. */
export interface NativeCommandEntryLike {
  readonly name?: unknown
  readonly description?: unknown
  readonly inputHint?: unknown
}

/** Whole-list native command directory from `runtime.nativeCommands`. */
export interface NativeCommandDirectoryLike {
  readonly connectionId?: unknown
  readonly commands?: unknown
}

interface AgentLike {
  readonly ctx?: unknown
  followup?(message: unknown): unknown
}

interface CommandsServiceLike {
  register?(definition: NativeCommandDefinition): unknown
  find?(agent: unknown, name: string): unknown
}

interface NativeCommandInvocationLike {
  readonly agent: { followup(message: unknown): unknown }
  readonly rawInput: string
  readonly attachments: readonly unknown[]
}

interface NativeCommandDefinition {
  readonly name: string
  readonly description: string
  readonly input?: { readonly hint: string; readonly attachments: true }
  readonly handler: (invocation: NativeCommandInvocationLike) => { readonly kind: 'success' }
}

interface HostRootLike {
  get?(name: string, strict?: boolean): unknown
}

interface SessionRecord {
  readonly signature: string
  readonly agent: AgentLike
  readonly commands: CommandsServiceLike
  dispose(): void
}

/** DSH reserved and client-contributed command names the bridge must never shadow. */
export const RESERVED_NATIVE_COMMAND_NAMES: ReadonlySet<string> = new Set([
  'file',
  'goal',
  'plan',
  'feedback',
  'compact',
  'permission',
  'model',
  'export',
])

/** The only command names accepted by the DSH command registry. */
export const NATIVE_COMMAND_NAME_PATTERN = /^[a-z][a-z0-9_-]*$/u

function normalizeNativeCommandName(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (trimmed.length === 0) return ''
  return trimmed.startsWith('/') ? trimmed.replace(/^\/+/, '') : trimmed
}

function directorySignature(directory: NativeCommandDirectoryLike): string {
  const entries = Array.isArray(directory.commands) ? directory.commands : []
  const rows = entries.map((entry) => {
    const item = entry && typeof entry === 'object' ? (entry as NativeCommandEntryLike) : {}
    return [item.name ?? null, item.description ?? null, item.inputHint ?? null]
  })
  return `${typeof directory.connectionId === 'string' ? directory.connectionId : ''}\u0000${JSON.stringify(rows)}`
}

/**
 * Owns the per-session native command registrations for one ACP profile
 * adapter. All methods are synchronous, idempotent and never throw.
 */
export class NativeCommandsBridge {
  private readonly sessions = new Map<string, SessionRecord>()
  private disposed = false

  constructor(
    private readonly hostRoot?: Context,
    private readonly log?: (message: string) => void,
  ) {}

  /**
   * Replace the registered batch for one DSH session with the runtime's current
   * native command directory. Passing `undefined` clears the batch.
   */
  sync(sessionId: string, profileId: string, directory: NativeCommandDirectoryLike | undefined): void {
    if (this.disposed) return
    try {
      const commands = Array.isArray(directory?.commands)
        ? (directory!.commands as readonly NativeCommandEntryLike[])
        : []
      if (commands.length === 0) {
        this.clear(sessionId)
        return
      }
      const agent = this.agentOf(sessionId)
      if (agent === undefined) {
        this.clear(sessionId)
        return
      }
      const service = this.commandsOf(agent)
      if (service === undefined || typeof service.register !== 'function') {
        this.clear(sessionId)
        return
      }
      const signature = directorySignature(directory!)
      const previous = this.sessions.get(sessionId)
      if (
        previous !== undefined &&
        previous.signature === signature &&
        previous.agent === agent &&
        previous.commands === service
      ) {
        return
      }
      // Release our previous batch before conflict checks so the bridge never
      // mistakes its own registrations for pre-existing global commands.
      this.clear(sessionId)
      const disposers: (() => void)[] = []
      const seen = new Set<string>()
      for (const entry of commands) {
        if (entry === undefined || entry === null || typeof entry !== 'object') continue
        const name = normalizeNativeCommandName(entry.name)
        if (name.length === 0 || !NATIVE_COMMAND_NAME_PATTERN.test(name)) continue
        if (RESERVED_NATIVE_COMMAND_NAMES.has(name) || seen.has(name)) continue
        seen.add(name)
        try {
          let existing: unknown
          try {
            existing = typeof service.find === 'function' ? service.find(agent, name) : undefined
          } catch {
            continue
          }
          if (existing !== undefined) continue
          const rawDescription = typeof entry.description === 'string' ? entry.description.trim() : ''
          const description = rawDescription.length > 0 ? rawDescription : `/${name}`
          const hint = typeof entry.inputHint === 'string' ? entry.inputHint.trim() : ''
          const definition: NativeCommandDefinition = {
            name,
            description,
            ...(hint.length > 0 ? { input: { hint, attachments: true as const } } : {}),
            handler: (invocation) => {
              const line = `/${name}${typeof invocation.rawInput === 'string' ? invocation.rawInput : ''}`
              const attachments = Array.isArray(invocation.attachments)
                ? (invocation.attachments as readonly ContentBlock[])
                : []
              invocation.agent.followup(
                createUserMessage({
                  content: [...attachments, { type: 'text', text: line }],
                  source: { kind: 'user' },
                }),
              )
              return { kind: 'success' }
            },
          }
          const dispose = service.register(definition)
          if (typeof dispose === 'function') disposers.push(dispose as () => void)
        } catch (error) {
          this.warn(`ACP native command "${name}" was not registered for ${profileId}: ${String(error)}`)
        }
      }
      if (disposers.length === 0) return
      this.sessions.set(sessionId, {
        signature,
        agent,
        commands: service,
        dispose: () => {
          for (const dispose of disposers.reverse()) {
            try {
              dispose()
            } catch {
              /* a disposed scope may already have released its layer */
            }
          }
        },
      })
    } catch (error) {
      this.warn(`ACP native command bridge sync failed for ${profileId}: ${String(error)}`)
    }
  }

  /** Release the registered batch for one session without touching other sessions. */
  clear(sessionId: string): void {
    const record = this.sessions.get(sessionId)
    if (record === undefined) return
    this.sessions.delete(sessionId)
    try {
      record.dispose()
    } catch {
      /* disposal is best effort */
    }
  }

  /** Release every session's registrations; the adapter is closing. */
  dispose(): void {
    this.disposed = true
    for (const sessionId of [...this.sessions.keys()]) this.clear(sessionId)
  }

  private agentOf(sessionId: string): AgentLike | undefined {
    try {
      const root = this.hostRoot as unknown as HostRootLike | undefined
      const agents = root?.get?.('agents', false) as { get?(id: string): unknown } | undefined
      const agent = agents?.get?.(sessionId) as AgentLike | undefined
      return agent && typeof agent === 'object' && typeof agent.followup === 'function' ? agent : undefined
    } catch {
      return undefined
    }
  }

  private commandsOf(agent: AgentLike): CommandsServiceLike | undefined {
    try {
      const context = agent.ctx as { get?(name: string, strict?: boolean): unknown } | undefined
      const service = context?.get?.('commands', false)
      return service && typeof service === 'object' ? (service as CommandsServiceLike) : undefined
    } catch {
      return undefined
    }
  }

  private warn(message: string): void {
    try {
      this.log?.(message)
    } catch {
      /* logging must never affect command registration */
    }
  }
}

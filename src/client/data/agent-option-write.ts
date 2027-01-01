import type { AcpAgentSessionOptionWrite, AcpAgentSessionSnapshotView } from '../../contract/remote.ts'
import type { AcpRemoteLike } from './acp-remote.ts'
import { beginFirstTurnIntent, finishFirstTurnIntent, firstTurnWriteTimeoutMs } from './first-turn-intent.ts'

export type AgentOptionRemote = Pick<AcpRemoteLike, 'setAgentSessionOption' | 'clearAgentPreselection'>

export interface AgentOptionWriteInput {
  readonly remote: AgentOptionRemote
  readonly snapshot: AcpAgentSessionSnapshotView
  readonly sessionId: string
  readonly provider: string
  readonly intentKey: string | undefined
  /** Null clears the first-turn preselection instead of writing a value. */
  readonly write: AcpAgentSessionOptionWrite | null
  readonly abort: AbortController
}

export interface AgentOptionWriteOutcome {
  readonly ok: boolean
  readonly detail?: string
  /** The view or its timeout aborted the write; a late settlement is not user-visible feedback. */
  readonly aborted: boolean
}

/** Write one ACP option with the same first-turn confirmation contract as the permission control. */
export async function writeAgentOption(input: AgentOptionWriteInput): Promise<AgentOptionWriteOutcome> {
  const { remote, snapshot, sessionId, provider, intentKey, write, abort } = input
  const revision = snapshot.preselectionRevision
  const target = snapshot.preselection
    ? { sessionId, provider, ...(revision === undefined ? {} : { preselectionRevision: revision }) }
    : sessionId
  const token = intentKey && revision !== undefined ? beginFirstTurnIntent(intentKey, revision, write) : undefined
  const timer = token ? setTimeout(() => abort.abort(), firstTurnWriteTimeoutMs) : undefined
  try {
    const action = (): Promise<{ ok: true } | { ok: false; error: { message: string } }> =>
      write === null
        ? remote.clearAgentPreselection(target as { sessionId: string; provider: string }, abort.signal)
        : remote.setAgentSessionOption(target, write, abort.signal)
    const pending = action()
    const result = token
      ? await Promise.race([
          pending,
          new Promise<never>((_, reject) =>
            abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true }),
          ),
        ])
      : await pending
    if (!result.ok) return { ok: false, detail: result.error.message, aborted: abort.signal.aborted }
    if (token && intentKey) finishFirstTurnIntent(intentKey, token)
    return { ok: true, aborted: false }
  } catch (reason) {
    return {
      ok: false,
      detail: reason instanceof Error ? reason.message : String(reason),
      aborted: abort.signal.aborted,
    }
  } finally {
    clearTimeout(timer)
  }
}

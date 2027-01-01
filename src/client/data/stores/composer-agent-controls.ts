import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { AcpAgentSessionSnapshotView } from '../../../contract/remote.ts'

/** The one composer stream publishes here; every Agent settings surface reads this snapshot. */
export interface AcpAgentControlsSource {
  readonly snapshot: AcpAgentSessionSnapshotView | null | undefined
  readonly sessionId: string | undefined
  /** The composer's selected ACP provider, e.g. `acp-codex`. */
  readonly provider: string | undefined
  /** Tab-scoped first-turn confirmation key, owned by the composer document. */
  readonly intentKey: string | undefined
}

export interface AcpAgentControlsState extends AcpAgentControlsSource {
  /** Root model-menu row selected for the `acp-agent-options` detail pane. */
  readonly paneOptionId: string | null
}

const emptySource: AcpAgentControlsSource = {
  snapshot: undefined,
  sessionId: undefined,
  provider: undefined,
  intentKey: undefined,
}

export interface AcpComposerAgentControls {
  readonly store: SnapshotStore<AcpAgentControlsState>
  /** Only publishers with a mounted composer control may write the shared snapshot. */
  publish(owner: object, source: AcpAgentControlsSource): void
  withdraw(owner: object): void
  selectPaneOption(paneOptionId: string | null): void
}

export function createComposerAgentControls(): AcpComposerAgentControls {
  const mounted = new Map<object, AcpAgentControlsSource>()
  const store = createSnapshotStore<AcpAgentControlsState>({ ...emptySource, paneOptionId: null })
  const sync = (): void => {
    const active = Array.from(mounted.values()).at(-1) ?? emptySource
    const current = store.getSnapshot()
    if (
      current.snapshot === active.snapshot &&
      current.sessionId === active.sessionId &&
      current.provider === active.provider &&
      current.intentKey === active.intentKey
    )
      return
    store.set({ ...active, paneOptionId: current.paneOptionId })
  }
  return {
    store,
    publish(owner, source) {
      mounted.set(owner, source)
      sync()
    },
    withdraw(owner) {
      if (!mounted.delete(owner)) return
      sync()
    },
    selectPaneOption(paneOptionId) {
      const current = store.getSnapshot()
      if (current.paneOptionId === paneOptionId) return
      store.set({ ...current, paneOptionId })
    },
  }
}

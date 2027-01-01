import { createElement as h, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { RemoteStreamFactory } from '@deepseek-ai/dsh-api-gateway/client'
import type { SnapshotSelectorHook } from '@deepseek-ai/dsh-client-store'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AcpSessionApprovalReviewView } from '../../contract/remote.ts'
import type { AcpRemoteLike } from '../data/acp-remote.ts'
import type { AcpUiFeedback } from '../data/feedback.ts'
import type { AcpScopeSnapshot } from '../data/logic.ts'
import type { ManagedAcpRouteCatalog, UseRouteOwnership } from '../data/managed-routes.ts'
import { MountedAcpAgentControl } from './AcpAgentControl.ts'
import type { ComposerDefaults } from '../coordinator/composer-catalog.ts'
import type { EntryProps } from './native-tool-renderer.ts'
import type { SessionAccessSource } from './session-action-access.ts'
import type { AcpComposerAgentControls } from '../data/stores/composer-agent-controls.ts'

export interface AcpSettingsSource {
  subscribe(changed: () => void): () => void
  getSnapshot(): AcpScopeSnapshot
}

/** Bind the renderer-owned stores to stable selector hooks for the permission slot. */
export function createAcpHookBindings(
  routes: ManagedAcpRouteCatalog,
  settingsScope: AcpSettingsSource,
): {
  readonly useRouteOwnership: UseRouteOwnership
  readonly useAgentSettings: SnapshotSelectorHook<AcpScopeSnapshot>
} {
  const subscribeRouteOwnership = (changed: () => void) => routes.store.subscribe(changed)
  const getRouteOwnership = () => routes.store.getSnapshot()
  const useRouteOwnership: UseRouteOwnership = (selector) =>
    selector(useSyncExternalStore(subscribeRouteOwnership, getRouteOwnership))
  const subscribeAgentSettings = (changed: () => void) => settingsScope.subscribe(changed)
  const getAgentSettings = () => settingsScope.getSnapshot()
  const useAgentSettings: SnapshotSelectorHook<AcpScopeSnapshot> = (selector) =>
    selector(useSyncExternalStore(subscribeAgentSettings, getAgentSettings))
  return { useRouteOwnership, useAgentSettings }
}

export interface AcpPermissionRendererOptions {
  readonly routes: ManagedAcpRouteCatalog
  readonly settingsScope: AcpSettingsSource
  readonly remote: AcpRemoteLike
  readonly streamFactory: RemoteStreamFactory
  readonly t: PropsLocale<'acpActivity'>['t']
  readonly publishReviewFor: (
    sessionId: SessionId,
  ) => (provider: string, view: AcpSessionApprovalReviewView) => () => void
  readonly sessionAccessSource: SessionAccessSource
  readonly nativeStopLabel: () => string
  readonly feedback: Pick<AcpUiFeedback, 'report'>
  readonly defaults: ComposerDefaults
  /** Per-session shared snapshot store read by the native model menu's Agent options. */
  readonly agentControlsFor: (sessionId: SessionId) => AcpComposerAgentControls
}

/** Create the ACP permission slot renderer with stable hooks and transport props. */
export function createAcpPermissionRenderer(
  options: AcpPermissionRendererOptions,
): (nativeProps: EntryProps) => ReactNode {
  const { useRouteOwnership, useAgentSettings } = createAcpHookBindings(options.routes, options.settingsScope)
  return (nativeProps: EntryProps) => {
    const native = nativeProps as unknown as PropsRuntime<'conversation.input.permission'>
    const { sessionId, useProjection, useSession, useAccess, locked } = native
    if (sessionId === undefined) return null
    return h(MountedAcpAgentControl, {
      ...nativeProps,
      sessionId,
      useProjection,
      useSession,
      useAccess,
      locked,
      t: options.t,
      publishReview: options.publishReviewFor(sessionId),
      remote: options.remote,
      sessionAccessSource: options.sessionAccessSource,
      streamFactory: options.streamFactory,
      useRouteOwnership,
      useAgentSettings,
      nativeStopLabel: options.nativeStopLabel,
      feedback: options.feedback,
      defaults: options.defaults,
      agentControls: options.agentControlsFor(sessionId),
    } as never)
  }
}

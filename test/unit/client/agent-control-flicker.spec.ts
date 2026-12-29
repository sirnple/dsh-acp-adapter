import { createRequire } from 'node:module'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { RemoteStream, type RemoteStreamFactory, type RemoteStreamOptions } from '@deepseek-ai/dsh-api-gateway/client'
import { ManagedAcpRouteCatalog } from '../../../src/client/data/managed-routes.ts'
import { MountedAcpAgentControl } from '../../../src/client/ui/AcpAgentControl.ts'
import { NativePermissionControl } from '../../../src/client/ui/native-permission-control.ts'
import { en } from '../../../src/client/ui/locales.ts'

// The repository's default Vitest config substitutes inert React and UI
// primitive stubs for element-tree tests. This regression exercises real DOM
// reconciliation, effects and stream lifetimes instead.
vi.mock('react', async () => {
  // @ts-expect-error The runtime entry is JavaScript; test-only real React load.
  return await import('../../../node_modules/react/index.js')
})
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  // @ts-expect-error The runtime entry is JavaScript; test-only real React load.
  const React = await import('../../../node_modules/react/index.js')
  const Icon = () => React.createElement('svg', { 'aria-hidden': 'true' })
  return {
    Menu: ({ anchor }: { anchor?: ReactNode }) => React.createElement('div', { 'data-menu': '' }, anchor),
    Tooltip: ({ children }: { children?: ReactNode }) => children ?? null,
    IconCheckOutlineMedium: Icon,
    IconChevronDownOutlineRegular: Icon,
    IconCodeOutlineMedium: Icon,
    IconEnhanceOutlineMedium: Icon,
    IconGaugeOutlineMedium: Icon,
    IconPlanOutlineMedium: Icon,
    IconQuestionOutlineMedium: Icon,
    IconRefreshOutlineMedium: Icon,
    IconSlidersTwoOutlineMedium: Icon,
    IconTerminalOutlineMedium: Icon,
    IconWarningTriangleOutlineMedium: Icon,
    PermissionIconAutoReviewMedium: Icon,
    PermissionIconAutoReviewRegular: Icon,
    PermissionIconFullAccessMedium: Icon,
    PermissionIconFullAccessRegular: Icon,
    PermissionIconReadOnlyMedium: Icon,
    PermissionIconReadOnlyRegular: Icon,
    PermissionIconWorkspaceWriteMedium: Icon,
    PermissionIconWorkspaceWriteRegular: Icon,
  }
})

const require = createRequire(import.meta.url)
const domino = require('../../../node_modules/.pnpm/node_modules/@mixmark-io/domino') as {
  createWindow(html: string): Window & { document: Document }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

function translate(): (key: string, params?: Record<string, unknown>) => string {
  return (key, params) => {
    const template = (en as Record<string, string>)[key]
    if (template === undefined) throw new Error(`Missing ACP translation: ${key}`)
    let text = template
    for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value))
    return text
  }
}

describe('ACP permission trigger stability while typing', () => {
  it('keeps the same visible button and one stream subscription across composer keystrokes', async () => {
    const window = domino.createWindow('<!doctype html><html><body><div id="root"></div></body></html>')
    // Domino implements the DOM used by react-dom, with no URL parser or
    // MutationObserver implementation; only baseURI is read by the control.
    Object.defineProperty(window.document, 'baseURI', { value: 'http://localhost/', configurable: true })
    vi.stubGlobal('window', window)
    vi.stubGlobal('document', window.document)
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

    const routes = new ManagedAcpRouteCatalog(async () => ({ providers: ['acp-managed'], historicalProviders: [] }))
    await routes.refresh()
    const selection = { provider: 'acp-managed', model: 'a' }
    const defaults = {
      getDefaultProvider: async () => selection.provider,
      watchDefaultProvider: () => () => {},
    }
    const snapshot = {
      sessionId: 'session-source',
      profileId: 'managed',
      freshness: 'live',
      editable: true,
      modeWritable: true,
      modes: [
        { id: 'code', name: 'Code' },
        { id: 'plan', name: 'Plan' },
      ],
      currentModeId: 'code',
      configOptions: [],
      contextUsage: null,
      note: null,
    }

    let followCalls = 0
    let streamOpens = 0
    const connection = {
      generation: {
        getSnapshot: () => ({ id: 1, host: { home: '/fixture' } }),
        subscribe: () => () => {},
      },
    }
    const underlyingFactory: RemoteStreamFactory = {
      $stream<Item>(options: RemoteStreamOptions<Item>) {
        streamOpens++
        return new RemoteStream(connection as never, options)
      },
    }
    // Cordis service reads return a fresh context-bound proxy. Model that here
    // so the ACP control is required to ignore equivalent transport wrapper
    // identities while keeping the stream alive across composer renders.
    const proxyStreamFactory = (): RemoteStreamFactory => ({
      $stream<Item>(options: RemoteStreamOptions<Item>) {
        return underlyingFactory.$stream(options)
      },
    })
    const remote = {
      async *agentSessionFollow(_target: unknown, signal: AbortSignal) {
        followCalls++
        yield { type: 'opened' as const, snapshot }
        await new Promise<void>((resolve) => {
          if (signal.aborted) resolve()
          else signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
      setAgentSessionOption: vi.fn(),
      clearAgentPreselection: vi.fn(),
    }
    const settingsSnapshot = { status: 'ready', value: { expandAgentSettings: false } }
    const routesSnapshot = { providers: ['acp-managed'], historicalProviders: [] }
    const subscribe = () => () => {}
    const useAgentSettings = (selector: (state: unknown) => unknown) =>
      selector(React.useSyncExternalStore(subscribe, () => settingsSnapshot))
    const useRouteOwnership = (selector: (state: unknown) => unknown) =>
      selector(React.useSyncExternalStore(subscribe, () => routesSnapshot))
    const t = translate()
    const feedback = { report: vi.fn() }
    const getDefaultSelection = async () => selection
    const Native = () => React.createElement('button', { 'data-native-permission': 'true' }, 'native')
    const renderAcp = (nativeProps: Record<string, unknown>) =>
      React.createElement(MountedAcpAgentControl, {
        ...nativeProps,
        t,
        // These per-render function identities are also stabilized by the
        // production wiring; the DOM must survive them regardless.
        publishReview: () => () => {},
        remote,
        sessionAccessSource: () => ({ getSnapshot: () => true }),
        streamFactory: proxyStreamFactory(),
        useRouteOwnership,
        useAgentSettings,
        nativeStopLabel: () => 'Stop',
        feedback,
        getDefaultSelection,
        ...defaults,
      } as never)

    let typeDraft: ((next: string) => void) | undefined
    function Composer() {
      const [draft, setDraft] = React.useState('')
      typeDraft = setDraft
      // Every parent render allocates a new nativeProps object and fresh
      // projection hook closures, exactly as a typing rerender does.
      const nativeProps = {
        sessionId: 'session-source',
        locked: false,
        draft,
        useProjection: (key: string) => {
          if (key === 'modelSelection') return { lastUsed: { ...selection }, next: { ...selection } }
          if (key === 'agentPreset') return undefined
          if (key === 'title') return 'Source conversation'
          return { ownModelRequest: 'acp' }
        },
        useSession: (selector: (state: { running: boolean }) => unknown) => selector({ running: false }),
        useAccess: () => true,
      }
      return React.createElement(
        'div',
        { 'data-composer-card': '' },
        React.createElement('input', { 'data-composer-input': '', value: draft, readOnly: true }),
        React.createElement(NativePermissionControl, {
          Native,
          nativeProps: nativeProps as never,
          routes,
          defaults,
          renderAcp: renderAcp as never,
        }),
      )
    }

    const container = window.document.getElementById('root')!
    const root = createRoot(container)
    await act(async () => {
      root.render(React.createElement(Composer))
    })
    await act(async () => {
      for (let turn = 0; turn < 5; turn++) await Promise.resolve()
    })

    const trigger = container.querySelector<HTMLButtonElement>('[data-acp-agent-menu-trigger]')
    expect(trigger).not.toBeNull()
    const button = trigger!
    expect(button.isConnected).toBe(true)
    expect(button.hidden).toBe(false)
    expect(container.querySelector('[data-native-permission]') ?? null).toBeNull()
    expect(followCalls).toBe(1)
    expect(streamOpens).toBe(1)

    for (const next of ['h', 'he', 'hel', 'hell', 'hello']) {
      await act(async () => {
        typeDraft?.(next)
        await Promise.resolve()
      })
      const current = container.querySelector<HTMLButtonElement>('[data-acp-agent-menu-trigger]')
      expect(current).toBe(button)
      expect(button.isConnected).toBe(true)
      expect(button.hidden).toBe(false)
      expect(container.querySelector('[hidden]') ?? null).toBeNull()
      expect(container.querySelector<HTMLInputElement>('[data-composer-input]')?.value).toBe(next)
    }
    expect(followCalls).toBe(1)
    expect(streamOpens).toBe(1)

    await act(async () => {
      root.unmount()
    })
    window.close?.()
  })
})

import { describe, expect, it, vi } from 'vitest'
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'
import { ManagedAcpRouteCatalog } from '../../../src/client/data/managed-routes.ts'
import {
  installNativePermissionControl,
  NativeCommandPopup,
  NativePermissionControl,
} from '../../../src/client/ui/native-permission-control.ts'

const testState = vi.hoisted(() => ({ fallback: undefined as string | null | undefined }))
const stockCalls = vi.hoisted(
  () => [] as { slot: string; registrant: string; wrap: (Native: unknown, props: unknown) => unknown }[],
)
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMemo: (create: () => unknown) => create(),
  useLayoutEffect: (effect: () => void) => effect(),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}))
vi.mock('../../../src/client/ui/composer-provider.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useComposerDefault: () => testState.fallback,
}))
vi.mock('../../../src/client/ui/native-tool-renderer.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/client/ui/native-tool-renderer.ts')>()
  return {
    ...actual,
    composeStockSlot: (...args: Parameters<typeof actual.composeStockSlot>) => {
      const [, slot, , , registrant, wrap] = args
      stockCalls.push({
        slot,
        registrant,
        wrap: wrap as unknown as (Native: unknown, props: unknown) => unknown,
      })
      return actual.composeStockSlot(...args)
    },
  }
})

describe('DSH permission controls follow each composer’s selected model', () => {
  const Native = () => null
  const defaults = { getDefaultProvider: async () => undefined, watchDefaultProvider: () => () => {} }
  const fixture = async (providers?: readonly string[]) => {
    const routes = new ManagedAcpRouteCatalog(async () => providers && { providers, historicalProviders: [] })
    if (providers) await routes.refresh()
    const props = (provider: string | undefined, command: string | null = 'permission', proven = false) => {
      const state = { command }
      const popup = {
        state: { getSnapshot: () => state },
        dismiss: vi.fn(() => {
          state.command = null
        }),
      }
      const useProjection = (key: string) =>
        key === 'modelSelection'
          ? { lastUsed: provider && { provider } }
          : { ownModelRequest: proven ? 'acp' : undefined }
      return { Native, nativeProps: { popup, useProjection }, routes, defaults, explain: vi.fn() }
    }
    return props
  }

  it('keeps the native controls in a neighboring native session and respects the actual owner of a similarly named route', async () => {
    const props = await fixture(['acp-managed'])
    testState.fallback = 'acp-managed'
    expect(NativePermissionControl(props(undefined))).toBeNull()
    expect(NativePermissionControl(props('acp-managed'))).toBeNull()
    expect(NativePermissionControl(props('deepseek'))).toMatchObject({ type: Native })
    expect(NativePermissionControl(props('acp-foreign'))).toMatchObject({ type: Native })
    const active = props('acp-managed')
    const neighbor = props('deepseek')
    expect(NativeCommandPopup(active)).toBeNull()
    expect(active.nativeProps.popup.dismiss).toHaveBeenCalledWith({ focusComposer: true })
    expect(active.explain).toHaveBeenCalledOnce()
    expect(NativeCommandPopup(neighbor)).toMatchObject({ type: Native })
    expect(neighbor.nativeProps.popup.dismiss).not.toHaveBeenCalled()
    const otherCommand = props('acp-managed', 'model')
    expect(NativeCommandPopup(otherCommand)).toMatchObject({ type: Native })
    expect(otherCommand.nativeProps.popup.dismiss).not.toHaveBeenCalled()
  })

  it('withholds the preset until the default is known and supports restricted or reconnecting viewers', async () => {
    const props = await fixture()
    testState.fallback = undefined
    expect(NativePermissionControl(props(undefined))).toBeNull()
    expect(NativePermissionControl(props('acp-managed'))).toBeNull()
    expect(NativePermissionControl(props('acp-managed', null, true))).toBeNull()
    expect(NativePermissionControl(props('deepseek'))).toMatchObject({ type: Native })
    const restricted = props('acp-managed')
    expect(NativeCommandPopup(restricted)).toBeNull()
    expect(restricted.nativeProps.popup.dismiss).toHaveBeenCalledOnce()
    testState.fallback = null
    expect(NativePermissionControl(props(undefined))).toMatchObject({ type: Native })
  })

  it('renders the ACP control inline when renderAcp is provided and keeps native, pending and unverified routes unchanged', async () => {
    const props = await fixture(['acp-managed'])
    const renderAcp = vi.fn(() => 'acp-inline-control')
    const withRender = (provider: string | undefined, command: string | null = 'permission', proven = false) => ({
      ...props(provider, command, proven),
      renderAcp,
    })
    testState.fallback = 'acp-managed'
    expect(NativePermissionControl(props('acp-managed'))).toBeNull()
    const acp = withRender('acp-managed')
    expect(NativePermissionControl(acp)).toBe('acp-inline-control')
    expect(renderAcp).toHaveBeenCalledExactlyOnceWith(acp.nativeProps)

    renderAcp.mockClear()
    const native = withRender('deepseek')
    expect(NativePermissionControl(native)).toMatchObject({ type: Native })
    expect(renderAcp).not.toHaveBeenCalled()

    const uninitialized = await fixture()
    testState.fallback = undefined
    expect(NativePermissionControl({ ...uninitialized(undefined), renderAcp })).toBeNull()
    const unverified = withRender('acp-managed')
    expect(NativePermissionControl({ ...unverified, routes: uninitialized('acp-managed').routes })).toBeNull()
    expect(renderAcp).not.toHaveBeenCalled()
  })

  it('forwards renderAcp to the conversation.input.permission wrapper', () => {
    stockCalls.length = 0
    const slots = new SlotCore()
    const permission = 'conversation.input.permission'
    const overlay = 'conversation.input.overlay'
    const Native = () => null
    const root = slots.register(
      {
        name: 'root',
        children: {
          [permission]: { kind: 'single', scope: 'session' },
          [overlay]: { kind: 'list', scope: 'session' },
        },
      } as never,
      Native,
    )
    const stock = slots.register(
      { name: permission, module: '@deepseek-ai/dsh-client-ui-permission-presets' } as never,
      Native,
    )
    const stockPopup = slots.register(
      { name: overlay, id: 'command-popup', module: '@deepseek-ai/dsh-client-ui-commands' } as never,
      Native,
    )
    const cleanups: (() => void)[] = []
    const ctx = {
      slots: Object.assign(slots, { inject: (_name: string, setup: () => () => void) => cleanups.push(setup()) }),
    }
    const renderAcp = vi.fn(() => null)
    installNativePermissionControl(
      ctx as never,
      new ManagedAcpRouteCatalog(async () => undefined),
      defaults,
      () => {},
      renderAcp,
    )
    const permissionCall = stockCalls.find((call) => call.slot === permission)
    expect(permissionCall?.registrant).toBe('acp-native-permission')
    const nativeProps = { marker: 'native-props' }
    const wrapped = permissionCall?.wrap(Native, nativeProps) as {
      type: unknown
      props: Record<string, unknown>
    }
    expect(wrapped.type).toBe(NativePermissionControl)
    expect(wrapped.props.Native).toBe(Native)
    expect(wrapped.props.nativeProps).toBe(nativeProps)
    expect(wrapped.props.renderAcp).toBe(renderAcp)
    for (const stop of cleanups.reverse()) stop()
    stockPopup()
    stock()
    root()
  })

  it('composes only the stock slot entries and releases them when a peer takes priority', () => {
    const slots = new SlotCore()
    const permission = 'conversation.input.permission'
    const overlay = 'conversation.input.overlay'
    const root = slots.register(
      {
        name: 'root',
        children: {
          [permission]: { kind: 'single', scope: 'session' },
          [overlay]: { kind: 'list', scope: 'session' },
        },
      } as never,
      Native,
    )
    const stock = slots.register(
      { name: permission, module: '@deepseek-ai/dsh-client-ui-permission-presets' } as never,
      Native,
    )
    const stockPopup = slots.register(
      { name: overlay, id: 'command-popup', module: '@deepseek-ai/dsh-client-ui-commands' } as never,
      Native,
    )
    const cleanups: (() => void)[] = []
    const ctx = {
      slots: Object.assign(slots, { inject: (_name: string, setup: () => () => void) => cleanups.push(setup()) }),
    }
    installNativePermissionControl(ctx as never, new ManagedAcpRouteCatalog(async () => undefined), defaults, () => {})
    expect(slots.entriesOfSlot(permission)[0]?.registrant).toBe('acp-native-permission')
    expect(slots.entriesOfSlot(overlay)[0]?.registrant).toBe('acp-command-popup')
    const peer = slots.register({ name: permission, priority: -2, registrant: 'peer' } as never, Native)
    expect(slots.entriesOfSlot(permission)[0]?.registrant).toBe('peer')
    peer()
    expect(slots.entriesOfSlot(permission)[0]?.registrant).toBe('acp-native-permission')
    for (const stop of cleanups.reverse()) stop()
    expect(slots.entriesOfSlot(permission)[0]?.component).toBe(Native)
    stockPopup()
    stock()
    root()
  })
})

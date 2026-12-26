import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type * as acp from '@agentclientprotocol/sdk'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { SessionControls } from '../../../src/host/composition/session-controls.ts'
import { createAcpSidecar, type AcpSidecar } from '../../../src/persistence/sidecar.ts'

const cleanup: Array<() => Promise<unknown> | void> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})
const id = SessionId('desired-controls')

type Option = acp.SessionConfigOption
interface TestRuntime {
  configOptions: Option[]
  modes: acp.SessionModeState
  currentModeId: string
  setCalls: Array<[string, string | boolean]>
  setConfigOption(id: string, value: string | boolean): Promise<void>
  setMode(id: string): Promise<void>
}

function nativeRuntime(): TestRuntime {
  const runtime: TestRuntime = {
    configOptions: [
      {
        id: 'model',
        name: 'Model',
        type: 'select',
        category: 'model',
        currentValue: 'model-a',
        options: [
          { value: 'model-a', name: 'A' },
          { value: 'model-b', name: 'B' },
        ],
      },
      {
        id: 'thinking',
        name: 'Thinking',
        type: 'select',
        category: 'thought_level',
        currentValue: 'low',
        options: [
          { value: 'low', name: 'Low' },
          { value: 'high', name: 'High' },
        ],
      },
      {
        id: 'mode',
        name: 'Mode',
        type: 'select',
        category: 'mode',
        currentValue: 'default',
        options: [
          { value: 'default', name: 'Default' },
          { value: 'auto', name: 'Auto' },
        ],
      },
      {
        id: 'safe_commands',
        name: 'Safe commands',
        type: 'boolean',
        currentValue: false,
      },
    ],
    modes: {
      currentModeId: 'default',
      availableModes: [
        { id: 'default', name: 'Default' },
        { id: 'auto', name: 'Auto' },
      ],
    },
    currentModeId: 'default',
    setCalls: [],
    async setConfigOption(id, value) {
      runtime.setCalls.push([id, value])
      runtime.configOptions = runtime.configOptions.map((option) => {
        if (option.id !== id) return option
        return option.type === 'boolean'
          ? { ...option, currentValue: Boolean(value) }
          : { ...option, currentValue: String(value) }
      })
      if (id === 'model' && value === 'model-b') {
        runtime.configOptions = runtime.configOptions.map((option) =>
          option.id === 'thinking' && option.type === 'select' ? { ...option, currentValue: 'low' } : option,
        )
      }
    },
    async setMode(modeId) {
      runtime.setCalls.push(['legacy-mode', modeId])
      runtime.currentModeId = modeId
      runtime.modes = { ...runtime.modes, currentModeId: modeId }
    },
  }
  return runtime
}

function controlsFor(sidecar: AcpSidecar, runtime: TestRuntime) {
  const owner = {}
  let snapshots = 0
  const controls = new SessionControls<TestRuntime>('p', {
    storage: {
      readLatestBinding: (sessionId) => sidecar.readLatestBinding(sessionId as never),
      readOptionSnapshot: (sessionId) => sidecar.readOptionSnapshot(sessionId as never),
      readModeIntent: (sessionId) => sidecar.readModeIntent(sessionId as never),
      writeModeIntent: (sessionId, intent) => sidecar.writeModeIntent(sessionId as never, intent),
      clearModeIntent: (sessionId, intent) => sidecar.clearModeIntent(sessionId as never, intent),
      readDesiredConfig: (sessionId) => sidecar.readDesiredConfig(sessionId as never),
      updateDesiredConfig: (sessionId, patch) => sidecar.updateDesiredConfig(sessionId as never, patch),
    },
    runtime: () => runtime,
    owner: () => owner,
    sessionOwner: () => owner,
    handoffPending: () => false,
    bindingCompatible: async () => true,
    recovery: async () => undefined,
    restoreCancelledRuntime: async () => undefined,
    persistSnapshot: async () => {
      snapshots += 1
    },
    changed: () => undefined,
  })
  return { controls, snapshots: () => snapshots }
}

async function sidecarAt() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-desired-controls-'))
  const sidecar = createAcpSidecar({ root, warn: () => undefined })
  cleanup.push(async () => {
    await sidecar.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { root, sidecar }
}

describe('DSH-authoritative desired session controls', () => {
  it('persists an explicit non-mode option through a live write and reapplies it to a reset native session', async () => {
    const { root, sidecar } = await sidecarAt()
    const runtime = nativeRuntime()
    const first = controlsFor(sidecar, runtime)
    await first.controls.setAgentSessionOption(id, { kind: 'config', id: 'safe_commands', value: true })
    expect(runtime.setCalls).toEqual([['safe_commands', true]])
    expect(first.snapshots()).toBe(1)
    expect(await sidecar.readDesiredConfig(id)).toMatchObject({
      profileId: 'p',
      values: [{ id: 'safe_commands', value: true }],
    })
    await first.controls.close()
    await sidecar.dispose()
    // A new Host and a fresh vendor process forget the native value.
    const reopened = createAcpSidecar({ root, warn: () => undefined })
    cleanup.push(() => reopened.dispose())
    const reset = nativeRuntime()
    expect(reset.configOptions.find((option) => option.id === 'safe_commands')?.currentValue).toBe(false)
    const second = controlsFor(reopened, reset)
    expect(await second.controls.restoreDesiredConfig(id, reset as never, { model: false, reasoning: false })).toBe(
      true,
    )
    expect(reset.setCalls).toEqual([['safe_commands', true]])
    expect(reset.configOptions.find((option) => option.id === 'safe_commands')?.currentValue).toBe(true)
    await second.controls.close()
  })

  it('restores saved category-mode, generic values, and legacy mode before any prompt', async () => {
    const { sidecar } = await sidecarAt()
    const runtime = nativeRuntime()
    const { controls } = controlsFor(sidecar, runtime)
    await controls.persistConfirmedFirstTurnOptions(id, [
      { kind: 'config', id: 'mode', value: 'auto' },
      { kind: 'config', id: 'safe_commands', value: true },
      { kind: 'mode', id: 'auto' },
    ])
    const reset = nativeRuntime()
    const next = controlsFor(sidecar, reset).controls
    await next.restoreDesiredConfig(id, reset as never, { model: false, reasoning: false })
    expect(reset.setCalls).toEqual([
      ['safe_commands', true],
      ['mode', 'auto'],
      ['legacy-mode', 'auto'],
    ])
    expect(reset.configOptions.find((option) => option.id === 'mode')?.currentValue).toBe('auto')
    expect(reset.configOptions.find((option) => option.id === 'safe_commands')?.currentValue).toBe(true)
    expect(reset.currentModeId).toBe('auto')
    await next.close()
  })

  it('records converged model/reasoning and reapplies model first so dependent reasoning choices remain valid', async () => {
    const { sidecar } = await sidecarAt()
    const runtime = nativeRuntime()
    const first = controlsFor(sidecar, runtime).controls
    // DSH requested model-b and high; convergence updated both on the runtime.
    runtime.configOptions = runtime.configOptions.map((option) =>
      option.id === 'model' && option.type === 'select'
        ? { ...option, currentValue: 'model-b' }
        : option.id === 'thinking' && option.type === 'select'
          ? {
              ...option,
              currentValue: 'high',
              options: [
                { value: 'low', name: 'Low' },
                { value: 'high', name: 'High' },
              ],
            }
          : option,
    )
    await first.rememberAppliedModelControls(id, runtime as never)
    expect(await sidecar.readDesiredConfig(id)).toMatchObject({
      values: [
        { id: 'model', value: 'model-b' },
        { id: 'thinking', value: 'high' },
      ],
    })
    await first.close()
    const reset = nativeRuntime()
    // Simulate the vendor resetting both controls. model-b advertises only low initially in this fake; the adapter must still try desired reasoning after the model switch.
    reset.configOptions = reset.configOptions.map((option) =>
      option.id === 'thinking' && option.type === 'select'
        ? { ...option, options: [{ value: 'high', name: 'High' }] }
        : option,
    )
    const next = controlsFor(sidecar, reset).controls
    await next.restoreDesiredConfig(id, reset as never, { model: false, reasoning: false })
    expect(reset.setCalls).toEqual([
      ['model', 'model-b'],
      ['thinking', 'high'],
    ])
    expect(reset.configOptions.find((option) => option.id === 'model')?.currentValue).toBe('model-b')
    expect(reset.configOptions.find((option) => option.id === 'thinking')?.currentValue).toBe('high')
    await next.close()
  })

  it('defers model and reasoning desired values to the current DSH request and restores the remainder', async () => {
    const { sidecar } = await sidecarAt()
    const runtime = nativeRuntime()
    const { controls } = controlsFor(sidecar, runtime)
    await sidecar.updateDesiredConfig(id, {
      profileId: 'p',
      values: [
        { id: 'model', value: 'model-b' },
        { id: 'thinking', value: 'high' },
        { id: 'safe_commands', value: true },
      ],
    })
    await controls.restoreDesiredConfig(id, runtime as never, { model: true, reasoning: true })
    expect(runtime.setCalls).toEqual([['safe_commands', true]])
    expect(runtime.configOptions.find((option) => option.id === 'model')?.currentValue).toBe('model-a')
    await controls.close()
  })

  it('fails closed when a saved value is no longer supported and does not widen the write', async () => {
    const { sidecar } = await sidecarAt()
    const runtime = nativeRuntime()
    await sidecar.updateDesiredConfig(id, { profileId: 'p', values: [{ id: 'safe_commands', value: 'yes' }] })
    const { controls } = controlsFor(sidecar, runtime)
    await expect(
      controls.restoreDesiredConfig(id, runtime as never, { model: false, reasoning: false }),
    ).rejects.toMatchObject({ code: 'ACP_CONFIG_SYNC_FAILED' })
    expect(runtime.setCalls).toEqual([])
    await controls.close()
  })

  it('fails closed when a saved category mode disappeared from the native catalog', async () => {
    const { sidecar } = await sidecarAt()
    const runtime = nativeRuntime()
    runtime.configOptions = runtime.configOptions.filter((option) => option.id !== 'mode')
    await sidecar.updateDesiredConfig(id, { profileId: 'p', values: [{ id: 'mode', value: 'auto' }] })
    const { controls } = controlsFor(sidecar, runtime)
    await expect(
      controls.restoreDesiredConfig(id, runtime as never, { model: false, reasoning: false }),
    ).rejects.toMatchObject({ code: 'ACP_CONFIG_SYNC_FAILED' })
    expect(runtime.setCalls).toEqual([])
    await controls.close()
  })
})

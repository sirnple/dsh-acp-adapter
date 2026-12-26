import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { desiredConfigFromJson, mergeDesiredConfig } from '../../../src/persistence/desired-config.ts'
import { createAcpSidecar } from '../../../src/persistence/sidecar.ts'

const cleanup: Array<() => Promise<unknown> | void> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

function sidecarAt() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-desired-config-'))
  const sidecar = createAcpSidecar({ root, warn: () => undefined })
  cleanup.push(async () => {
    await sidecar.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { sidecar, root }
}

describe('desired ACP configuration records', () => {
  it('merges exact values, increments revision, and preserves unrelated fields', () => {
    const first = mergeDesiredConfig(undefined, {
      profileId: 'google-ai-plan',
      values: [
        { id: 'mode', value: 'auto' },
        { id: 'safe_commands', value: true },
      ],
      legacyModeId: 'auto',
    })
    const second = mergeDesiredConfig(first, {
      profileId: 'google-ai-plan',
      values: [{ id: 'safe_commands', value: false }],
    })
    expect(first).toMatchObject({ revision: 1, legacyModeId: 'auto' })
    expect(second).toEqual({
      profileId: 'google-ai-plan',
      revision: 2,
      values: [
        { id: 'mode', value: 'auto' },
        { id: 'safe_commands', value: false },
      ],
      legacyModeId: 'auto',
    })
  })

  it('replaces all prior-profile values instead of merging opaque vendor option ids', () => {
    const previous = mergeDesiredConfig(undefined, {
      profileId: 'old-agent',
      values: [{ id: 'sandbox', value: 'strict' }],
      legacyModeId: 'safe',
    })
    expect(mergeDesiredConfig(previous, { profileId: 'new-agent', values: [{ id: 'mode', value: 'plan' }] })).toEqual({
      profileId: 'new-agent',
      revision: 1,
      values: [{ id: 'mode', value: 'plan' }],
    })
  })

  it.each([
    ['negative revision', { profileId: 'a', revision: 0, values: [] }],
    [
      'duplicate ids',
      {
        profileId: 'a',
        revision: 1,
        values: [
          { id: 'x', value: true },
          { id: 'x', value: false },
        ],
      },
    ],
    ['numeric value', { profileId: 'a', revision: 1, values: [{ id: 'x', value: 3 }] }],
    ['control character id', { profileId: 'a', revision: 1, values: [{ id: 'x\n', value: true }] }],
    ['invalid legacy mode', { profileId: 'a', revision: 1, values: [], legacyModeId: '' }],
  ])('rejects malformed stored records: %s', (_name, raw) => {
    expect(desiredConfigFromJson(raw)).toBeUndefined()
  })

  it('round-trips through SQLite and replaces values from another profile', async () => {
    const { sidecar, root } = sidecarAt()
    const id = SessionId('desired-record')
    expect(await sidecar.readDesiredConfig(id)).toBeUndefined()
    await sidecar.updateDesiredConfig(id, {
      profileId: 'p',
      values: [
        { id: 'permission_preset', value: 'auto' },
        { id: 'confirm_destructive', value: true },
      ],
      legacyModeId: 'auto',
    })
    expect(await sidecar.readDesiredConfig(id)).toMatchObject({
      profileId: 'p',
      revision: 1,
      legacyModeId: 'auto',
    })
    await sidecar.dispose()
    const reopened = createAcpSidecar({ root, warn: () => undefined })
    cleanup.push(() => reopened.dispose())
    expect(await reopened.readDesiredConfig(id)).toEqual({
      profileId: 'p',
      revision: 1,
      values: [
        { id: 'permission_preset', value: 'auto' },
        { id: 'confirm_destructive', value: true },
      ],
      legacyModeId: 'auto',
    })
    expect(
      await reopened.updateDesiredConfig(id, { profileId: 'p2', values: [{ id: 'sandbox', value: 'strict' }] }),
    ).toEqual({ profileId: 'p2', revision: 1, values: [{ id: 'sandbox', value: 'strict' }] })
  })
})

import { describe, expect, it, vi } from 'vitest'
import { AcpRemoteService } from '../../../src/remote/service.ts'
import type { AcpHandoffTarget } from '../../../src/contract/handoff.ts'

const principal = { kind: 'acp-source-permission-test' }
const target: AcpHandoffTarget = { provider: 'acp-agent', model: 'selected' }

function fixture(
  options: {
    readonly sourceAllowed?: boolean
    readonly destinationAllowed?: boolean
    readonly delegate?: ReturnType<typeof vi.fn>
  } = {},
) {
  const sourceAllowed = options.sourceAllowed ?? true
  const destinationAllowed = options.destinationAllowed ?? true
  const access = {
    sessionActionAllowed: vi.fn((id: string, _principal: unknown, action: string) => {
      if (id === 'source' && action === 'session/events') return sourceAllowed
      if (id === 'destination' && action === 'session/selectModel') return destinationAllowed
      return false
    }),
  }
  const delegate = options.delegate ?? vi.fn(async () => undefined)
  const instance = Object.create(AcpRemoteService.prototype) as AcpRemoteService
  Object.defineProperties(instance, {
    ctx: { value: { invocation: { peer: { principal } } }, configurable: true },
    access: { value: access, configurable: true },
    resolved: {
      value: { selectBlankSessionModel: delegate, ownedSessionReadGate: async () => true },
      configurable: true,
    },
  })
  return { service: instance, access, delegate }
}

describe('AcpRemoteService.selectBlankSessionModel source-session permission copy', () => {
  it('validates source access before authorizing the destination and forwards sourceSessionId to the picker', async () => {
    const delegate = vi.fn(async () => undefined)
    const f = fixture({ delegate })
    await f.service.selectBlankSessionModel('destination', target, 'source')
    expect(
      f.access.sessionActionAllowed.mock.calls.map(
        ([id, who, action]) => `${id}:${String(who === principal)}:${action}`,
      ),
    ).toEqual(['source:true:session/events', 'destination:true:session/selectModel'])
    expect(f.delegate).toHaveBeenCalledTimes(1)
    const [id, passedTarget, authorize, sourceId] = f.delegate.mock.calls[0]!
    expect(id).toBe('destination')
    expect(passedTarget).toEqual(target)
    expect(sourceId).toBe('source')
    expect(typeof authorize).toBe('function')
    expect(() => authorize()).not.toThrow()
  })

  it('rejects an invalid source session id as bad-request before any access check or delegate call', async () => {
    const f = fixture()
    for (const invalid of ['../source', 'bad id', '.']) {
      await expect(f.service.selectBlankSessionModel('destination', target, invalid)).rejects.toMatchObject({
        code: 'gateway/bad-request',
      })
    }
    expect(f.access.sessionActionAllowed).not.toHaveBeenCalled()
    expect(f.delegate).not.toHaveBeenCalled()
  })

  it('rejects reading permissions from a source session without session/events access', async () => {
    const f = fixture({ sourceAllowed: false, destinationAllowed: true })
    await expect(f.service.selectBlankSessionModel('destination', target, 'source')).rejects.toMatchObject({
      code: 'dsh-acp/user-rejected',
      message: 'Copying permissions from the source session requires access to that session.',
    })
    expect(f.access.sessionActionAllowed).toHaveBeenCalledTimes(1)
    expect(f.access.sessionActionAllowed).toHaveBeenCalledWith('source', principal, 'session/events')
    expect(f.delegate).not.toHaveBeenCalled()
  })

  it('still enforces destination session/selectModel access after the source check succeeds', async () => {
    const f = fixture({ sourceAllowed: true, destinationAllowed: false })
    await expect(f.service.selectBlankSessionModel('destination', target, 'source')).rejects.toMatchObject({
      code: 'dsh-acp/user-rejected',
      message: 'Selecting the destination model requires access to the session.',
    })
    expect(f.access.sessionActionAllowed.mock.calls.map(([id, , action]) => `${id}:${action}`)).toEqual([
      'source:session/events',
      'destination:session/selectModel',
    ])
    expect(f.delegate).not.toHaveBeenCalled()
  })

  it.each([undefined, ''])(
    'treats sourceSessionId=%j as the legacy call without source validation',
    async (sourceSessionId) => {
      const f = fixture()
      await f.service.selectBlankSessionModel('destination', target, sourceSessionId)
      expect(f.access.sessionActionAllowed).toHaveBeenCalledTimes(1)
      expect(f.access.sessionActionAllowed).toHaveBeenCalledWith('destination', principal, 'session/selectModel')
      expect(f.delegate).toHaveBeenCalledWith('destination', target, expect.any(Function), undefined)
    },
  )
})

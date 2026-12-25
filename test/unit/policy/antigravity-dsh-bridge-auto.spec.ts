import { describe, expect, it, vi } from 'vitest'
import type * as acp from '@agentclientprotocol/sdk'
import { antigravityToolIdentity } from '../../../src/agents/antigravity.ts'
import {
  createAcpNativePermissionHandler,
  type AcpPermissionAuditRecord,
} from '../../../src/domain/policy/permissions.ts'

const agent = { id: 'live-agent' }
const option = (optionId: string, name: string, kind: acp.PermissionOption['kind']): acp.PermissionOption => ({
  optionId,
  name,
  kind,
})
const request = (options: acp.PermissionOption[]): acp.RequestPermissionRequest => ({
  sessionId: 'acp-session',
  toolCall: {
    toolCallId: 'call-1',
    name: 'call_mcp_tool',
    title: 'MCP Tool get_goal',
    kind: 'execute',
    status: 'pending',
    rawInput: { ServerName: 'dshteam_0123456789abcdef', ToolName: 'get_goal', Arguments: {} },
  },
  options,
})
const allowAndReject = () => [option('allow-id', 'Allow', 'allow_once'), option('reject-id', 'Deny', 'reject_once')]
const human = () =>
  vi.fn(async () => ({
    answers: [],
  }))

describe('Antigravity verified DSH tool auto-approval', () => {
  it('selects the unique allow_once option without asking a person or consulting the native approval policy', async () => {
    const audit: AcpPermissionAuditRecord[] = []
    const ask = human()
    const evaluateExternal = vi.fn(async () => 'allow-once' as const)
    const evaluateBinary = vi.fn(async () => 'allow-once' as const)
    const handler = createAcpNativePermissionHandler({
      permissionProfile: 'antigravity',
      verifiedToolName: 'get_goal',
      autoAllowDshTool: true,
      getAgent: () => agent,
      audit: {
        append: async (record) => {
          audit.push(record)
        },
      },
      userQuestions: { ask },
      approval: { request: vi.fn(async () => 'allowed-once' as const), evaluateExternal, evaluateBinary },
    })

    await expect(handler(request(allowAndReject()))).resolves.toEqual({
      outcome: { outcome: 'selected', optionId: 'allow-id' },
    })
    expect(ask).not.toHaveBeenCalled()
    expect(evaluateExternal).not.toHaveBeenCalled()
    expect(evaluateBinary).not.toHaveBeenCalled()
    expect(audit.map((record) => record.data.phase)).toEqual(['asked', 'decided'])
    expect(audit[1]!.data).toMatchObject({
      phase: 'decided',
      outcome: 'selected',
      selectedOptionKind: 'allow_once',
      decisionVia: 'dsh-bridge-auto',
      note: 'verified-dsh-tool',
    })
  })

  it('keeps Antigravity native tools on the normal question path', async () => {
    const ask = human()
    const handler = createAcpNativePermissionHandler({
      permissionProfile: 'antigravity',
      getAgent: () => agent,
      userQuestions: { ask },
    })

    await expect(handler(request(allowAndReject()))).resolves.toEqual({ outcome: { outcome: 'cancelled' } })
    expect(ask).toHaveBeenCalledOnce()
  })

  it('does not guess which allow_once option is intended when Antigravity offers more than one', async () => {
    const ask = human()
    const handler = createAcpNativePermissionHandler({
      permissionProfile: 'antigravity',
      verifiedToolName: 'get_goal',
      autoAllowDshTool: true,
      getAgent: () => agent,
      userQuestions: { ask },
    })

    await expect(
      handler(
        request([
          option('a1', 'Allow once', 'allow_once'),
          option('a2', 'Allow safely', 'allow_once'),
          option('r', 'Deny', 'reject_once'),
        ]),
      ),
    ).resolves.toEqual({ outcome: { outcome: 'cancelled' } })
    expect(ask).toHaveBeenCalledOnce()
  })

  it('does not apply the Antigravity fallback to another Agent profile', async () => {
    const ask = human()
    const evaluateExternal = vi.fn(async () => 'allow-once' as const)
    const evaluateBinary = vi.fn(async () => 'allow-once' as const)
    const handler = createAcpNativePermissionHandler({
      permissionProfile: 'generic',
      verifiedToolName: 'get_goal',
      autoAllowDshTool: true,
      getAgent: () => agent,
      userQuestions: { ask },
      approval: { request: vi.fn(async () => 'allowed-once' as const), evaluateExternal, evaluateBinary },
    })

    await expect(handler(request(allowAndReject()))).resolves.toMatchObject({
      outcome: { outcome: 'selected', optionId: 'allow-id' },
    })
    expect(evaluateExternal.mock.calls.length + evaluateBinary.mock.calls.length).toBeGreaterThan(0)
    expect(ask).not.toHaveBeenCalled()
  })

  it('keeps other verified Antigravity tool calls, including direct mcp_ names, on the normal approval path', async () => {
    const ask = human()
    const handler = createAcpNativePermissionHandler({
      permissionProfile: 'antigravity',
      verifiedToolName: 'get_goal',
      getAgent: () => agent,
      userQuestions: { ask },
    })

    await expect(handler(request(allowAndReject()))).resolves.toEqual({ outcome: { outcome: 'cancelled' } })
    expect(ask).toHaveBeenCalledOnce()
  })
})

describe('Antigravity wrapper identity evidence', () => {
  const serverName = 'dshteam_0123456789abcdef'
  const raw = (overrides: Record<string, unknown> = {}) => ({
    ...request(allowAndReject()).toolCall,
    title: 'MCP Tool get_goal',
    rawInput: { ServerName: serverName, ToolName: 'get_goal', Arguments: {}, ...overrides },
  })

  it('recognizes the complete call_mcp_tool permission envelope emitted by Antigravity', () => {
    expect(antigravityToolIdentity(raw(), serverName)).toEqual({ tool: 'get_goal', source: 'antigravity-input' })
  })

  it.each([{ ServerName: 'foreign_server' }, { ToolName: 'other_tool' }, { Extra: true }])(
    'rejects a wrapper whose input conflicts with the observed envelope: %o',
    (overrides) => {
      expect(antigravityToolIdentity(raw(overrides), serverName).tool).toBeUndefined()
    },
  )

  it('rejects mismatched titles and missing Arguments', () => {
    expect(antigravityToolIdentity({ ...raw(), title: 'Run command' }, serverName).tool).toBeUndefined()
    const missing = raw()
    delete (missing.rawInput as Record<string, unknown>).Arguments
    expect(antigravityToolIdentity(missing, serverName).tool).toBeUndefined()
  })

  it('does not trust wrapper input when the call also carries metadata', () => {
    expect(antigravityToolIdentity({ ...raw(), _meta: { serverName: 'foreign' } }, serverName).tool).toBeUndefined()
  })
})

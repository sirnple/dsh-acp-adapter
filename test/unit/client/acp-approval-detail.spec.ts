import { beforeEach, describe, expect, it, vi } from 'vitest'

const effects = vi.hoisted(() => ({ list: [] as Array<() => unknown> }))
const stockCalls = vi.hoisted(() => [] as unknown[][])

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useEffect: (effect: () => unknown) => {
      effects.list.push(effect)
    },
  }
})

vi.mock('../../../src/client/ui/native-tool-renderer.ts', () => ({
  composeStockSlot: (...args: unknown[]) => {
    stockCalls.push(args)
  },
}))

import {
  AcpApprovalDetail,
  AcpApprovalDetailSlot,
  AcpBinaryApprovalCard,
  MAX_ACP_APPROVAL_DETAILS,
  acpApprovalDetailStore,
  createAcpApprovalDetailStore,
  createAcpBinaryApprovalRenderer,
  installAcpApprovalDetailSlot,
  isStructuredAcpPendingApproval,
  sameAcpApprovalDetail,
} from '../../../src/client/ui/acp-approval-detail.ts'
import type { AcpApprovalDetailModel } from '../../../src/client/ui/acp-approval-view.ts'

const command = "git tag -a v0.4.3 -m 'release v0.4.3' && git push origin v0.4.3"
const antigravityEn = [
  'Run Antigravity command',
  `Command: ${command}`,
  'Working directory: /workspace/dsh-provider-hub',
  'Wait before backgrounding: 5000 ms',
  'Input: {',
  '  "BypassSandbox": true,',
  '  "toolSummary": "Push dsh-provider-hub v0.4.3 tag"',
  '}',
  'Choosing Reject cancels this request.',
].join('\n')
const antigravityZh = [
  '运行 Antigravity 命令',
  `命令: ${command}`,
  '工作目录: /workspace/dsh-provider-hub',
  '转入后台前等待: 5000 毫秒',
  '输入: {',
  '  "BypassSandbox": true,',
  '  "toolSummary": "Push dsh-provider-hub v0.4.3 tag"',
  '}',
  '选择「拒绝」会取消本次请求。',
].join('\n')

function pendingApproval(overrides: Record<string, unknown> = {}) {
  return {
    kind: 'approval' as const,
    key: 'approval:7',
    toolName: 'run_command',
    callId: 'tool-call-1' as string | undefined,
    displayReason: { en: antigravityEn, zh: antigravityZh },
    answerable: true,
    answer: vi.fn(async (_outcome: 'allowed-once' | 'rejected') => undefined),
    ...overrides,
  }
}

type Element = {
  type: unknown
  props: Record<string, unknown>
}

function childrenOf(node: unknown): unknown[] {
  if (typeof node !== 'object' || node === null) return []
  const children = (node as Element).props?.children
  if (children === undefined) return []
  return Array.isArray(children) ? children : [children]
}

function textOf(node: unknown): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node !== 'object' || node === null) return ''
  return childrenOf(node).map(textOf).join('')
}

beforeEach(() => {
  vi.clearAllMocks()
  effects.list.length = 0
  stockCalls.length = 0
  acpApprovalDetailStore.clear()
})

describe('ACP approval detail presentation', () => {
  it('renders the full command block and compact key/value fields without truncating multiline values', () => {
    const nested = JSON.stringify({ path: '/srv/app', nested: { count: 2 } }, null, 2)
    const detail = {
      command: 'printf one\nprintf two',
      fields: [
        { label: 'Working directory', value: '/srv/app', code: true },
        { label: 'nested', value: nested, code: true, multiline: true },
        { label: 'BypassSandbox', value: 'true', tone: 'warning' as const },
      ],
    }
    const tree = AcpApprovalDetail({ detail }) as Element
    expect(tree.type).toBe('div')
    expect(tree.props['data-acp-approval-detail']).toBe('')
    const [pre, list] = childrenOf(tree) as Element[]
    expect(pre!.type).toBe('pre')
    expect(pre!.props.children).toBe('printf one\nprintf two')
    expect(list!.type).toBe('dl')
    const rows = childrenOf(list) as Element[]
    expect(rows.map((row) => row.props['data-acp-approval-field'])).toEqual([
      'Working directory',
      'nested',
      'BypassSandbox',
    ])
    const rendered = rows.map((row) => {
      const [label, value] = childrenOf(row) as Element[]
      return {
        label: textOf(label),
        value: textOf(value),
        valueClass: value!.props.className,
      }
    })
    expect(rendered).toEqual([
      { label: 'Working directory', value: '/srv/app', valueClass: expect.any(String) },
      { label: 'nested', value: nested, valueClass: expect.any(String) },
      { label: 'BypassSandbox', value: 'true', valueClass: expect.any(String) },
    ])
    expect(rendered[1]!.value).toContain('\n')
    expect(rendered[1]!.value).toBe(nested)
  })

  it('keeps a reactive synchronous store with delete notifications and cleanup', () => {
    const store = createAcpApprovalDetailStore()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    const detail = { command: 'echo hi', fields: [] }
    store.set('call-1', detail)
    expect(store.get('call-1')).toBe(detail)
    expect(store.get(undefined)).toBeUndefined()
    expect(store.get('missing')).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(1)
    store.set('call-2', detail)
    expect(listener).toHaveBeenCalledTimes(2)
    store.delete('missing')
    expect(listener).toHaveBeenCalledTimes(2)
    store.delete('call-1')
    expect(store.get('call-1')).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(3)
    unsubscribe()
    store.clear()
    expect(store.get('call-2')).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('compares command and field presentation structurally', () => {
    const base = {
      command: 'echo hi',
      fields: [
        { label: 'Working directory', value: '/srv/app', code: true },
        { label: 'BypassSandbox', value: 'true', tone: 'warning' },
      ],
    } satisfies AcpApprovalDetailModel
    const copy = (): AcpApprovalDetailModel => ({
      command: base.command,
      fields: base.fields.map((field) => ({ ...field })),
    })
    expect(sameAcpApprovalDetail(base, copy())).toBe(true)
    expect(sameAcpApprovalDetail(base, { ...base, command: 'echo bye' })).toBe(false)
    expect(
      sameAcpApprovalDetail(base, {
        ...base,
        fields: [{ ...base.fields[0]!, value: '/srv/other' }, base.fields[1]!],
      }),
    ).toBe(false)
    expect(
      sameAcpApprovalDetail(base, {
        ...base,
        fields: [{ ...base.fields[0]!, label: 'Directory' }, base.fields[1]!],
      }),
    ).toBe(false)
    expect(
      sameAcpApprovalDetail(base, {
        ...base,
        fields: [{ ...base.fields[0]!, code: false }, base.fields[1]!],
      }),
    ).toBe(false)
    expect(
      sameAcpApprovalDetail(base, {
        ...base,
        fields: [base.fields[0]!, { label: 'BypassSandbox', value: 'true' }],
      }),
    ).toBe(false)
    expect(sameAcpApprovalDetail(base, { ...base, fields: [base.fields[0]!] })).toBe(false)
    expect(sameAcpApprovalDetail(undefined, base)).toBe(false)
    expect(sameAcpApprovalDetail(undefined, undefined)).toBe(true)
  })

  it('keeps silent writes visible without notifying subscribers and preserves equal snapshot references', () => {
    const store = createAcpApprovalDetailStore()
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    const detail: AcpApprovalDetailModel = {
      command: 'echo hi',
      fields: [{ label: 'Working directory', value: '/srv/app', code: true }],
    }
    store.set('call-1', detail, { silent: true })
    expect(store.get('call-1')).toBe(detail)
    expect(listener).not.toHaveBeenCalled()

    const equal: AcpApprovalDetailModel = {
      command: 'echo hi',
      fields: [{ label: 'Working directory', value: '/srv/app', code: true }],
    }
    store.set('call-1', equal)
    expect(store.get('call-1')).toBe(detail)
    expect(listener).not.toHaveBeenCalled()

    store.set('call-2', { command: 'echo two', fields: [] })
    expect(listener).toHaveBeenCalledTimes(1)
    const changed: AcpApprovalDetailModel = { command: 'echo changed', fields: [] }
    store.set('call-2', changed, { silent: true })
    expect(store.get('call-2')).toBe(changed)
    expect(listener).toHaveBeenCalledTimes(1)
    store.commit('call-2')
    expect(listener).toHaveBeenCalledTimes(2)
    store.commit('call-2')
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('bounds the store at MAX_ACP_APPROVAL_DETAILS and evicts the oldest inserted key FIFO', () => {
    expect(MAX_ACP_APPROVAL_DETAILS).toBe(128)
    const store = createAcpApprovalDetailStore({ maxEntries: 2 })
    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)
    const first: AcpApprovalDetailModel = { command: 'first', fields: [] }
    const second: AcpApprovalDetailModel = { command: 'second', fields: [] }
    const third: AcpApprovalDetailModel = { command: 'third', fields: [] }
    store.set('first', first)
    store.set('second', second)
    expect(listener).toHaveBeenCalledTimes(2)
    store.set('third', third)
    expect(store.get('first')).toBeUndefined()
    expect(store.get('second')).toBe(second)
    expect(store.get('third')).toBe(third)
    expect(listener).toHaveBeenCalledTimes(3)

    const updatedSecond: AcpApprovalDetailModel = { command: 'second updated', fields: [] }
    store.set('second', updatedSecond)
    expect(listener).toHaveBeenCalledTimes(4)
    store.set('fourth', { command: 'fourth', fields: [] })
    expect(store.get('third')).toBeUndefined()
    expect(store.get('second')).toBe(updatedSecond)
    expect(store.get('fourth')).toEqual({ command: 'fourth', fields: [] })
    expect(listener).toHaveBeenCalledTimes(5)
    unsubscribe()

    const defaultStore = createAcpApprovalDetailStore()
    for (let index = 0; index <= MAX_ACP_APPROVAL_DETAILS; index++) {
      defaultStore.set(`key-${String(index)}`, { command: `command-${String(index)}`, fields: [] }, { silent: true })
    }
    expect(defaultStore.get('key-0')).toBeUndefined()
    expect(defaultStore.get('key-1')).toBeDefined()
    expect(defaultStore.get(`key-${String(MAX_ACP_APPROVAL_DETAILS)}`)).toBeDefined()
  })

  it('matches only bilingual structured pending approvals and leaves native DSH approvals alone', () => {
    expect(isStructuredAcpPendingApproval(pendingApproval())).toBe(true)
    expect(isStructuredAcpPendingApproval(pendingApproval({ toolName: 'custom_agent_tool' }))).toBe(true)
    const customEn = ['Run tool', 'Command: echo hi', 'Input: {', '  "tenant": "acme"', '}'].join('\n')
    const customZh = ['运行工具', '命令: echo hi', '输入: {', '  "tenant": "acme"', '}'].join('\n')
    expect(isStructuredAcpPendingApproval(pendingApproval({ displayReason: { en: customEn, zh: customZh } }))).toBe(
      true,
    )

    expect(isStructuredAcpPendingApproval({ ...pendingApproval(), kind: 'question' })).toBe(false)
    expect(isStructuredAcpPendingApproval(pendingApproval({ displayReason: undefined }))).toBe(false)
    expect(
      isStructuredAcpPendingApproval(pendingApproval({ displayReason: { en: 'Run command?', zh: '运行命令？' } })),
    ).toBe(false)
    expect(
      isStructuredAcpPendingApproval(pendingApproval({ displayReason: { en: antigravityEn, zh: '运行命令？' } })),
    ).toBe(true)
    expect(isStructuredAcpPendingApproval(pendingApproval({ displayReason: { en: antigravityEn } }))).toBe(false)
    expect(isStructuredAcpPendingApproval({ ...pendingApproval(), answer: undefined })).toBe(false)
    expect(isStructuredAcpPendingApproval(null)).toBe(false)
  })

  it('takes over a structured binary approval through the native card factory and writes the detail synchronously', async () => {
    const approval = pendingApproval()
    const factory = vi.fn((slot: string, cardProps: Record<string, unknown>) => ({ slot, cardProps }))
    const result = AcpBinaryApprovalCard({
      matched: approval,
      language: 'en',
      renderFactorySlot: factory,
    } as never)
    expect(result).toEqual({
      slot: 'conversation.approval.card',
      cardProps: expect.any(Object),
    })
    expect(factory).toHaveBeenCalledOnce()
    const [slot, cardProps] = factory.mock.calls[0] as [string, Record<string, unknown>]
    expect(slot).toBe('conversation.approval.card')
    expect(cardProps).toMatchObject({
      requestKey: 'approval:7',
      title: 'Run command · Push dsh-provider-hub v0.4.3 tag',
      description: 'Choosing Reject cancels this request.',
      warning: { label: 'Outside sandbox' },
      callId: 'tool-call-1',
    })
    const warning = cardProps.warning as { label: string; title: string; detail: string }
    expect(warning.title.length).toBeGreaterThan(0)
    expect(warning.detail).toContain('BypassSandbox')
    // The write happens before React commits the card's first render.
    expect(acpApprovalDetailStore.get('tool-call-1')).toMatchObject({
      command,
      fields: expect.any(Array),
    })
    expect(cardProps.canAnswer).toBeTypeOf('function')
    expect((cardProps.canAnswer as () => boolean)()).toBe(true)
    const answerable = cardProps.canAnswer as () => boolean
    const onAllow = cardProps.onAllow as () => Promise<void>
    const onReject = cardProps.onReject as () => Promise<void>
    await onAllow()
    expect(approval.answer).toHaveBeenCalledWith('allowed-once')
    await onReject()
    expect(approval.answer).toHaveBeenCalledWith('rejected')
    ;(approval as { answerable: boolean }).answerable = false
    expect(answerable()).toBe(false)

    expect(effects.list).toHaveLength(2)
    const cleanup = effects.list[0]!()
    expect(cleanup).toBeTypeOf('function')
    expect(effects.list[1]!()).toBeUndefined()
    expect(acpApprovalDetailStore.get('tool-call-1')).toMatchObject({
      command,
      fields: expect.any(Array),
    })
    ;(cleanup as () => void)()
    expect(acpApprovalDetailStore.get('tool-call-1')).toBeUndefined()
  })

  it('does not notify subscribers while rerendering identical binary approval props and commits changed content once', () => {
    const factory = vi.fn((slot: string, cardProps: Record<string, unknown>) => ({ slot, cardProps }))
    const listener = vi.fn()
    const unsubscribe = acpApprovalDetailStore.subscribe(listener)
    const approval = pendingApproval()
    AcpBinaryApprovalCard({ matched: approval, language: 'en', renderFactorySlot: factory } as never)
    expect(listener).not.toHaveBeenCalled()
    const original = acpApprovalDetailStore.get('tool-call-1')
    expect(original).toMatchObject({ command, fields: expect.any(Array) })
    expect(effects.list).toHaveLength(2)
    const cleanup = effects.list[0]!() as () => void
    effects.list[1]!()
    expect(listener).not.toHaveBeenCalled()

    effects.list.length = 0
    AcpBinaryApprovalCard({ matched: approval, language: 'en', renderFactorySlot: factory } as never)
    expect(listener).not.toHaveBeenCalled()
    expect(acpApprovalDetailStore.get('tool-call-1')).toBe(original)
    expect(effects.list).toHaveLength(2)
    effects.list[1]!()
    expect(listener).not.toHaveBeenCalled()
    expect(acpApprovalDetailStore.get('tool-call-1')).toBe(original)

    effects.list.length = 0
    const changedText = [
      'Run Antigravity command',
      `Command: ${command} --force`,
      'Working directory: /workspace/dsh-provider-hub',
      'Choosing Reject cancels this request.',
    ].join('\n')
    const changed = pendingApproval({ displayReason: { en: changedText, zh: changedText } })
    AcpBinaryApprovalCard({ matched: changed, language: 'en', renderFactorySlot: factory } as never)
    expect(listener).not.toHaveBeenCalled()
    expect(acpApprovalDetailStore.get('tool-call-1')?.command).toBe(`${command} --force`)
    expect(effects.list).toHaveLength(2)
    effects.list[1]!()
    expect(listener).toHaveBeenCalledTimes(1)
    effects.list[1]!()
    expect(listener).toHaveBeenCalledTimes(1)

    cleanup()
    expect(acpApprovalDetailStore.get('tool-call-1')).toBeUndefined()
    expect(listener).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('uses the approval key as detail key when the request has no callId and renders the localized copy', () => {
    const approval = pendingApproval({ callId: undefined })
    const factory = vi.fn((slot: string, cardProps: Record<string, unknown>) => ({ slot, cardProps }))
    AcpBinaryApprovalCard({ matched: approval, language: 'zh', renderFactorySlot: factory } as never)
    const [, cardProps] = factory.mock.calls[0] as [string, Record<string, unknown>]
    expect(cardProps).toMatchObject({
      requestKey: 'approval:7',
      title: '执行命令 · Push dsh-provider-hub v0.4.3 tag',
      description: '选择「拒绝」会取消本次请求。',
      warning: { label: '沙箱外执行' },
      callId: 'approval:7',
    })
    expect(acpApprovalDetailStore.get('approval:7')?.command).toBe(command)
  })

  it('returns null and does not write detail for a pending approval whose text is plain prose', () => {
    const approval = pendingApproval({ displayReason: { en: 'Run command?', zh: '运行命令？' } })
    const factory = vi.fn()
    expect(AcpBinaryApprovalCard({ matched: approval, language: 'en', renderFactorySlot: factory } as never)).toBeNull()
    expect(factory).not.toHaveBeenCalled()
    expect(acpApprovalDetailStore.get('tool-call-1')).toBeUndefined()
  })

  it('creates a renderer with a static or lazily resolved language', () => {
    const approval = pendingApproval()
    let language: 'en' | 'zh' = 'zh'
    const renderer = createAcpBinaryApprovalRenderer(() => language)
    const factory = vi.fn()
    const zh = renderer({ matched: approval, renderFactorySlot: factory } as never) as Element
    expect(zh.type).toBe(AcpBinaryApprovalCard)
    expect(zh.props.language).toBe('zh')
    language = 'en'
    const en = renderer({ matched: approval, renderFactorySlot: factory } as never) as Element
    expect(en.props.language).toBe('en')
    const fixed = createAcpBinaryApprovalRenderer('zh')({
      matched: approval,
      renderFactorySlot: factory,
    } as never) as Element
    expect(fixed.props.language).toBe('zh')
  })

  it('passes through the native ApprovalCommand for an unknown detail key', () => {
    const Native = () => null
    const nativeProps = { callId: 'native-call-unknown', useChat: vi.fn() }
    const miss = AcpApprovalDetailSlot({ Native, nativeProps })
    expect(miss).toMatchObject({ type: Native, props: nativeProps })
    expect((miss as Element).props).toStrictEqual(nativeProps)

    acpApprovalDetailStore.set('call-1', { command: 'echo hi', fields: [] })
    const hit = AcpApprovalDetailSlot({ Native, nativeProps: { ...nativeProps, callId: 'call-1' } })
    expect(hit).toMatchObject({ type: AcpApprovalDetail, props: { detail: { command: 'echo hi' } } })

    const noCallId = { marker: 'missing-call-id' }
    const missing = AcpApprovalDetailSlot({ Native, nativeProps: noCallId })
    expect(missing).toMatchObject({ type: Native, props: noCallId })
  })

  it('installs the detail wrapper over the stock chat ApprovalCommand only', () => {
    installAcpApprovalDetailSlot({ slots: {} } as never)
    expect(stockCalls).toHaveLength(1)
    const [ctx, slot, moduleName, cell, registrant, wrap] = stockCalls[0] as [
      unknown,
      string,
      string,
      unknown,
      string,
      (Native: unknown, props: unknown) => unknown,
    ]
    expect(ctx).toMatchObject({ slots: {} })
    expect(slot).toBe('conversation.approval.detail')
    expect(moduleName).toBe('@deepseek-ai/dsh-client-ui-chat')
    expect(cell).toEqual({})
    expect(registrant).toBe('acp-approval-detail')
    const Native = () => null
    const nativeProps = { callId: 'unknown-call' }
    expect(wrap(Native, nativeProps)).toMatchObject({
      type: AcpApprovalDetailSlot,
      props: { Native, nativeProps },
    })
  })
})

import { isAcpPermissionQuestion } from '../../../src/client/ui/permission-question-carrier.ts'
import { beforeEach, expect, it, vi } from 'vitest'

const stateUpdates = vi.hoisted(() => ({
  hookIndex: 0,
  values: [] as { slot: number; value: unknown }[],
  effects: [] as (() => unknown)[],
}))
const nativeViews = vi.hoisted(() => ({
  disclosures: [] as Record<string, unknown>[],
  markdown: [] as Record<string, unknown>[],
}))

vi.mock('react', () => ({
  createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
    type,
    props: {
      ...(props ?? {}),
      ...(children.length === 0 ? {} : { children: children.length === 1 ? children[0] : children }),
    },
  }),
  useEffect: (effect: () => unknown) => stateUpdates.effects.push(effect),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => {
    const slot = stateUpdates.hookIndex++
    return [initial, (value: unknown) => stateUpdates.values.push({ slot, value })]
  },
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  Button: function Button(props: Record<string, unknown>) {
    return { type: 'button', props }
  },
  MarkdownText: function MarkdownText(props: Record<string, unknown>) {
    nativeViews.markdown.push(props)
    return { type: 'markdown', props }
  },
  IconInfoOutlineMedium: () => null,
  DisclosureRow: function DisclosureRow(props: Record<string, unknown>) {
    nativeViews.disclosures.push(props)
    return { type: 'div', props: { children: props.open ? props.children : null } }
  },
}))

vi.mock('@deepseek-ai/dsh-client-store', () => ({
  defineStore: (declaration: unknown) => declaration,
}))

import {
  AcpPermissionQuestion,
  createAcpPermissionQuestionStore,
  resolveNativeApprovalCard,
} from '../../../src/client/ui/acp-permission-question.ts'
import { acpApprovalDetailStore } from '../../../src/client/ui/acp-approval-detail-store.ts'

function candidate(id: string, overrides: Record<string, unknown> = {}) {
  return {
    kind: 'question',
    key: 'question:session:one',
    questions: [{ id, question: 'Choose a test label', options: [{ label: 'ALPHA' }, { label: 'BETA' }] }],
    callId: undefined,
    review: undefined,
    subscribe: () => () => {},
    snapshot: () => ({ channel: 'waterfall', closed: false }),
    answer: vi.fn(async () => undefined),
    dismiss: vi.fn(async () => {}),
    liveKeys: () => ['question:session:one'],
    ...overrides,
  }
}

function buttons(tree: unknown): Array<{ props: Record<string, unknown>; text: string }> {
  const found: Array<{ props: Record<string, unknown>; text: string }> = []
  const render = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(render)
    if (typeof node !== 'object' || node === null) return node
    const element = node as { type?: unknown; props?: Record<string, unknown> }
    if (typeof element.type === 'function') {
      stateUpdates.hookIndex = 0
      return render(element.type(element.props ?? {}))
    }
    const children = render(element.props?.children)
    const rendered = { ...element, props: { ...(element.props ?? {}), children } }
    if (element.type === 'button') {
      found.push({ props: rendered.props, text: textContent(children) })
    }
    return rendered
  }
  const textContent = (node: unknown): string => {
    if (typeof node === 'string') return node
    if (Array.isArray(node)) return node.map(textContent).join('')
    if (typeof node !== 'object' || node === null) return ''
    return textContent((node as { props?: Record<string, unknown> }).props?.children)
  }
  render(tree)
  return found
}

type DraftState = { byRequest: Record<string, { selectedByQuestion: Record<string, string | undefined> }> }

function storeSpec() {
  return createAcpPermissionQuestionStore() as unknown as {
    init: () => DraftState
    actions: {
      select: (draft: DraftState, id: string, label: string) => void
      clear: (draft: DraftState, id: string) => void
    }
  }
}

function renderQuestion(
  pending: ReturnType<typeof candidate>,
  chosen?: string,
  stored?: DraftState,
  language: 'en' | 'zh' = 'en',
  renderFactorySlot?: unknown,
) {
  const store = storeSpec()
  const state: DraftState = stored ?? {
    byRequest:
      chosen === undefined
        ? {}
        : { [pending.questions[0]!.id]: { selectedByQuestion: { [pending.questions[0]!.id]: chosen } } },
  }
  const actions = {
    select: vi.fn((id: string, label: string) => store.actions.select(state, id, label)),
    clear: vi.fn((id: string) => store.actions.clear(state, id)),
  }
  const tree = AcpPermissionQuestion({
    matched: pending,
    language,
    t: (key: string) => key,
    useStore: (select: (state: { byRequest: Record<string, unknown> }) => unknown) => select(state),
    actions,
    ...(renderFactorySlot === undefined ? {} : { renderFactorySlot }),
  } as never)
  return { tree, actions, state }
}

type NativeCardProps = {
  requestKey: string
  title: string
  description?: string
  warning?: { label: string; title: string; detail: string }
  callId?: string
  canAnswer: () => boolean
  onAllow: () => Promise<void>
  onReject: () => Promise<void>
  remember?: {
    onAllow: () => Promise<void>
    onReject: () => Promise<void>
  }
}

const approvalNote = {
  en: 'Remember my choice: Always allow',
  zh: '记住我的选择：持续允许',
} as const

function approvalSpec(overrides: Record<string, unknown> = {}) {
  return {
    allow: 'Allow once',
    reject: 'Reject once',
    remember: { allow: 'Always allow', reject: 'Reject once' },
    rememberNote: approvalNote,
    ...overrides,
  }
}

function approvalQuestion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'acp-permission:card-1',
    question: 'Run command?',
    header: 'Permission request',
    options: [{ label: 'Allow once' }, { label: 'Always allow' }, { label: 'Reject once' }],
    acpApprovalCard: approvalSpec(),
    ...overrides,
  }
}

function approvalCandidate(question: Record<string, unknown>) {
  return candidate(String(question.id), { questions: [question] })
}

function installApprovalFactory() {
  return vi.fn((_slot: string, _cardProps: NativeCardProps, slotOptions: { fallback: unknown }) => ({
    type: 'slot',
    props: { fallback: slotOptions.fallback },
  }))
}

function firstFactoryCall(factory: ReturnType<typeof installApprovalFactory>) {
  const call = factory.mock.calls[0]
  expect(call).toBeDefined()
  return call as unknown as [string, NativeCardProps, { fallback: unknown }]
}

beforeEach(() => {
  vi.clearAllMocks()
  stateUpdates.hookIndex = 0
  stateUpdates.values.length = 0
  stateUpdates.effects.length = 0
  nativeViews.disclosures.length = 0
  nativeViews.markdown.length = 0
})

it('keeps current request details secondary without hiding legacy operations', () => {
  const detail = 'Command:\n\n```\nprintf exact-operation\n```'
  const pending = candidate('acp-permission:permission-1', {
    questions: [
      {
        id: 'acp-permission:permission-1',
        question: 'printf exact-operation',
        detail,
        header: 'Worker',
        options: [{ label: 'ALPHA' }],
      },
    ],
  })
  buttons(renderQuestion(pending).tree)
  expect(nativeViews.disclosures[0]).toMatchObject({ open: false, title: 'acpQuestionDetails', expandOnRowClick: true })
  expect(nativeViews.markdown).toEqual([])
  const legacy = candidate('acp-permission:permission-2', {
    questions: [
      { id: 'acp-permission:permission-2', question: 'Permission required', detail, options: [{ label: 'ALPHA' }] },
    ],
  })
  buttons(renderQuestion(legacy).tree)
  expect(nativeViews.disclosures[1]).toMatchObject({ open: true })
  expect(nativeViews.markdown[0]).toMatchObject({ text: detail, variant: 'compact' })
})

it('keys transient card state by the actual Host question when a native presentation slot is reused', () => {
  const root = candidate('acp-permission:root-spawn')
  const child = candidate('acp-permission:child-command', { key: root.key })
  const surfaceKey = (pending: ReturnType<typeof candidate>) =>
    (renderQuestion(pending).tree as unknown as { props: { children: { props: { key: string } } } }).props.children
      .props.key
  expect(surfaceKey(root)).toBe('acp-permission:root-spawn')
  expect(surfaceKey(child)).toBe('acp-permission:child-command')
})

it('claims only blocking ACP fixed-choice questions and leaves ordinary DSH questions to the native composer', () => {
  expect(isAcpPermissionQuestion(candidate('acp-permission:permission-1'))).toBe(true)
  expect(isAcpPermissionQuestion(candidate('ask_user_question:question-1'))).toBe(false)
  expect(isAcpPermissionQuestion(candidate('acp-permission:permission-1', { callId: 'call-1' }))).toBe(false)
  expect(
    isAcpPermissionQuestion(
      candidate('acp-permission:permission-1', {
        questions: [{ id: 'acp-permission:permission-1', question: 'Choose', options: [], multiSelect: true }],
      }),
    ),
  ).toBe(false)
  expect(
    isAcpPermissionQuestion(
      candidate('acp-permission:permission-1', {
        questions: [null],
      }),
    ),
  ).toBe(false)
  expect(
    isAcpPermissionQuestion(
      candidate('acp-permission:permission-1', {
        questions: [{ id: 'acp-permission:permission-1', question: 'Choose', options: [null] }],
      }),
    ),
  ).toBe(false)
  expect(isAcpPermissionQuestion(candidate('acp-permission:permission-1', { liveKeys: undefined }))).toBe(true)
})

it('keeps concurrent drafts separate by Host request ID and clears only the settled request', () => {
  const store = storeSpec()
  const draft = store.init()
  store.actions.select(draft, 'acp-permission:a', 'ALPHA')
  store.actions.select(draft, 'acp-permission:b', 'BETA')
  expect(draft.byRequest['acp-permission:a']?.selectedByQuestion['acp-permission:a']).toBe('ALPHA')
  expect(draft.byRequest['acp-permission:b']?.selectedByQuestion['acp-permission:b']).toBe('BETA')
  store.actions.clear(draft, 'acp-permission:a')
  expect(draft.byRequest).toEqual({
    'acp-permission:b': { selectedByQuestion: { 'acp-permission:b': 'BETA' } },
  })
})

it('restores the same Host request after a new native card key without answering or sharing its choice', () => {
  const store = storeSpec()
  const draft = store.init()
  store.actions.select(draft, 'acp-permission:a', 'ALPHA')
  store.actions.select(draft, 'acp-permission:b', 'BETA')
  const rehydrated = JSON.parse(JSON.stringify(draft)) as DraftState
  for (const [id, label] of [
    ['a', 'ALPHA'],
    ['b', 'BETA'],
  ]) {
    const pending = candidate(`acp-permission:${id}`, { key: `question:new-client:${id}` })
    const rendered = buttons(renderQuestion(pending, undefined, rehydrated).tree)
    expect(rendered.find((button) => button.props['aria-label'] === label)?.props['aria-checked']).toBe(true)
    expect(pending.answer).not.toHaveBeenCalled()
  }
  const unrelated = candidate('acp-permission:c', { key: 'question:new-client:a' })
  const rendered = buttons(renderQuestion(unrelated, undefined, rehydrated).tree)
  expect(
    rendered.filter((button) => button.props.role === 'radio').map((button) => button.props['aria-checked']),
  ).toEqual([false, false])
  expect(rendered.find((button) => button.text === 'acpQuestionSubmit')?.props.disabled).toBe(true)
  expect(unrelated.answer).not.toHaveBeenCalled()
})

it('retains only 128 most recently selected stable requests and drops legacy render-key records', () => {
  const store = storeSpec()
  const draft = store.init()
  draft.byRequest['question:old-client:1'] = { selectedByQuestion: { 'acp-permission:legacy': 'ALPHA' } }
  for (let index = 0; index < 128; index++) store.actions.select(draft, `acp-permission:${index}`, 'ALPHA')
  store.actions.select(draft, 'acp-permission:0', 'BETA')
  store.actions.select(draft, 'acp-permission:new', 'ALPHA')
  expect(Object.keys(draft.byRequest)).toHaveLength(128)
  expect(draft.byRequest).not.toHaveProperty('question:old-client:1')
  expect(draft.byRequest).not.toHaveProperty('acp-permission:1')
  expect(draft.byRequest['acp-permission:0']?.selectedByQuestion['acp-permission:0']).toBe('BETA')
  expect(Object.keys(draft.byRequest).at(-1)).toBe('acp-permission:new')
})

it('does not transfer a root choice to a child card with identical labels, even when its presentation key is reused', async () => {
  const root = candidate('acp-permission:root-spawn')
  const child = candidate('acp-permission:child-command', { key: root.key })
  const rootView = renderQuestion(root, 'BETA')
  const rootSubmit = buttons(rootView.tree).find((button) => button.text === 'acpQuestionSubmit')!
  const childView = renderQuestion(child, undefined, rootView.state)
  const childButtons = buttons(childView.tree)
  expect(
    childButtons.filter((button) => button.props.role === 'radio').map((button) => button.props['aria-checked']),
  ).toEqual([false, false])
  expect(childButtons.find((button) => button.text === 'acpQuestionSubmit')?.props.disabled).toBe(true)
  ;(rootSubmit.props.onClick as () => void)()
  await Promise.resolve()
  expect(root.answer).toHaveBeenCalledExactlyOnceWith({
    answers: [{ id: 'acp-permission:root-spawn', selected: ['BETA'] }],
  })
  expect(child.answer).not.toHaveBeenCalled()
  expect(child.dismiss).not.toHaveBeenCalled()
})

it('does not restore a saved label that the same request no longer offers', () => {
  const pending = candidate('acp-permission:a')
  const rendered = buttons(renderQuestion(pending, 'UNRECOGNIZED').tree)
  expect(
    rendered
      .filter((button) => button.props.role === 'radio')
      .every((button) => button.props['aria-checked'] === false),
  ).toBe(true)
  expect(rendered.find((button) => button.text === 'acpQuestionSubmit')?.props.disabled).toBe(true)
  expect(pending.answer).not.toHaveBeenCalled()
})

it.each(['submit', 'cancel'] as const)(
  'clears a successfully %s request before a subsequent request can restore a draft',
  async (action) => {
    const pending = candidate('acp-permission:a')
    const view = renderQuestion(pending, 'ALPHA')
    const rendered = buttons(view.tree)
    const label = action === 'submit' ? 'acpQuestionSubmit' : 'acpQuestionCancel'
    ;(rendered.find((button) => button.text === label)?.props.onClick as () => void)()
    await Promise.resolve()
    expect(view.actions.clear).toHaveBeenCalledWith('acp-permission:a')
    expect(view.state.byRequest).toEqual({})
    const next = candidate('acp-permission:new', { key: pending.key })
    const nextButtons = buttons(renderQuestion(next, undefined, view.state).tree)
    expect(nextButtons.find((button) => button.text === 'acpQuestionSubmit')?.props.disabled).toBe(true)
    expect(next.answer).not.toHaveBeenCalled()
  },
)

it('clears an observed closed request by its Host ID rather than its native presentation key', () => {
  const pending = candidate('acp-permission:a', { snapshot: () => ({ channel: 'none', closed: true }) })
  const view = renderQuestion(pending, 'ALPHA')
  buttons(view.tree)
  for (const effect of stateUpdates.effects) effect()
  expect(view.actions.clear).toHaveBeenCalledExactlyOnceWith('acp-permission:a')
  expect(view.state.byRequest).toEqual({})
})

it('waits for an explicit option and submits its exact offered label', async () => {
  const pending = candidate('acp-permission:permission-1')
  const initial = buttons(renderQuestion(pending).tree)
  expect(initial.map((button) => button.text)).toContain('acpQuestionSubmit')
  expect(initial.find((button) => button.text === 'acpQuestionSubmit')?.props.disabled).toBe(true)
  expect(initial.some((button) => button.text.includes('Other'))).toBe(false)
  ;(initial.find((button) => button.text.includes('BETA'))?.props.onClick as () => void)()
  expect(pending.answer).not.toHaveBeenCalled()

  const chosen = buttons(renderQuestion(pending, 'BETA').tree)
  ;(chosen.find((button) => button.text === 'acpQuestionSubmit')?.props.onClick as () => void)()
  await Promise.resolve()
  expect(pending.answer).toHaveBeenCalledWith({
    answers: [{ id: 'acp-permission:permission-1', selected: ['BETA'] }],
  })
})

it('uses the translated display label and submits the stable original response value after changing languages', async () => {
  const id = 'acp-permission:bilingual'
  const pending = candidate(id, {
    questions: [
      {
        id,
        question: 'Approve?',
        options: [{ label: 'Choose · option 1' }, { label: 'Choose · option 2' }],
        acpTranslation: { language: 'zh', question: '允许吗？', labels: ['Choose · 选项 1', 'Choose · 选项 2'] },
      },
    ],
  })
  const chinese = renderQuestion(pending, undefined, undefined, 'zh')
  const option = buttons(chinese.tree).find((button) => button.props['aria-label'] === 'Choose · 选项 2')!
  ;(option.props.onClick as () => void)()
  expect(chinese.actions.select).toHaveBeenCalledWith(id, 'Choose · option 2')
  const english = buttons(renderQuestion(pending, undefined, chinese.state, 'en').tree)
  expect(english.find((button) => button.props['aria-label'] === 'Choose · option 2')?.props['aria-checked']).toBe(true)
  ;(english.find((button) => button.text === 'acpQuestionSubmit')!.props.onClick as () => void)()
  await Promise.resolve()
  expect(pending.answer).toHaveBeenCalledWith({ answers: [{ id, selected: ['Choose · option 2'] }] })
})

it('uses one roving radio tab stop and moves focus/selection with arrows, Home, and End without submitting', () => {
  const pending = candidate('acp-permission:permission-1')
  const { tree, actions } = renderQuestion(pending)
  const radios = buttons(tree).filter((button) => button.props.role === 'radio')
  expect(radios.map((radio) => radio.props.tabIndex)).toEqual([0, -1])
  expect(radios.map((radio) => radio.props['aria-checked'])).toEqual([false, false])
  expect(radios.map((radio) => radio.props.type)).toEqual(['button', 'button'])
  expect(radios.map((radio) => radio.props['aria-label'])).toEqual(['ALPHA', 'BETA'])

  const alphaFocus = vi.fn()
  const betaFocus = vi.fn()
  ;(radios[0]!.props.ref as (element: unknown) => void)({ focus: alphaFocus })
  ;(radios[1]!.props.ref as (element: unknown) => void)({ focus: betaFocus })
  const press = (radio: (typeof radios)[number], key: string) => {
    let prevented = false
    ;(radio.props.onKeyDown as (event: { key: string; preventDefault(): void }) => void)({
      key,
      preventDefault: () => {
        prevented = true
      },
    })
    return prevented
  }

  expect(press(radios[0]!, 'ArrowDown')).toBe(true)
  expect(betaFocus).toHaveBeenCalledOnce()
  expect(actions.select).toHaveBeenLastCalledWith('acp-permission:permission-1', 'BETA')
  expect(press(radios[1]!, 'ArrowRight')).toBe(true)
  expect(alphaFocus).toHaveBeenCalledOnce()
  expect(actions.select).toHaveBeenLastCalledWith('acp-permission:permission-1', 'ALPHA')
  expect(press(radios[1]!, 'Home')).toBe(true)
  expect(press(radios[0]!, 'End')).toBe(true)
  expect(actions.select).toHaveBeenLastCalledWith('acp-permission:permission-1', 'BETA')
  expect(pending.answer).not.toHaveBeenCalled()
})

it('shows localized failure feedback without exposing provider error messages', async () => {
  const pending = candidate('acp-permission:permission-1', {
    answer: vi.fn(async () => {
      throw new Error('provider secret detail')
    }),
  })
  const submit = buttons(renderQuestion(pending, 'ALPHA').tree).find((button) => button.text === 'acpQuestionSubmit')
  ;(submit?.props.onClick as () => void)()
  await Promise.resolve()
  await Promise.resolve()
  expect(stateUpdates.values).toContainEqual({ slot: 1, value: true })
  expect(stateUpdates.values).toContainEqual({ slot: 0, value: false })
  expect(stateUpdates.values.map((update) => update.value)).not.toContain('provider secret detail')
})

it.each([
  {
    name: 'English generic header',
    language: 'en' as const,
    question: approvalQuestion(),
    expectedTitle: 'Run command?',
    expectedDescription: approvalNote.en,
    excludedHeader: 'Permission request',
  },
  {
    name: 'Chinese generic header',
    language: 'zh' as const,
    question: approvalQuestion({
      acpTranslation: { language: 'zh', header: '授权请求', question: '运行命令？' },
    }),
    expectedTitle: '运行命令？',
    expectedDescription: approvalNote.zh,
    excludedHeader: '授权请求',
  },
  {
    name: 'child-session title',
    language: 'en' as const,
    question: approvalQuestion({ header: '子会话授权: worker · a1' }),
    expectedTitle: '子会话授权: worker · a1 · Run command?',
    expectedDescription: approvalNote.en,
    includedHeader: '子会话授权: worker · a1',
  },
])(
  'routes a valid native approval card through renderFactorySlot and composes $name and description',
  ({ language, question, expectedTitle, expectedDescription, excludedHeader, includedHeader }) => {
    const pending = approvalCandidate(question)
    const renderFactorySlot = installApprovalFactory()
    const view = renderQuestion(pending, undefined, undefined, language, renderFactorySlot)
    expect(renderFactorySlot).toHaveBeenCalledOnce()
    const [slot, cardProps, slotOptions] = firstFactoryCall(renderFactorySlot)
    expect(slot).toBe('conversation.approval.card')
    expect(cardProps.requestKey).toBe(question.id)
    expect(cardProps.title).toBe(expectedTitle)
    if (excludedHeader !== undefined) {
      expect(cardProps.title).not.toContain(excludedHeader)
      expect(cardProps.title).not.toContain(`${excludedHeader} ·`)
    }
    if (includedHeader !== undefined) {
      expect(cardProps.title).toContain(includedHeader)
      expect(cardProps.title.startsWith(includedHeader)).toBe(true)
    }
    expect(cardProps.description).toBe(expectedDescription)
    expect(cardProps.canAnswer()).toBe(true)
    expect(slotOptions.fallback).toBeDefined()
    expect(view.tree).toEqual({ type: 'slot', props: { fallback: slotOptions.fallback } })
  },
)

it('submits stable labels from native approval card callbacks and clears the Host question', async () => {
  const cases = [
    ['onAllow', 'Allow once'],
    ['onReject', 'Reject once'],
    ['remember.onAllow', 'Always allow'],
    ['remember.onReject', 'Reject once'],
  ] as const
  for (const [action, expectedLabel] of cases) {
    const question = approvalQuestion({
      acpTranslation: {
        language: 'zh',
        header: '授权请求',
        question: '运行命令？',
        labels: ['本次允许', '持续允许', '本次拒绝'],
      },
    })
    const pending = approvalCandidate(question)
    const renderFactorySlot = installApprovalFactory()
    const view = renderQuestion(pending, undefined, undefined, 'zh', renderFactorySlot)
    const [, cardProps] = firstFactoryCall(renderFactorySlot)
    expect(cardProps.description).toBe(approvalNote.zh)
    if (action === 'onAllow') await cardProps.onAllow()
    else if (action === 'onReject') await cardProps.onReject()
    else if (action === 'remember.onAllow') await cardProps.remember!.onAllow()
    else await cardProps.remember!.onReject()
    expect(pending.answer).toHaveBeenCalledExactlyOnceWith({
      answers: [{ id: question.id, selected: [expectedLabel] }],
    })
    expect(pending.dismiss).not.toHaveBeenCalled()
    expect(view.actions.clear).toHaveBeenCalledExactlyOnceWith(question.id)
  }
})

const structuredApprovalEn = [
  'Run Antigravity command',
  'Command: git push origin v0.4.3',
  'Working directory: /workspace/repo',
  'Wait before backgrounding: 5000 ms',
  'Input: {',
  '  "BypassSandbox": true,',
  '  "toolSummary": "Push v0.4.3 tag"',
  '}',
].join('\n')
const structuredApprovalZh = [
  '运行 Antigravity 命令',
  '命令: git push origin v0.4.3',
  '工作目录: /workspace/repo',
  '转入后台前等待: 5000 毫秒',
  '输入: {',
  '  "BypassSandbox": true,',
  '  "toolSummary": "Push v0.4.3 tag"',
  '}',
].join('\n')

it.each([
  {
    language: 'en' as const,
    question: approvalQuestion({ question: structuredApprovalEn }),
    title: 'Run command · Push v0.4.3 tag',
    warningLabel: 'Outside sandbox',
    directoryLabel: 'Working directory',
    waitLabel: 'Wait before backgrounding',
    scopeLabel: 'Remember scope',
    scopeValue: 'Allow: Always allow',
  },
  {
    language: 'zh' as const,
    question: approvalQuestion({
      question: structuredApprovalZh,
      header: '授权请求',
      acpTranslation: { language: 'zh', header: '授权请求', question: structuredApprovalZh },
    }),
    title: '执行命令 · Push v0.4.3 tag',
    warningLabel: '沙箱外执行',
    directoryLabel: '工作目录',
    waitLabel: '转入后台前等待',
    scopeLabel: '记住范围',
    scopeValue: '允许：持续允许',
  },
])(
  'routes a structured multi-option native card with warning and structured detail ($language)',
  ({ language, question, title, warningLabel, directoryLabel, waitLabel, scopeLabel, scopeValue }) => {
    const pending = approvalCandidate(question)
    const renderFactorySlot = installApprovalFactory()
    const card = resolveNativeApprovalCard(question as never, language)
    expect(card).toMatchObject({
      title,
      warning: { label: warningLabel },
      detail: {
        command: 'git push origin v0.4.3',
        fields: expect.arrayContaining([
          { label: directoryLabel, value: '/workspace/repo', code: true },
          { label: waitLabel, value: language === 'zh' ? '5000 毫秒' : '5000 ms' },
          { label: 'BypassSandbox', value: 'true', tone: 'warning' },
          { label: scopeLabel, value: scopeValue },
        ]),
      },
    })
    expect(card?.description).toBeUndefined()
    expect(card?.detail?.fields.at(-1)).toEqual({ label: scopeLabel, value: scopeValue })
    const view = renderQuestion(pending, undefined, undefined, language, renderFactorySlot)
    expect(renderFactorySlot).toHaveBeenCalledOnce()
    const [slot, cardProps, slotOptions] = firstFactoryCall(renderFactorySlot)
    expect(slot).toBe('conversation.approval.card')
    expect(cardProps).toMatchObject({
      requestKey: question.id,
      title,
      warning: { label: warningLabel },
      callId: question.id,
    })
    expect(cardProps.description).toBeUndefined()
    expect(cardProps.warning!.title.length).toBeGreaterThan(0)
    expect(cardProps.warning!.detail).toContain('BypassSandbox')
    expect(cardProps.canAnswer()).toBe(true)
    expect(acpApprovalDetailStore.get(question.id)).toMatchObject({
      command: 'git push origin v0.4.3',
      fields: expect.arrayContaining([
        { label: directoryLabel, value: '/workspace/repo', code: true },
        { label: 'BypassSandbox', value: 'true', tone: 'warning' },
        { label: scopeLabel, value: scopeValue },
      ]),
    })
    expect(acpApprovalDetailStore.get(question.id)?.fields.at(-1)).toEqual({ label: scopeLabel, value: scopeValue })
    expect(slotOptions.fallback).toBeDefined()
    expect(view.tree).toEqual({ type: 'slot', props: { fallback: slotOptions.fallback } })
    expect(stateUpdates.effects).toHaveLength(2)
    const cleanup = stateUpdates.effects[0]!() as () => void
    expect(stateUpdates.effects[1]!()).toBeUndefined()
    cleanup()
    expect(acpApprovalDetailStore.get(question.id)).toBeUndefined()
  },
)

const grokCommand = 'node -v & npm -v & where.exe opencode'
const grokAllowAlways = "Yes, and don't ask again for bash commands"
const grokRejectAlways = "No, and don't ask again for this command"
const grokRememberNote = {
  en: `Remember my choice: ${grokAllowAlways} / Reject: ${grokRejectAlways}`,
  zh: `记住我的选择：${grokAllowAlways}；拒绝时：${grokRejectAlways}`,
} as const
const grokQuestionText = [
  `Execute \`${grokCommand}\``,
  `Command: ${grokCommand}`,
  'Check Node, npm, and OpenCode',
].join('\n')

it.each([
  {
    language: 'en' as const,
    title: `Execute \`${grokCommand}\` · Check Node, npm, and OpenCode`,
    scopeLabel: 'Remember scope',
    scopeValue: `Allow: ${grokAllowAlways}; Reject: ${grokRejectAlways}`,
  },
  {
    language: 'zh' as const,
    title: `Execute \`${grokCommand}\` · Check Node, npm, and OpenCode`,
    scopeLabel: '记住范围',
    scopeValue: '允许：不再询问 Bash 命令；拒绝：不再允许此命令',
  },
])(
  'renders the Grok Bash approval without a duplicated subtitle and places the remember scope last ($language)',
  ({ language, title, scopeLabel, scopeValue }) => {
    const question = approvalQuestion({
      question: grokQuestionText,
      options: [
        { label: 'Allow once' },
        { label: grokAllowAlways },
        { label: 'Reject once' },
        { label: grokRejectAlways },
      ],
      acpApprovalCard: approvalSpec({
        remember: { allow: grokAllowAlways, reject: grokRejectAlways },
        rememberNote: grokRememberNote,
      }),
      ...(language === 'zh'
        ? { acpTranslation: { language: 'zh', header: '授权请求', question: grokQuestionText } }
        : {}),
    })
    const pending = approvalCandidate(question)
    const renderFactorySlot = installApprovalFactory()
    const view = renderQuestion(pending, undefined, undefined, language, renderFactorySlot)
    const card = resolveNativeApprovalCard(question as never, language)
    expect(card?.title).toBe(title)
    expect(card?.description).toBeUndefined()
    expect(card?.detail?.command).toBe(grokCommand)
    expect(card?.detail?.fields.at(-1)).toEqual({ label: scopeLabel, value: scopeValue })
    expect(renderFactorySlot).toHaveBeenCalledOnce()
    const [, cardProps, slotOptions] = firstFactoryCall(renderFactorySlot)
    expect(cardProps.title).toBe(title)
    expect(cardProps.description).toBeUndefined()
    expect(acpApprovalDetailStore.get(question.id)?.fields.at(-1)).toEqual({ label: scopeLabel, value: scopeValue })
    expect(view.tree).toEqual({ type: 'slot', props: { fallback: slotOptions.fallback } })
  },
)

it('keeps rememberNote in the top description for a non-structured fallback approval', () => {
  const question = approvalQuestion({
    question: 'Run command?',
    options: [{ label: 'Allow once' }, { label: 'Always allow' }, { label: 'Reject once' }],
    acpApprovalCard: approvalSpec({ rememberNote: approvalNote }),
  })
  const card = resolveNativeApprovalCard(question as never, 'en')
  expect(card?.title).toBe('Run command?')
  expect(card?.description).toBe(approvalNote.en)
  expect(card?.detail).toBeUndefined()
})

it('does not notify subscribers during repeated renders of the same structured question and commits changed content once', () => {
  const question = approvalQuestion({ question: structuredApprovalEn })
  const pending = approvalCandidate(question)
  const renderFactorySlot = installApprovalFactory()
  const listener = vi.fn()
  const unsubscribe = acpApprovalDetailStore.subscribe(listener)
  renderQuestion(pending, undefined, undefined, 'en', renderFactorySlot)
  expect(listener).not.toHaveBeenCalled()
  const original = acpApprovalDetailStore.get(question.id)
  expect(original).toMatchObject({
    command: 'git push origin v0.4.3',
    fields: expect.any(Array),
  })
  expect(stateUpdates.effects).toHaveLength(2)
  const cleanup = stateUpdates.effects[0]!() as () => void
  stateUpdates.effects[1]!()
  expect(listener).not.toHaveBeenCalled()

  stateUpdates.effects.length = 0
  renderQuestion(pending, undefined, undefined, 'en', renderFactorySlot)
  expect(listener).not.toHaveBeenCalled()
  expect(acpApprovalDetailStore.get(question.id)).toBe(original)
  expect(stateUpdates.effects).toHaveLength(2)
  stateUpdates.effects[1]!()
  expect(listener).not.toHaveBeenCalled()
  expect(acpApprovalDetailStore.get(question.id)).toBe(original)

  stateUpdates.effects.length = 0
  const changedQuestion = {
    ...question,
    question: structuredApprovalEn.replace('git push origin v0.4.3', 'git push origin v0.4.4'),
  }
  const changedPending = approvalCandidate(changedQuestion)
  renderQuestion(changedPending, undefined, undefined, 'en', renderFactorySlot)
  expect(listener).not.toHaveBeenCalled()
  expect(acpApprovalDetailStore.get(question.id)?.command).toBe('git push origin v0.4.4')
  expect(stateUpdates.effects).toHaveLength(2)
  stateUpdates.effects[1]!()
  expect(listener).toHaveBeenCalledTimes(1)
  stateUpdates.effects[1]!()
  expect(listener).toHaveBeenCalledTimes(1)

  cleanup()
  expect(acpApprovalDetailStore.get(question.id)).toBeUndefined()
  expect(listener).toHaveBeenCalledTimes(2)
  unsubscribe()
})

it('dismisses instead of answering when the native card omits reject and clears the Host question', async () => {
  const question = approvalQuestion({
    options: [{ label: 'Allow once' }, { label: 'Always allow' }],
    acpApprovalCard: approvalSpec({
      reject: undefined,
      remember: { allow: 'Always allow' },
      rememberNote: approvalNote,
    }),
  })
  expect(resolveNativeApprovalCard(question, 'en')).toMatchObject({
    allow: 'Allow once',
    description: approvalNote.en,
    remember: { allow: 'Always allow' },
  })
  expect(resolveNativeApprovalCard(question, 'en')?.reject).toBeUndefined()
  expect(resolveNativeApprovalCard(question, 'en')?.remember?.reject).toBeUndefined()
  const pending = approvalCandidate(question)
  const renderFactorySlot = installApprovalFactory()
  const view = renderQuestion(pending, undefined, undefined, 'en', renderFactorySlot)
  const [, cardProps] = firstFactoryCall(renderFactorySlot)
  await cardProps.onReject()
  expect(pending.dismiss).toHaveBeenCalledOnce()
  expect(pending.answer).not.toHaveBeenCalled()
  expect(view.actions.clear).toHaveBeenCalledExactlyOnceWith(question.id)
  await cardProps.remember!.onReject()
  expect(pending.dismiss).toHaveBeenCalledTimes(2)
  expect(pending.answer).not.toHaveBeenCalled()
  expect(view.actions.clear).toHaveBeenCalledTimes(2)
})

it.each(['allow', 'reject', 'remember.allow', 'remember.reject'] as const)(
  'does not call the approval factory when acpApprovalCard.%s is not an offered label',
  (field) => {
    const base = approvalSpec()
    const spec = { ...base, remember: { ...base.remember } }
    if (field === 'allow') spec.allow = 'Not offered'
    else if (field === 'reject') spec.reject = 'Not offered'
    else if (field === 'remember.allow') spec.remember.allow = 'Not offered'
    else spec.remember.reject = 'Not offered'
    const question = approvalQuestion({ acpApprovalCard: spec })
    expect(resolveNativeApprovalCard(question, 'en')).toBeUndefined()
    const pending = approvalCandidate(question)
    const renderFactorySlot = installApprovalFactory()
    const tree = renderQuestion(pending, undefined, undefined, 'en', renderFactorySlot).tree
    expect(renderFactorySlot).not.toHaveBeenCalled()
    const rendered = buttons(tree)
    expect(
      rendered.filter((button) => button.props.role === 'radio').map((button) => button.props['aria-label']),
    ).toEqual(['Allow once', 'Always allow', 'Reject once'])
    expect(rendered.find((button) => button.text === 'acpQuestionSubmit')).toBeDefined()
  },
)

it('renders PermissionQuestionSurface fallback when renderFactorySlot is not provided', () => {
  const pending = approvalCandidate(approvalQuestion())
  const tree = renderQuestion(pending).tree
  const rendered = buttons(tree)
  expect(
    rendered.filter((button) => button.props.role === 'radio').map((button) => button.props['aria-label']),
  ).toEqual(['Allow once', 'Always allow', 'Reject once'])
  expect(rendered.find((button) => button.text === 'acpQuestionSubmit')).toBeDefined()
})

it('renders PermissionQuestionSurface fallback without invoking the factory when acpApprovalCard is absent', () => {
  const question = {
    id: 'acp-permission:no-card',
    question: 'Run command?',
    header: 'Permission request',
    options: [{ label: 'Allow once' }, { label: 'Always allow' }, { label: 'Reject once' }],
  }
  const pending = approvalCandidate(question)
  const renderFactorySlot = installApprovalFactory()
  const tree = renderQuestion(pending, undefined, undefined, 'en', renderFactorySlot).tree
  expect(renderFactorySlot).not.toHaveBeenCalled()
  const rendered = buttons(tree)
  expect(
    rendered.filter((button) => button.props.role === 'radio').map((button) => button.props['aria-label']),
  ).toEqual(['Allow once', 'Always allow', 'Reject once'])
  expect(rendered.find((button) => button.text === 'acpQuestionSubmit')).toBeDefined()
})

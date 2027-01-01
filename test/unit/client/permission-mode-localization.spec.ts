import { describe, expect, it } from 'vitest'
import type { AcpAgentSessionSnapshotView } from '../../../src/client/data/acp-remote.ts'
import {
  agentControlMenuGroups,
  bypassChoice,
  nativePermissionPresetOf,
  primaryAgentControlGroup,
  secondaryAgentControlGroups,
} from '../../../src/client/ui/agent-session-controls.ts'
import { en, zh } from '../../../src/client/ui/locales.ts'
import type { AcpLocaleKey } from '../../../src/client/ui/locales.ts'
import { AgentSessionMenu } from '../../../src/client/ui/AgentSessionMenu.ts'

type Dictionary = Record<AcpLocaleKey, string>
const translate =
  (dictionary: Dictionary) =>
  (key: keyof Dictionary, params?: Record<string, unknown>): string => {
    let text: string = dictionary[key]
    for (const [name, value] of Object.entries(params ?? {})) text = text.replaceAll(`{${name}}`, String(value))
    return text
  }

const snapshot = (
  profileId: string,
  options: readonly { value: string; name: string; description?: string }[],
  current = options[0]!.value,
) =>
  ({
    sessionId: 's',
    profileId,
    freshness: 'live',
    editable: true,
    modes: [],
    currentModeId: null,
    contextUsage: null,
    note: null,
    configOptions: [
      {
        type: 'select',
        id: 'permission_mode',
        name: 'Permissions',
        category: 'mode',
        currentValue: current,
        options,
      },
    ],
  }) as AcpAgentSessionSnapshotView

const roster = (...values: readonly string[]) =>
  values.map((value) => ({ value, name: `Vendor ${value}`, description: `Vendor description for ${value}` }))

const agents = [
  {
    name: 'CodeBuddy',
    modes: ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions', 'fullAccess'],
    zh: ['默认', '工作区内修改', '仅可查看', '自动审查', '免打扰', '跳过审批', '完全权限'],
    en: ['Default', 'Workspace Write', 'Read Only', 'Auto review', "Don't Ask", 'Bypass Permissions', 'Full access'],
  },
  {
    name: 'Claude Code',
    modes: ['default', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions'],
    zh: ['默认', '工作区内修改', '仅可查看', '免打扰', '完全权限'],
    en: ['Default', 'Workspace Write', 'Read Only', "Don't Ask", 'Full access'],
  },
  {
    name: 'Antigravity',
    modes: ['default', 'acceptEdits', 'auto', 'plan'],
    zh: ['默认', '工作区内修改', '自动审查', '仅可查看'],
    en: ['Default', 'Workspace Write', 'Auto review', 'Read Only'],
  },
  {
    name: 'Grok Build',
    modes: ['default', 'auto', 'bypassPermissions'],
    zh: ['默认', '自动审查', '完全权限'],
    en: ['Default', 'Auto review', 'Full access'],
  },
  {
    name: 'Codex',
    modes: ['read-only', 'auto', 'full-access'],
    zh: ['仅可查看', '自动审查', '完全权限'],
    en: ['Read Only', 'Auto review', 'Full access'],
  },
  {
    name: 'Devin',
    modes: ['default', 'acceptEdits', 'smart', 'plan'],
    zh: ['默认', '工作区内修改', '自动审查', '仅可查看'],
    en: ['Default', 'Workspace Write', 'Auto review', 'Read Only'],
  },
  {
    name: 'OpenCode',
    modes: ['build', 'plan'],
    zh: ['工作区内修改', '仅可查看'],
    en: ['Workspace Write', 'Read Only'],
  },
] as const

describe('cross-Agent permission mode localization', () => {
  it.each(agents)('preserves and localizes every $name mode with a label and description', (agent) => {
    const value = snapshot(agent.name.toLowerCase().replaceAll(' ', '-'), roster(...agent.modes))
    for (const [dictionary, labels] of [
      [zh, agent.zh],
      [en, agent.en],
    ] as const) {
      const group = primaryAgentControlGroup(agentControlMenuGroups(value, translate(dictionary as Dictionary)))!
      expect(group.choices).toHaveLength(agent.modes.length)
      expect(group.choices.map((choice) => choice.label)).toEqual(labels)
      expect(new Set(group.choices.map((choice) => choice.label)).size).toBe(agent.modes.length)
      for (const choice of group.choices) {
        expect(choice.description).toBeTypeOf('string')
        expect(choice.description).not.toBe('')
        expect(choice.description).not.toContain('Vendor description')
      }
      expect(group.current).toBe(labels[0])
    }
  })

  it('keeps CodeBuddy dontAsk separate from bypass and full access in both languages', () => {
    const value = snapshot('codebuddy', roster(...agents[0].modes))
    for (const [dictionary, labels, descriptions] of [
      [
        zh,
        ['默认', '工作区内修改', '仅可查看', '自动审查', '免打扰', '跳过审批', '完全权限'],
        [
          zh.permissionPresetDefaultDescription,
          zh.permissionPresetWorkspaceWriteDescription,
          zh.permissionPresetReadOnlyDescription,
          zh.permissionPresetAutoDescription,
          zh.permissionPresetDontAskDescription,
          zh.permissionPresetBypassDescription,
          zh.permissionPresetFullAccessDescription,
        ],
      ],
      [
        en,
        ['Default', 'Workspace Write', 'Read Only', 'Auto review', "Don't Ask", 'Bypass Permissions', 'Full access'],
        [
          en.permissionPresetDefaultDescription,
          en.permissionPresetWorkspaceWriteDescription,
          en.permissionPresetReadOnlyDescription,
          en.permissionPresetAutoDescription,
          en.permissionPresetDontAskDescription,
          en.permissionPresetBypassDescription,
          en.permissionPresetFullAccessDescription,
        ],
      ],
    ] as const) {
      const group = primaryAgentControlGroup(agentControlMenuGroups(value, translate(dictionary)))!
      expect(group.choices.map((choice) => choice.label)).toEqual(labels)
      expect(group.choices.map((choice) => choice.description)).toEqual(descriptions)
      const byValue = (mode: string) =>
        group.choices[
          group.choices.findIndex((choice) => choice.write.kind === 'config' && choice.write.value === mode)
        ]!
      const dontAsk = group.choices[4]!
      const bypass = group.choices[5]!
      const full = group.choices[6]!
      expect(nativePermissionPresetOf('dontAsk')).toBe('dont-ask')
      expect(nativePermissionPresetOf('bypassPermissions')).toBe('bypass')
      expect(nativePermissionPresetOf('fullAccess')).toBe('danger-full-access')
      expect(bypassChoice(group, dontAsk)).toBe(false)
      expect(bypassChoice(group, bypass)).toBe(true)
      expect(bypassChoice(group, full)).toBe(true)
      expect(new Set([dontAsk.label, bypass.label, full.label]).size).toBe(3)
      expect(new Set([dontAsk.description, bypass.description, full.description]).size).toBe(3)
      expect(byValue('bypassPermissions')).toBe(bypass)
    }
  })

  it('maps Claude Code dontAsk to 免打扰 and bypassPermissions to Full access with distinct descriptions', () => {
    const value = snapshot('claude', roster(...agents[1].modes))
    const zhGroup = primaryAgentControlGroup(agentControlMenuGroups(value, translate(zh)))!
    const enGroup = primaryAgentControlGroup(agentControlMenuGroups(value, translate(en)))!
    expect(zhGroup.choices.map((choice) => choice.label)).toEqual([
      '默认',
      '工作区内修改',
      '仅可查看',
      '免打扰',
      '完全权限',
    ])
    expect(zhGroup.choices[3]).toMatchObject({
      label: zh.permissionPresetDontAsk,
      description: zh.permissionPresetDontAskDescription,
    })
    expect(zhGroup.choices[4]).toMatchObject({
      label: zh.permissionPresetFullAccess,
      description: zh.permissionPresetBypassOnlyDescription,
    })
    expect(enGroup.choices[3]).toMatchObject({
      label: "Don't Ask",
      description: en.permissionPresetDontAskDescription,
    })
    expect(enGroup.choices[4]).toMatchObject({
      label: 'Full access',
      description: en.permissionPresetBypassOnlyDescription,
    })
    expect(bypassChoice(zhGroup, zhGroup.choices[3])).toBe(false)
    expect(bypassChoice(zhGroup, zhGroup.choices[4])).toBe(true)
  })

  it.each(['Mode', 'Session Mode', 'Permissions'] as const)('localizes legacy mode rosters too (%s)', (_name) => {
    const value = {
      ...snapshot('legacy', roster('plan'), 'plan'),
      configOptions: null,
      modes: [
        { id: 'plan', name: 'Plan', description: 'Vendor plan' },
        { id: 'code', name: 'Code', description: 'Vendor code' },
        { id: 'auto', name: 'Auto', description: 'Vendor auto' },
      ],
      currentModeId: 'code',
    } as AcpAgentSessionSnapshotView
    for (const [dictionary, labels, descriptions] of [
      [
        zh,
        ['仅可查看', '工作区内修改', '自动审查'],
        [
          zh.permissionPresetReadOnlyDescription,
          zh.permissionPresetWorkspaceWriteDescription,
          zh.permissionPresetAutoDescription,
        ],
      ],
      [
        en,
        ['Read Only', 'Workspace Write', 'Auto review'],
        [
          en.permissionPresetReadOnlyDescription,
          en.permissionPresetWorkspaceWriteDescription,
          en.permissionPresetAutoDescription,
        ],
      ],
    ] as const) {
      const group = primaryAgentControlGroup(agentControlMenuGroups(value, translate(dictionary)))!
      expect(group.choices.map((choice) => choice.label)).toEqual(labels)
      expect(group.choices.map((choice) => choice.description)).toEqual(descriptions)
      expect(group.current).toBe(labels[1])
    }
  })

  it('keeps custom modes on the Agent-provided copy and renders local descriptions under each permission row', () => {
    const value = snapshot('codebuddy', [
      { value: 'turbo', name: 'Turbo mode', description: 'Vendor turbo' },
      { value: 'dontAsk', name: 'Do not ask' },
      ...roster('default'),
    ])
    const group = primaryAgentControlGroup(agentControlMenuGroups(value, translate(zh)))!
    expect(group.choices[0]).toMatchObject({ label: 'Turbo mode', description: 'Vendor turbo' })
    expect(group.choices[1]).toMatchObject({ label: '免打扰', description: zh.permissionPresetDontAskDescription })
    expect(group.choices[2]).toMatchObject({ label: '默认', description: zh.permissionPresetDefaultDescription })
  })
})

describe('Agent-native option labeling', () => {
  const extras = [
    { type: 'boolean' as const, id: '_codebuddy.ai/multitask', name: 'Multitask', currentValue: false },
    { type: 'boolean' as const, id: '_codebuddy.ai/delegate', name: 'Delegate', currentValue: false },
    { type: 'boolean' as const, id: 'fast_mode', name: 'Fast mode', currentValue: true },
  ]
  const groupsFor = (dictionary: Dictionary) => {
    const base = snapshot('codebuddy', roster(...agents[0].modes))
    const value = {
      ...base,
      configOptions: [...(base.configOptions ?? []), ...extras],
    } as AcpAgentSessionSnapshotView
    return agentControlMenuGroups(value, translate(dictionary))
  }

  it('keeps multitask and delegate copy separate from DSH Agent Teams in both languages', () => {
    expect(zh.agentOptionMultitaskDescription).toBe('由当前 Agent 内部协调后台任务，独立于 DSH 子智能体')
    expect(zh.agentOptionDelegateDescription).toBe('仅由当前 Agent 内部调度子任务，独立于 DSH 子智能体')
    expect(en.agentOptionMultitaskDescription).toBe(
      'Agent-native detached worker coordination, separate from DSH Agent Teams',
    )
    expect(en.agentOptionDelegateDescription).toBe(
      'Agent-native worker dispatch overlay, separate from DSH Agent Teams',
    )
    for (const [dictionary, separate, internal] of [
      [zh, '独立于 DSH 子智能体', 'Agent 内部'],
      [en, 'separate from DSH Agent Teams', 'Agent-native'],
    ] as const) {
      const groups = groupsFor(dictionary)
      for (const [id, expected] of [
        [
          'config:_codebuddy.ai/multitask',
          { name: dictionary.agentOptionMultitask, description: dictionary.agentOptionMultitaskDescription },
        ],
        [
          'config:_codebuddy.ai/delegate',
          { name: dictionary.agentOptionDelegate, description: dictionary.agentOptionDelegateDescription },
        ],
      ] as const) {
        const group = groups.find((candidate) => candidate.id === id)
        expect(group).toMatchObject(expected)
        expect(group?.description).toContain(separate)
        expect(group?.description).toContain(internal)
      }
      expect(groups.find((candidate) => candidate.id === 'config:fast_mode')).toMatchObject({
        name: dictionary.agentOptionFastMode,
      })
    }
  })
})

describe('left permission dropdown scope', () => {
  it.each([zh, en])(
    'renders only the primary permission group and excludes every extra config option',
    (dictionary) => {
      const extras = [
        {
          type: 'select' as const,
          id: 'sandbox',
          name: 'Sandbox',
          currentValue: 'true',
          options: [
            { value: 'true', name: 'Sandboxed' },
            { value: 'false', name: 'Local' },
          ],
        },
        { type: 'boolean' as const, id: '_codebuddy.ai/multitask', name: 'Multitask', currentValue: false },
        {
          type: 'select' as const,
          id: 'speed',
          name: 'Speed',
          currentValue: 'fast',
          options: [
            { value: 'standard', name: 'Standard' },
            { value: 'fast', name: 'Fast' },
          ],
        },
        { type: 'boolean' as const, id: 'fast', name: 'Fast mode', currentValue: false },
        {
          type: 'select' as const,
          id: 'collaboration_mode',
          name: 'Collaboration mode',
          currentValue: 'plan',
          options: [{ value: 'plan', name: 'Plan' }],
        },
      ]
      const value = {
        ...snapshot('codebuddy', roster(...agents[0].modes)),
        configOptions: [...(snapshot('codebuddy', roster(...agents[0].modes)).configOptions ?? []), ...extras],
      } as AcpAgentSessionSnapshotView
      const groups = agentControlMenuGroups(value, translate(dictionary))
      expect(secondaryAgentControlGroups(groups)).toHaveLength(extras.length)
      const primary = primaryAgentControlGroup(groups)!
      const menu = AgentSessionMenu({
        groups,
        primaryGroup: primary,
        label: primary.choices.find((choice) => choice.current)!.label,
        t: translate(dictionary),
        open: true,
        onOpenChange: () => {},
        onSelect: () => {},
      }) as {
        props: {
          children:
            | { props: { items: { id?: string; label?: unknown }[] } }
            | { props: { items: { id?: string; label?: unknown }[] } }[]
        }
      }
      const nativeMenu = Array.isArray(menu.props.children) ? menu.props.children[0]! : menu.props.children
      const items = nativeMenu.props.items
      const ids = items.map((item) => item.id).filter((id): id is string => id !== undefined)
      expect(ids.filter((id) => id.startsWith('setting:'))).toEqual([])
      expect(ids.filter((id) => id.startsWith('action:'))).toEqual([])
      for (const secondary of secondaryAgentControlGroups(groups))
        expect(ids.some((id) => id.includes(secondary.id))).toBe(false)
      expect(ids.filter((id) => id.startsWith('['))).toHaveLength(primary.choices.length)
      const text = JSON.stringify(
        items.map((item) => (typeof item.label === 'object' ? item.label : String(item.label))),
      )
      for (const secondary of secondaryAgentControlGroups(groups)) expect(text).not.toContain(secondary.name)
    },
  )
})

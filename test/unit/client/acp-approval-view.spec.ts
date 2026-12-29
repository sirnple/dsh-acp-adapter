import { describe, expect, it, vi } from 'vitest'
import { parseAcpApprovalView } from '../../../src/client/ui/acp-approval-view.ts'
import { createAcpNativePermissionHandler } from '../../../src/domain/policy/permissions.ts'
import { normalizeAntigravityPresentation } from '../../../src/host/tools/antigravity.ts'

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

describe('ACP approval view parser', () => {
  it.each([
    {
      language: 'en' as const,
      text: antigravityEn,
      title: 'Run command · Push dsh-provider-hub v0.4.3 tag',
      rejectNote: 'Choosing Reject cancels this request.',
      directory: 'Working directory',
      wait: 'Wait before backgrounding',
      waitValue: '5000 ms',
      warningLabel: 'Outside sandbox',
    },
    {
      language: 'zh' as const,
      text: antigravityZh,
      title: '执行命令 · Push dsh-provider-hub v0.4.3 tag',
      rejectNote: '选择「拒绝」会取消本次请求。',
      directory: '工作目录',
      wait: '转入后台前等待',
      waitValue: '5000 毫秒',
      warningLabel: '沙箱外执行',
    },
  ])(
    'projects the bilingual Antigravity run_command facts into title, warning and detail ($language)',
    ({ language, text, title, rejectNote, directory, wait, waitValue, warningLabel }) => {
      const view = parseAcpApprovalView(text, { language, toolName: 'run_command' })
      expect(view).toBeDefined()
      expect(view!.title).toBe(title)
      expect(view!.title).not.toContain('\n')
      expect(view!.title).not.toContain('{')
      expect(view!.description).toBe(rejectNote)
      expect(view!.warning).toMatchObject({ label: warningLabel })
      expect(view!.warning!.title.length).toBeGreaterThan(0)
      expect(view!.warning!.detail).toContain('BypassSandbox')
      expect(view!.detail.command).toBe(command)
      expect(view!.detail.fields).toEqual([
        { label: directory, value: '/workspace/dsh-provider-hub', code: true },
        { label: wait, value: waitValue },
        { label: 'BypassSandbox', value: 'true', tone: 'warning' },
      ])
    },
  )

  it('keeps arbitrary custom-agent fields, nested JSON objects/arrays and a multiline command verbatim', () => {
    const multilineCommand = [
      'first line',
      '  second line',
      '  Working directory: remains part of the command',
      'third line',
    ].join('\n')
    const text = [
      'Run command',
      `Command: ${multilineCommand}`,
      'Working directory: /srv/app',
      'Requested sandbox access: danger-full-access',
      'Agent’s reason: Needs release access',
      'Locations: src/a.ts:10 · src/b.ts:20',
      'Input: {',
      '  "customFlag": true,',
      '  "nested": {',
      '    "path": "/tmp/x",',
      '    "count": 2',
      '  },',
      '  "list": [',
      '    "a",',
      '    "b"',
      '  ],',
      '  "empty": "",',
      '  "toolSummary": "Release helper\\nwith details"',
      '}',
      'Choosing Reject cancels this request.',
      'Allow once: Run deploy only',
      'Reject once: Never deploy',
    ].join('\n')
    const view = parseAcpApprovalView(text, { language: 'en', toolName: 'custom_agent_tool' })
    expect(view).toBeDefined()
    expect(view!.title).toBe('Run command · Release helper with details')
    expect(view!.title).not.toContain('\n')
    expect(view!.description).toBe(
      ['Choosing Reject cancels this request.', 'Allow once: Run deploy only', 'Reject once: Never deploy'].join('\n'),
    )
    expect(view!.detail.command).toBe(multilineCommand)
    expect(view!.detail.fields.map((field) => field.label)).toEqual([
      'Working directory',
      'Requested sandbox access',
      'Agent’s reason',
      'Locations',
      'customFlag',
      'nested',
      'list',
      'empty',
    ])
    expect(view!.detail.fields).toContainEqual({
      label: 'Working directory',
      value: '/srv/app',
      code: true,
    })
    expect(view!.detail.fields).toContainEqual({
      label: 'Requested sandbox access',
      value: 'danger-full-access',
      code: true,
      tone: 'warning',
    })
    expect(view!.detail.fields).toContainEqual({
      label: 'Agent’s reason',
      value: 'Needs release access',
    })
    expect(view!.detail.fields).toContainEqual({
      label: 'Locations',
      value: 'src/a.ts:10 · src/b.ts:20',
      code: true,
    })
    expect(view!.detail.fields).toContainEqual({ label: 'customFlag', value: 'true' })
    expect(view!.detail.fields).toContainEqual({
      label: 'nested',
      value: JSON.stringify({ path: '/tmp/x', count: 2 }, null, 2),
      code: true,
      multiline: true,
    })
    expect(view!.detail.fields).toContainEqual({
      label: 'list',
      value: JSON.stringify(['a', 'b'], null, 2),
      code: true,
      multiline: true,
    })
    expect(view!.detail.fields).toContainEqual({ label: 'empty', value: '' })
    expect(view!.detail.fields.some((field) => field.label === 'toolSummary')).toBe(false)
    expect(view!.warning).toMatchObject({ label: 'Outside sandbox' })
    expect(view!.warning!.detail).toContain('danger-full-access')
  })

  it('keeps non-object Input text as one multiline field without truncating lines', () => {
    const view = parseAcpApprovalView(
      [
        'run_command',
        'Command: printf one',
        'printf two',
        'Input: raw line 1',
        'raw line 2',
        'Choosing Reject cancels this request.',
      ].join('\n'),
      { language: 'en', toolName: 'run_command' },
    )
    expect(view).toBeDefined()
    expect(view!.title).toBe('Run command')
    expect(view!.detail.command).toBe('printf one\nprintf two')
    expect(view!.detail.fields).toEqual([
      { label: 'Input', value: 'raw line 1\nraw line 2', code: true, multiline: true },
    ])
    expect(view!.description).toBe('Choosing Reject cancels this request.')
  })

  it('rises the native warning only for BypassSandbox or a broader sandbox permission request', () => {
    const escalate = parseAcpApprovalView(
      [
        'run_command',
        'Command: ls -la',
        'Input: {',
        '  "sandbox_permissions": "danger-full-access",',
        '  "toolSummary": "List the release directory"',
        '}',
        'Choosing Reject cancels this request.',
      ].join('\n'),
      { language: 'en', toolName: 'run_command' },
    )
    expect(escalate!.title).toBe('Run command · List the release directory')
    expect(escalate!.warning).toMatchObject({ label: 'Outside sandbox' })
    expect(escalate!.warning!.detail).toContain('danger-full-access')
    expect(escalate!.detail.fields).toContainEqual({
      label: 'sandbox_permissions',
      value: 'danger-full-access',
      tone: 'warning',
    })

    const safe = parseAcpApprovalView(
      [
        'run_command',
        'Command: ls -la',
        'Input: {',
        '  "sandbox_permissions": "workspace-write",',
        '  "toolSummary": "List the release directory"',
        '}',
        'Choosing Reject cancels this request.',
      ].join('\n'),
      { language: 'en', toolName: 'run_command' },
    )
    expect(safe!.warning).toBeUndefined()
    expect(safe!.detail.fields).toContainEqual({
      label: 'sandbox_permissions',
      value: 'workspace-write',
    })
    expect(safe!.detail.fields.some((field) => field.tone === 'warning')).toBe(false)
  })

  it('keeps file bodies, patch directives and overwrite notes in structured fields/description', () => {
    const patch = ['*** Begin Patch', '*** Add File: notes.txt', '+hello', '*** End Patch'].join('\n')
    const view = parseAcpApprovalView(
      [
        'Write file',
        'File path: ./notes.txt',
        'Write file: ./notes.txt',
        'Overwrite the file if it exists.',
        'Content: line one',
        'line two',
        'line three',
        'Before: old',
        'After: new',
        `Patch: ${patch}`,
        'Locations: ./notes.txt:1',
        'Input: {',
        '  "extraScope": "/private"',
        '}',
      ].join('\n'),
      { language: 'en' },
    )
    expect(view).toBeDefined()
    expect(view!.title).toBe('Write file')
    expect(view!.description).toBe('Overwrite the file if it exists.')
    expect(view!.detail.command).toBeUndefined()
    expect(view!.detail.fields).toContainEqual({
      label: 'File path',
      value: './notes.txt',
      code: true,
    })
    expect(view!.detail.fields).toContainEqual({
      label: 'Content',
      value: 'line one\nline two\nline three',
      code: true,
      multiline: true,
    })
    expect(view!.detail.fields).toContainEqual({ label: 'Before', value: 'old', code: true })
    expect(view!.detail.fields).toContainEqual({ label: 'After', value: 'new', code: true })
    expect(view!.detail.fields).toContainEqual({
      label: 'Patch',
      value: patch,
      code: true,
      multiline: true,
    })
    expect(view!.detail.fields).toContainEqual({
      label: 'Locations',
      value: './notes.txt:1',
      code: true,
    })
    expect(view!.detail.fields).toContainEqual({ label: 'extraScope', value: '/private' })
  })

  it('keeps a specific header and policy reason in the card copy and moves the remember note to the last detail field', () => {
    const text = [
      'AI 判断此操作风险较高：修改系统文件',
      'run_command',
      '命令: rm -rf /tmp/x',
      '输入: {',
      '  "BypassSandbox": true,',
      '  "toolSummary": "清理构建目录"',
      '}',
    ].join('\n')
    const view = parseAcpApprovalView(text, {
      language: 'zh',
      header: '子会话授权: worker · a1',
      rememberNote: '记住我的选择：持续允许',
    })
    expect(view).toBeDefined()
    expect(view!.title).toBe('子会话授权: worker · a1 · 执行命令 · 清理构建目录')
    expect(view!.description).toBe('AI 判断此操作风险较高：修改系统文件')
    expect(view!.detail.fields.at(-1)).toEqual({ label: '记住范围', value: '允许：持续允许' })
    expect(view!.warning).toMatchObject({ label: '沙箱外执行' })

    const generic = parseAcpApprovalView(
      ['run_command', 'Command: echo hi', 'Input: {', '  "description": "Echo greeting"', '}'].join('\n'),
      { language: 'en', header: 'Permission request' },
    )
    expect(generic!.title).toBe('Run command · Echo greeting')
    expect(generic!.detail.fields).toEqual([])
  })

  const grokCommand = 'node -v & npm -v & where.exe opencode'
  const grokSummary = 'Check Node, npm, and OpenCode'
  const grokText = [`Execute \`${grokCommand}\``, `Command: ${grokCommand}`, grokSummary].join('\n')
  const grokAllowAlways = "Yes, and don't ask again for bash commands"
  const grokRejectAlways = "No, and don't ask again for this command"

  it.each([
    {
      language: 'en' as const,
      note: `Remember my choice: ${grokAllowAlways} / Reject: ${grokRejectAlways}`,
      scopeLabel: 'Remember scope',
      scopeValue: `Allow: ${grokAllowAlways}; Reject: ${grokRejectAlways}`,
    },
    {
      language: 'zh' as const,
      note: `记住我的选择：${grokAllowAlways}；拒绝时：${grokRejectAlways}`,
      scopeLabel: '记住范围',
      scopeValue: '允许：不再询问 Bash 命令；拒绝：不再允许此命令',
    },
  ])(
    'deduplicates the Grok summary from the subtitle and puts a readable remember scope last ($language)',
    ({ language, note, scopeLabel, scopeValue }) => {
      const view = parseAcpApprovalView(grokText, { language, rememberNote: note })
      expect(view).toBeDefined()
      expect(view!.title).toBe(`Execute \`${grokCommand}\` · ${grokSummary}`)
      expect(view!.description).toBeUndefined()
      expect(view!.detail.command).toBe(grokCommand)
      expect(view!.detail.fields.at(-1)).toEqual({ label: scopeLabel, value: scopeValue })
    },
  )

  it('removes a description line already merged into the title while keeping other secondary copy', () => {
    const text = [
      'Execute `git status`',
      'Command: git status',
      'Show working tree status',
      'Choosing Reject cancels this request.',
    ].join('\n')
    const view = parseAcpApprovalView(text, { language: 'en' })
    expect(view!.title).toBe('Execute `git status` · Show working tree status')
    expect(view!.description).toBe('Choosing Reject cancels this request.')
    expect(view!.detail.command).toBe('git status')
  })

  it.each([
    {
      name: 'shell commands and this tool',
      note: "记住我的选择：Yes, and don't ask again for shell commands；拒绝时：No, and don't ask again for this tool",
      value: '允许：不再询问 Shell 命令；拒绝：不再允许此工具',
    },
    {
      name: 'Always allow and Always reject',
      note: 'Remember my choice: Always allow / Reject: Always reject',
      value: '允许：始终允许；拒绝：始终拒绝',
    },
    {
      name: 'Allow always and Reject always',
      note: '记住我的选择：Allow always；拒绝时：Reject always',
      value: '允许：始终允许；拒绝：始终拒绝',
    },
    {
      name: 'Never allow as the reject phrase',
      note: '记住我的选择：Always allow；拒绝时：Never allow',
      value: '允许：始终允许；拒绝：始终拒绝',
    },
    {
      name: 'file edits and edits in this folder',
      note: "记住我的选择：Yes, and don't ask again for file edits；拒绝时：No, and don't ask again for edits in this folder",
      value: '允许：不再询问文件编辑；拒绝：不再允许此文件夹中的编辑',
    },
    {
      name: 'this session',
      note: "记住我的选择：Yes, and don't ask again for this session",
      value: '允许：不再询问本次会话',
    },
    {
      name: 'this command as the allow phrase',
      note: "记住我的选择：Yes, and don't ask again for this command",
      value: '允许：不再询问此命令',
    },
    {
      name: 'already localized Chinese labels',
      note: '记住我的选择：持续允许；拒绝时：持续拒绝',
      value: '允许：持续允许；拒绝：持续拒绝',
    },
    {
      name: 'unknown scopes keep their original phrase',
      note: "记住我的选择：Yes, and don't ask again for custom network access；拒绝时：No, and don't ask again for another scope",
      value: '允许：不再询问 custom network access；拒绝：不再允许 another scope',
    },
  ])('maps remember scope phrases ($name)', ({ note, value }) => {
    const view = parseAcpApprovalView(['Run command', 'Command: echo hi'].join('\n'), {
      language: 'zh',
      rememberNote: note,
    })
    expect(view!.detail.fields.at(-1)).toEqual({ label: '记住范围', value })
  })

  it('formats English remember scopes without repeating the Remember my choice prefix', () => {
    const both = parseAcpApprovalView(['Run command', 'Command: echo hi'].join('\n'), {
      language: 'en',
      rememberNote: 'Remember my choice: Always allow / Reject: Never allow',
    })
    expect(both!.detail.fields.at(-1)).toEqual({
      label: 'Remember scope',
      value: 'Allow: Always allow; Reject: Never allow',
    })
    const allowOnly = parseAcpApprovalView(['Run command', 'Command: echo hi'].join('\n'), {
      language: 'en',
      rememberNote: 'Remember my choice: Allow always',
    })
    expect(allowOnly!.detail.fields.at(-1)).toEqual({
      label: 'Remember scope',
      value: 'Allow: Allow always',
    })
  })

  it('preserves description as a field when toolSummary already supplies the title', () => {
    const view = parseAcpApprovalView(
      [
        'run_command',
        'Command: echo hi',
        'Input: {',
        '  "toolSummary": "Echo greeting",',
        '  "description": "A longer helper note"',
        '}',
      ].join('\n'),
      { language: 'en' },
    )
    expect(view!.title).toBe('Run command · Echo greeting')
    expect(view!.detail.fields).toContainEqual({
      label: 'description',
      value: 'A longer helper note',
    })
  })

  it('returns undefined for plain prose and for facts-shaped text without a command or structured field', () => {
    expect(parseAcpApprovalView('Run command?', { language: 'en' })).toBeUndefined()
    expect(parseAcpApprovalView('选择允许或拒绝。', { language: 'zh' })).toBeUndefined()
    expect(
      parseAcpApprovalView(
        ['Run command', 'Choosing Reject cancels this request.', 'Allow once: only this time'].join('\n'),
        { language: 'en' },
      ),
    ).toBeUndefined()
    expect(
      parseAcpApprovalView('AI review found a high risk: blocks a dangerous action', { language: 'en' }),
    ).toBeUndefined()
    expect(parseAcpApprovalView('   ', { language: 'en' })).toBeUndefined()
  })

  it('parses the actual permissionFacts displayReason generated for an Antigravity run_command request', async () => {
    const wireInput = {
      CommandLine: command,
      Cwd: '/workspace/dsh-provider-hub',
      WaitMsBeforeAsync: 5_000,
      BypassSandbox: true,
      toolSummary: 'Push dsh-provider-hub v0.4.3 tag',
    }
    const normalized = normalizeAntigravityPresentation(wireInput, undefined, undefined, 'bash').rawInput
    const approval = {
      request: vi.fn(async (_request: unknown) => 'rejected' as const),
    }
    const liveAgent = { id: 'live-agent' }
    const handler = createAcpNativePermissionHandler({
      approval,
      getAgent: () => liveAgent,
      nativeQuestionProfile: 'antigravity',
      locale: 'en',
    })
    await handler({
      sessionId: 'acp-session',
      toolCall: {
        toolCallId: 'agy-git-push',
        name: 'run_command',
        title: 'run_command',
        kind: 'execute',
        status: 'pending',
        rawInput: normalized,
      },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const request = approval.request.mock.calls[0]![0] as { displayReason: { en: string; zh: string } }
    const en = parseAcpApprovalView(request.displayReason.en, { language: 'en', toolName: 'run_command' })
    const zh = parseAcpApprovalView(request.displayReason.zh, { language: 'zh', toolName: 'run_command' })
    expect(en).toBeDefined()
    expect(zh).toBeDefined()
    expect(en!.title).toBe('Run command · Push dsh-provider-hub v0.4.3 tag')
    expect(zh!.title).toBe('执行命令 · Push dsh-provider-hub v0.4.3 tag')
    expect(en!.description).toBeUndefined()
    expect(zh!.description).toBeUndefined()
    expect(en!.warning).toMatchObject({ label: 'Outside sandbox' })
    expect(zh!.warning).toMatchObject({ label: '沙箱外执行' })
    expect(en!.detail.command).toBe(command)
    expect(zh!.detail.command).toBe(command)
    expect(en!.detail.fields).toEqual([
      { label: 'Working directory', value: '/workspace/dsh-provider-hub', code: true },
      { label: 'Wait before backgrounding', value: '5000 ms' },
      { label: 'BypassSandbox', value: 'true', tone: 'warning' },
    ])
    expect(zh!.detail.fields).toEqual([
      { label: '工作目录', value: '/workspace/dsh-provider-hub', code: true },
      { label: '转入后台前等待', value: '5000 毫秒' },
      { label: 'BypassSandbox', value: 'true', tone: 'warning' },
    ])
  })

  it('uses a real execute description line as the concise title without adding it to the multiline command', async () => {
    const approval = { request: vi.fn(async (_request: unknown) => 'rejected' as const) }
    const liveAgent = { id: 'live-agent' }
    const handler = createAcpNativePermissionHandler({
      approval,
      getAgent: () => liveAgent,
      locale: 'en',
    })
    await handler({
      sessionId: 'acp-session',
      toolCall: {
        toolCallId: 'custom-exec',
        name: 'custom_agent_exec',
        title: 'custom_agent_exec',
        kind: 'execute',
        status: 'pending',
        rawInput: {
          command: 'printf first\nprintf second',
          description: 'Push the release tag to origin',
          customFlag: true,
          nested: { retries: 2 },
        },
      },
      options: [
        { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
    const request = approval.request.mock.calls[0]![0] as { displayReason: { en: string; zh: string } }
    const en = parseAcpApprovalView(request.displayReason.en, {
      language: 'en',
      toolName: 'custom_agent_exec',
    })
    const zh = parseAcpApprovalView(request.displayReason.zh, {
      language: 'zh',
      toolName: 'custom_agent_exec',
    })
    expect(en!.title).toBe('Run command · Push the release tag to origin')
    expect(zh!.title).toBe('执行命令 · Push the release tag to origin')
    expect(en!.detail.command).toBe('printf first\nprintf second')
    expect(zh!.detail.command).toBe('printf first\nprintf second')
    expect(en!.description).toBeUndefined()
    expect(zh!.description).toBeUndefined()
    expect(en!.detail.fields).toEqual([
      { label: 'customFlag', value: 'true' },
      { label: 'nested', value: JSON.stringify({ retries: 2 }, null, 2), code: true, multiline: true },
    ])
  })
})

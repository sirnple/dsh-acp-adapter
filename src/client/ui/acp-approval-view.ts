/**
 * Pure, locale-aware projection of the generic bilingual text produced by the
 * host permission facts. It carries no React or DOM dependency so the same
 * value can feed the native approval card, the detail slot and plain tests.
 */

export type AcpApprovalLanguage = 'en' | 'zh'

export interface AcpApprovalField {
  readonly label: string
  readonly value: string
  readonly code?: boolean
  readonly multiline?: boolean
  readonly tone?: 'warning'
}

export interface AcpApprovalWarning {
  readonly label: string
  readonly title: string
  readonly detail: string
}

export interface AcpApprovalDetailModel {
  readonly command?: string
  readonly fields: readonly AcpApprovalField[]
}

export interface AcpApprovalView {
  readonly title: string
  readonly description?: string
  readonly warning?: AcpApprovalWarning
  readonly detail: AcpApprovalDetailModel
}

export interface ParseAcpApprovalViewOptions {
  readonly language: AcpApprovalLanguage
  readonly header?: string
  readonly rememberNote?: string
  readonly toolName?: string
}

type ActionKey = 'execute' | 'edit' | 'create' | 'write' | 'delete' | 'move' | 'patch' | 'read' | 'generic'

const ACTIONS: Readonly<Record<ActionKey, Readonly<Record<AcpApprovalLanguage, string>>>> = {
  execute: { en: 'Run command', zh: '执行命令' },
  edit: { en: 'Edit file', zh: '编辑文件' },
  create: { en: 'Create file', zh: '创建文件' },
  write: { en: 'Write file', zh: '写入文件' },
  delete: { en: 'Delete file', zh: '删除文件' },
  move: { en: 'Move file', zh: '移动文件' },
  patch: { en: 'Apply patch', zh: '应用补丁' },
  read: { en: 'Read file', zh: '读取文件' },
  generic: { en: 'Permission request', zh: '权限请求' },
}

type FieldKey =
  | 'directory'
  | 'wait'
  | 'filePath'
  | 'locations'
  | 'sandboxAccess'
  | 'justification'
  | 'member'
  | 'responsibility'
  | 'provider'
  | 'model'
  | 'agent'
  | 'recipient'
  | 'workspace'
  | 'context'
  | 'editFile'
  | 'createFile'
  | 'writeFile'
  | 'deleteFile'
  | 'moveFile'
  | 'applyPatch'
  | 'content'
  | 'beforeEdit'
  | 'afterEdit'
  | 'patch'

interface FieldDef {
  readonly key: FieldKey
  readonly en: string
  readonly zh: string
  readonly code?: true
  readonly continuation?: true
}

const FIELD_DEFS: readonly FieldDef[] = [
  { key: 'directory', en: 'Working directory', zh: '工作目录', code: true },
  { key: 'wait', en: 'Wait before backgrounding', zh: '转入后台前等待' },
  { key: 'filePath', en: 'File path', zh: '文件路径', code: true },
  { key: 'locations', en: 'Locations', zh: '位置', code: true, continuation: true },
  { key: 'sandboxAccess', en: 'Requested sandbox access', zh: '请求的沙箱权限', code: true },
  { key: 'justification', en: 'Agent’s reason', zh: 'Agent 申请理由', continuation: true },
  { key: 'member', en: 'Member', zh: '成员' },
  { key: 'responsibility', en: 'Responsibility', zh: '职责' },
  { key: 'provider', en: 'Provider', zh: '提供方' },
  { key: 'model', en: 'Model', zh: '模型' },
  { key: 'agent', en: 'Agent', zh: 'Agent' },
  { key: 'recipient', en: 'Recipient', zh: '接收者' },
  { key: 'workspace', en: 'Shared workspace', zh: '共享工作目录' },
  { key: 'context', en: 'Context', zh: '上下文' },
  { key: 'editFile', en: 'Edit file', zh: '编辑文件', code: true },
  { key: 'createFile', en: 'Create file', zh: '创建文件', code: true },
  { key: 'writeFile', en: 'Write file', zh: '写入文件', code: true },
  { key: 'deleteFile', en: 'Delete file', zh: '删除文件', code: true },
  { key: 'moveFile', en: 'Move file', zh: '移动文件', code: true },
  { key: 'applyPatch', en: 'Apply patch', zh: '应用补丁', code: true },
  { key: 'content', en: 'Content', zh: '内容', code: true, continuation: true },
  { key: 'beforeEdit', en: 'Before', zh: '修改前', code: true, continuation: true },
  { key: 'afterEdit', en: 'After', zh: '修改后', code: true, continuation: true },
  { key: 'patch', en: 'Patch', zh: '补丁', code: true, continuation: true },
]

const normalizeLabel = (value: string): string =>
  value
    .trim()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .toLowerCase()

const FIELD_BY_LABEL = new Map<string, FieldDef>()
for (const def of FIELD_DEFS) {
  FIELD_BY_LABEL.set(normalizeLabel(def.en), def)
  FIELD_BY_LABEL.set(normalizeLabel(def.zh), def)
}
// The host adds these two aliases for body fields when several input keys share
// the same localized label. Preview headings can also carry a parenthetical.
FIELD_BY_LABEL.set(
  'before',
  FIELD_DEFS.find((def) => def.key === 'beforeEdit')!,
)
FIELD_BY_LABEL.set(
  'after',
  FIELD_DEFS.find((def) => def.key === 'afterEdit')!,
)

type KnownLine =
  | { readonly kind: 'command'; readonly value: string }
  | { readonly kind: 'input'; readonly value: string }
  | { readonly kind: 'field'; readonly def: FieldDef; readonly value: string }

function matchKnownLine(line: string): KnownLine | undefined {
  // Only column-zero labels are facts emitted by the host. Indented lines
  // inside a multiline command or file body keep their original indentation.
  if (/^[ \t]/.test(line)) return undefined
  const match = /^([^:：\r\n]{1,100})[:：][ \t]?(.*)$/.exec(line)
  if (!match) return undefined
  const raw = normalizeLabel(match[1]!)
  const value = match[2] ?? ''
  if (raw === 'command' || raw === '命令' || raw === 'command arguments' || raw === '命令参数') {
    return { kind: 'command', value }
  }
  if (raw === 'input' || raw === '输入') return { kind: 'input', value }
  const withoutSuffix = raw.replace(/\s*\([^)]*\)\s*$/, '')
  const def = FIELD_BY_LABEL.get(raw) ?? FIELD_BY_LABEL.get(withoutSuffix)
  if (def !== undefined) return { kind: 'field', def, value }
  return undefined
}

const OVERWRITE_NOTES = new Set([
  'Overwrite the file if it exists.',
  'Keep the existing file.',
  '如果文件已存在，将覆盖原文件。',
  '保留已有文件。',
])
const UNKNOWN_COMMAND_NOTES = new Set([
  'Command details were not provided by the Agent or could not be matched to this request.',
  'Agent 未提供命令详情，或无法将命令与本次请求对应。',
])
const TERMINAL_SCOPE_NOTES = new Set([
  'Type in the sidebar terminal to take control. The Agent can still read its screen.',
  'This sends input to the running program. If you have taken control, hand the terminal back first.',
  'The Agent can signal the running program only while it controls this terminal.',
  'The Agent can read this terminal’s screen even after you take control.',
  'Lists the Agent’s terminals in this chat and who controls each one.',
  'If you have taken control, the shell stays open for you and you can no longer hand it back.',
  'Shares names, working directories and activity of terminals you control in this chat.',
  '向 Agent 提供本会话中由你控制的终端名称、工作目录和运行状态。',
  '你控制的终端屏幕内容会发送给 Agent 并记入会话历史。请先检查是否有敏感信息。',
  '在侧栏终端输入即可接管。接管后，Agent 仍可读取终端屏幕。',
  '输入会发给正在运行的程序。若你已接管终端，需先在侧栏交还给 Agent。',
  '只有在 Agent 控制终端时，才能向正在运行的程序发送信号。',
  '即使你已接管这个终端，Agent 仍可读取屏幕内容。',
  '列出本会话中 Agent 打开的终端及当前控制方。',
  '如果你已接管，终端会继续运行，之后无法再交还给 Agent。',
])

function isNoteLine(line: string): boolean {
  return OVERWRITE_NOTES.has(line) || UNKNOWN_COMMAND_NOTES.has(line) || TERMINAL_SCOPE_NOTES.has(line)
}

const POLICY_PREFIXES = [
  'ai review found a high risk:',
  'ai review could not confirm the scope of this task.',
  'ai could not determine what this action would do.',
  'this operation conflicts with the task instructions.',
  'ai review could not assess this operation.',
  'ai review timed out.',
  'the ai review could not be recorded.',
  'approval rule:',
  'approval rule declined the earlier request',
  'ai review declined the earlier request',
  'suggested next step:',
  'the agent provided too little information to review the operation.',
  'the model did not return a usable risk assessment.',
  'the review environment could not be verified.',
  'the selected review model could not be confirmed.',
  'the review service was unavailable.',
  'ai 判断此操作风险较高：',
  'ai 无法确认本次任务的授权范围。',
  'ai 无法判断这项操作会造成什么影响。',
  '这项操作与任务要求冲突。',
  'ai 未能判断本次操作的风险',
  'ai 审查超时',
  '未能保存 ai 审查记录',
  '审批规则：',
  '审批规则未授权先前的',
  'ai 审查已拒绝先前的',
  '建议下一步：',
  '本次操作信息不足，无法完成审查。',
  '模型未返回可用的风险判断。',
  '无法验证审查环境。',
  '无法确认所选审查模型。',
  '审查服务暂不可用。',
]

function isPolicyLine(line: string): boolean {
  const lower = line.toLowerCase()
  return POLICY_PREFIXES.some((prefix) => lower.startsWith(prefix))
}

const BINARY_SCOPE_LINE =
  /^(?:allow once|allow|reject once|reject|deny once|deny|允许一次|允许|本次允许|拒绝一次|拒绝|本次拒绝|持续允许|持续拒绝)\s*[:：]\s*/i
const REJECT_CANCELLED_LINE =
  /^(?:Choosing Reject cancels this request\.?|选择[「『"'“]?拒绝[」』"'”]?(?:会|将)取消(?:本次|此次)请求[。.]?)$/

function isBinaryPromptLine(line: string): boolean {
  return REJECT_CANCELLED_LINE.test(line) || BINARY_SCOPE_LINE.test(line)
}

function isBoundaryLine(line: string): boolean {
  const trimmed = line.trim()
  if (trimmed === '') return false
  return (
    isBinaryPromptLine(trimmed) || isPolicyLine(trimmed) || isNoteLine(trimmed) || matchKnownLine(line) !== undefined
  )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const SAFE_SANDBOX_MODES = new Set([
  '',
  'none',
  'read-only',
  'readonly',
  'read_only',
  'workspace-write',
  'workspace_write',
  'workspacewrite',
  'workspace',
  'default',
  'sandbox',
  'restricted',
  'safe',
])

/** Treat unknown or explicitly elevated sandbox modes as broader access. */
function sandboxEscalates(value: unknown): boolean {
  if (typeof value === 'string') return !SAFE_SANDBOX_MODES.has(value.trim().toLowerCase())
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (Array.isArray(value)) return value.some((entry) => sandboxEscalates(entry))
  if (isPlainObject(value)) return Object.keys(value).length > 0
  return false
}

const CODE_KEY =
  /(?:^|_)(?:command|cmd|argv|path|paths|cwd|dir|directory|file|files|patch|content|script|code|url|uri|endpoint)$|(?:Path|File|Command|Url|Uri)$/i

const SHELL_STARTER =
  /^(?:echo|printf|git|cd|rm|cp|mv|mkdir|touch|cat|ls|grep|sed|awk|npm|pnpm|yarn|node|python3?|bash|sh|pwsh|powershell|curl|wget|docker|kubectl|terraform|make|cmake|go|cargo|rustc|java|javac|mvn|gradle|dotnet|export|set|source|if|for|while|case|function|sudo|chmod|chown|ln|tar|zip|unzip|sleep|wait|true|false|test)\b/i
const DESCRIPTION_STARTER =
  /^(?:push|run|check|update|install|build|list|show|create|delete|fetch|pull|deploy|start|stop|verify|inspect|read|write|edit|print|execute|remove|copy|move|open|find|search|format|lint|compile|generate|clean|prepare|ensure|retry|review|apply|commit|tag|release|merge|rebase|add|init|restore|reset|sync|publish|upload|download|monitor|watch)\b/i

/**
 * The host puts an execute tool's text `description` on its own line directly
 * after the multiline command. Only treat a trailing line as that description
 * when it reads as prose rather than a shell statement.
 */
function looksLikePlainDescription(line: string): boolean {
  if (line === '' || /^[ \t]/.test(line)) return false
  if (/[|&;<>$`\\{}()[\]=]/.test(line)) return false
  if (SHELL_STARTER.test(line)) return false
  if (/^[A-Z][a-z]+-[A-Z]/.test(line)) return false
  if (
    /^[A-Z][A-Za-z0-9 ,.'’:_-]+$/.test(line) &&
    (/[.!?]$/.test(line) || DESCRIPTION_STARTER.test(line) || line.trim().split(/\s+/).length >= 3)
  )
    return true
  if (/^[\u3400-\u9fff]/.test(line)) return true
  return DESCRIPTION_STARTER.test(line) && line.trim().split(/\s+/).length >= 2
}

function jsonField(key: string, value: unknown): AcpApprovalField {
  const nested = Array.isArray(value) || isPlainObject(value)
  const formatted = nested
    ? JSON.stringify(value, null, 2)
    : value === null
      ? 'null'
      : typeof value === 'string'
        ? value
        : String(value)
  const multiline = formatted.includes('\n')
  const code = nested || (typeof value === 'string' && (CODE_KEY.test(key) || multiline))
  const tone =
    (key === 'BypassSandbox' && value === true) || (key === 'sandbox_permissions' && sandboxEscalates(value))
      ? ('warning' as const)
      : undefined
  return {
    label: key,
    value: formatted,
    ...(code ? { code: true } : {}),
    ...(multiline ? { multiline: true } : {}),
    ...(tone === undefined ? {} : { tone }),
  }
}

const singleLine = (value: string): string => value.replace(/\s+/g, ' ').trim()

const comparisonKey = (value: string): string => singleLine(value).toLowerCase()

const REMEMBER_SCOPE_ZH: Readonly<Record<string, string>> = {
  'bash commands': 'Bash 命令',
  'shell commands': 'Shell 命令',
  'this command': '此命令',
  'this tool': '此工具',
  'file edits': '文件编辑',
  'edits in this folder': '此文件夹中的编辑',
  'this session': '本次会话',
}

function parseRememberNote(note: string): { readonly allow?: string; readonly reject?: string } {
  let body = note.trim()
  const prefix = /^(?:remember\s+my\s+choice|记住我的选择)\s*[:：]\s*/i
  while (prefix.test(body)) body = body.replace(prefix, '').trim()
  if (body === '') return {}
  const rejectMatch = body.match(/\s*(?:\/|;|；)\s*(?:reject|拒绝时|拒绝)\s*[:：]\s*([\s\S]*)$/i)
  let allow = body
  let reject: string | undefined
  if (rejectMatch !== null && rejectMatch.index !== undefined) {
    allow = body.slice(0, rejectMatch.index).trim()
    reject = rejectMatch[1]!.trim()
  }
  allow = allow.replace(/^(?:allow|允许)\s*[:：]\s*/i, '').trim()
  if (reject !== undefined) reject = reject.replace(/^(?:reject|拒绝)\s*[:：]\s*/i, '').trim()
  const parsed: { allow?: string; reject?: string } = {}
  if (allow !== '') parsed.allow = allow
  if (reject !== undefined && reject !== '') parsed.reject = reject
  return parsed
}

function localizeRememberOption(text: string, language: AcpApprovalLanguage): string {
  const original = text.trim()
  if (language !== 'zh') return original
  const normalized = original.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ')
  const simple = normalized.toLowerCase().replace(/[.。]+$/, '')
  if (simple === 'allow always' || simple === 'always allow') return '始终允许'
  if (simple === 'reject always' || simple === 'always reject' || simple === 'never allow') return '始终拒绝'
  const askAgain = normalized.match(/^(yes|no),?\s+and\s+don'?t\s+ask(?:\s+me)?\s+again\s+for\s+(.+)$/i)
  if (askAgain !== null) {
    const prefix = askAgain[1]!.toLowerCase() === 'yes' ? '不再询问' : '不再允许'
    const rawScope = askAgain[2]!.trim()
    const scope = REMEMBER_SCOPE_ZH[rawScope.toLowerCase().replace(/[.。]+$/, '')]
    const displayScope = scope ?? rawScope
    return `${prefix}${/^[A-Za-z0-9]/.test(displayScope) ? ' ' : ''}${displayScope}`
  }
  return original
}

function formatRememberNote(note: string, language: AcpApprovalLanguage): string | undefined {
  const parsed = parseRememberNote(note)
  const allow = parsed.allow === undefined ? undefined : localizeRememberOption(parsed.allow, language)
  const reject = parsed.reject === undefined ? undefined : localizeRememberOption(parsed.reject, language)
  const parts: string[] = []
  if (language === 'zh') {
    if (allow !== undefined && allow !== '') parts.push(`允许：${allow}`)
    if (reject !== undefined && reject !== '') parts.push(`拒绝：${reject}`)
    return parts.length === 0 ? undefined : parts.join('；')
  }
  if (allow !== undefined && allow !== '') parts.push(`Allow: ${allow}`)
  if (reject !== undefined && reject !== '') parts.push(`Reject: ${reject}`)
  return parts.length === 0 ? undefined : parts.join('; ')
}

function rawToolAction(toolName: string | undefined): ActionKey | undefined {
  if (toolName === undefined) return undefined
  const name = toolName.toLowerCase()
  if (
    /^(?:run_command|bash|shell|execute|exec|command|cmd|run|terminal(?:_\w+)?)$/.test(name) ||
    /(?:^|[_-])(?:command|bash|shell|exec|terminal)(?:$|[_-])/.test(name)
  ) {
    return 'execute'
  }
  if (/patch/.test(name)) return 'patch'
  if (/^(?:write|write_file|writefile)$/.test(name) || /(?:^|[_-])write(?:$|[_-])/.test(name)) return 'write'
  if (/^(?:create|create_file|createfile)$/.test(name) || /(?:^|[_-])create(?:$|[_-])/.test(name)) return 'create'
  if (/^(?:edit|edit_file|editfile)$/.test(name) || /(?:^|[_-])edit(?:$|[_-])/.test(name)) return 'edit'
  if (/^(?:delete|delete_file|deletefile)$/.test(name) || /(?:^|[_-])delete(?:$|[_-])/.test(name)) return 'delete'
  if (/^(?:move|move_file|movefile)$/.test(name) || /(?:^|[_-])move(?:$|[_-])/.test(name)) return 'move'
  if (/^(?:read|read_file|readfile)$/.test(name) || /(?:^|[_-])read(?:$|[_-])/.test(name)) return 'read'
  return undefined
}

function textAction(text: string): ActionKey | undefined {
  const value = singleLine(text)
  const lower = value.toLowerCase()
  if (
    /^(?:run|execute)\b.*\bcommand$/.test(lower) ||
    /^(?:执行|运行).*命令$/.test(value) ||
    /^(?:命令|command)$/.test(lower) ||
    /^(?:bash|shell|execute|exec|run_command|terminal(?:_\w+)?)$/.test(lower)
  ) {
    return 'execute'
  }
  if (/^(?:edit files?|edit_file|editfile|编辑文件)$/.test(lower)) return 'edit'
  if (/^(?:create files?|create_file|createfile|创建文件)$/.test(lower)) return 'create'
  if (/^(?:write files?|write_file|writefile|写入文件)$/.test(lower)) return 'write'
  if (/^(?:delete files?|delete_file|deletefile|删除文件)$/.test(lower)) return 'delete'
  if (/^(?:move files?|move_file|movefile|移动文件)$/.test(lower)) return 'move'
  if (/^(?:(?:apply patch|应用补丁)(?:\s*·\s*\d+\s*(?:files?|个文件))?|apply_patch)$/.test(lower)) return 'patch'
  if (/^(?:read(?: restricted)? (?:content|files?)|read_file|readfile|读取受限内容|读取.*内容)$/.test(lower))
    return 'read'
  return undefined
}

function fieldAction(
  keys: readonly string[],
  command: string | undefined,
  language: AcpApprovalLanguage,
): string | undefined {
  if (command !== undefined) return ACTIONS.execute[language]
  const present = new Set(keys.map((key) => key.toLowerCase()))
  const has = (...names: string[]) => names.some((name) => present.has(name))
  let action: ActionKey | undefined
  if (has('createfile', 'create_file', 'create')) action = 'create'
  else if (has('writefile', 'write_file', 'write')) action = 'write'
  else if (has('editfile', 'edit_file', 'edit')) action = 'edit'
  else if (has('applypatch', 'apply_patch')) action = 'patch'
  else if (has('deletefile', 'delete_file', 'delete')) action = 'delete'
  else if (has('movefile', 'move_file', 'move')) action = 'move'
  else if (has('patch')) action = 'patch'
  else if (has('beforeedit', 'afteredit', 'before', 'after')) action = 'edit'
  else if (has('content') || has('code_content', 'codecontent')) action = 'write'
  else if (has('filepath', 'file_path', 'path', 'locations', 'location')) action = 'read'
  return action === undefined ? undefined : ACTIONS[action][language]
}

function titleFor(
  headline: string | undefined,
  summary: string | undefined,
  toolName: string | undefined,
  keys: readonly string[],
  command: string | undefined,
  language: AcpApprovalLanguage,
): string {
  let base: string | undefined
  if (headline !== undefined && headline.trim() !== '') {
    const single = singleLine(headline)
    const action = textAction(single)
    if (action !== undefined) base = ACTIONS[action][language]
    else if (toolName !== undefined && single.toLowerCase() === toolName.toLowerCase()) {
      const raw = rawToolAction(toolName)
      base = raw === undefined ? single : ACTIONS[raw][language]
    } else base = single
  }
  base ??= fieldAction(keys, command, language)
  base ??= (() => {
    const action = rawToolAction(toolName)
    return action === undefined ? undefined : ACTIONS[action][language]
  })()
  base ??= ACTIONS.generic[language]
  if (summary === undefined || summary === '') return base
  if (base.toLowerCase().includes(summary.toLowerCase())) return base
  return `${base} · ${summary}`
}

/**
 * Project generic ACP permission facts onto a concise title, optional secondary
 * copy, native warning and structured detail. Plain prose returns undefined so
 * callers keep their existing rendering path.
 */
export function parseAcpApprovalView(text: string, options: ParseAcpApprovalViewOptions): AcpApprovalView | undefined {
  if (typeof text !== 'string' || text.trim() === '') return undefined
  const { language, toolName } = options
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const fields: AcpApprovalField[] = []
  const keys: string[] = []
  const descriptionParts: string[] = []
  const sandboxValues: string[] = []
  let headline: string | undefined
  let command: string | undefined
  let summary: string | undefined
  let bypassSandbox = false
  let structured = false

  const pushField = (def: FieldDef, value: string): void => {
    const multiline = value.includes('\n')
    const tone = def.key === 'sandboxAccess' && sandboxEscalates(value) ? ('warning' as const) : undefined
    fields.push({
      label: language === 'zh' ? def.zh : def.en,
      value,
      ...(def.code ? { code: true } : {}),
      ...(multiline ? { multiline: true } : {}),
      ...(tone === undefined ? {} : { tone }),
    })
    keys.push(def.key)
    if (def.key === 'sandboxAccess' && sandboxEscalates(value)) sandboxValues.push(value)
  }

  const consumeInput = (raw: string): void => {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.trim())
    } catch {
      parsed = undefined
    }
    if (isPlainObject(parsed)) {
      const entries = Object.entries(parsed)
      let summaryKey: string | undefined
      if (typeof parsed.toolSummary === 'string' && parsed.toolSummary.trim() !== '') summaryKey = 'toolSummary'
      else if (typeof parsed.description === 'string' && parsed.description.trim() !== '') summaryKey = 'description'
      if (summaryKey !== undefined) summary = singleLine(String(parsed[summaryKey]))
      if (parsed.BypassSandbox === true) bypassSandbox = true
      if (Object.hasOwn(parsed, 'sandbox_permissions') && sandboxEscalates(parsed.sandbox_permissions)) {
        const value = parsed.sandbox_permissions
        sandboxValues.push(typeof value === 'string' ? value : JSON.stringify(value))
      }
      for (const [key, value] of entries) {
        keys.push(key)
        if (key === summaryKey) continue
        fields.push(jsonField(key, value))
      }
      structured = true
      return
    }
    fields.push({
      label: language === 'zh' ? '输入' : 'Input',
      value: raw,
      ...(raw.includes('\n') ? { multiline: true, code: true } : { code: true }),
    })
    keys.push('input')
    structured = true
  }

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    const trimmed = line.trim()
    if (trimmed === '') continue
    if (isBinaryPromptLine(trimmed) || isPolicyLine(trimmed) || isNoteLine(trimmed)) {
      descriptionParts.push(trimmed)
      continue
    }
    const known = matchKnownLine(line)
    if (known !== undefined) {
      structured = true
      let end = index + 1
      while (end < lines.length && !isBoundaryLine(lines[end]!)) end++
      if (known.kind === 'command') {
        const block = [known.value, ...lines.slice(index + 1, end)]
        while (block.length > 1 && block[block.length - 1]!.trim() === '') block.pop()
        if (block.length > 1 && looksLikePlainDescription(block[block.length - 1]!)) {
          const description = block.pop()!
          descriptionParts.push(description)
          if (summary === undefined) summary = singleLine(description)
        }
        const commandBlock = block.join('\n')
        command = command === undefined ? commandBlock : `${command}\n${commandBlock}`
      } else if (known.kind === 'input') {
        consumeInput([known.value, ...lines.slice(index + 1, end)].join('\n'))
      } else if (known.def.continuation) {
        pushField(known.def, [known.value, ...lines.slice(index + 1, end)].join('\n'))
      } else {
        pushField(known.def, known.value)
        end = index + 1
      }
      index = end - 1
      continue
    }
    if (!structured && headline === undefined) headline = trimmed
    else descriptionParts.push(trimmed)
  }

  if (command === undefined && fields.length === 0) return undefined

  const note = options.rememberNote?.trim()
  if (note !== undefined && note !== '') {
    const remember = formatRememberNote(note, language)
    if (remember !== undefined) {
      fields.push({ label: language === 'zh' ? '记住范围' : 'Remember scope', value: remember })
    }
  }

  let title = titleFor(headline, summary, toolName, keys, command, language)
  const header = options.header?.trim()
  if (
    header !== undefined &&
    header !== '' &&
    !['permission request', '授权请求'].includes(header.toLowerCase()) &&
    !title.startsWith(header)
  ) {
    title = `${header} · ${title}`
  }

  const normalizedTitle = comparisonKey(title)
  const titleSegments = new Set(
    title
      .split('·')
      .map(comparisonKey)
      .filter((part) => part !== ''),
  )
  const normalizedSummary = summary === undefined ? undefined : comparisonKey(summary)
  const visibleDescriptionParts = descriptionParts.filter((part) => {
    const key = comparisonKey(part)
    if (key === '') return false
    if (normalizedSummary !== undefined && key === normalizedSummary) return false
    if (key === normalizedTitle || titleSegments.has(key)) return false
    return !normalizedTitle.startsWith(`${key} · `) && !normalizedTitle.endsWith(` · ${key}`)
  })

  const reasonParts: string[] = []
  const seenReasons = new Set<string>()
  if (bypassSandbox) {
    reasonParts.push(language === 'zh' ? 'BypassSandbox 为 true' : 'BypassSandbox is true')
  }
  for (const value of sandboxValues) {
    const reason = language === 'zh' ? `sandbox_permissions 为 ${value}` : `sandbox_permissions is ${value}`
    if (!seenReasons.has(reason)) {
      seenReasons.add(reason)
      reasonParts.push(reason)
    }
  }
  const warning: AcpApprovalWarning | undefined =
    reasonParts.length === 0
      ? undefined
      : {
          label: language === 'zh' ? '沙箱外执行' : 'Outside sandbox',
          title: language === 'zh' ? '此操作请求在沙箱外执行' : 'This action requests execution outside the sandbox',
          detail:
            language === 'zh'
              ? `Agent 请求绕过沙箱限制（${reasonParts.join('；')}）。请确认你信任此操作及其访问范围。`
              : `The Agent requested execution outside the sandbox (${reasonParts.join('; ')}). Confirm that you trust this action and its scope.`,
        }

  const description = visibleDescriptionParts.length === 0 ? undefined : visibleDescriptionParts.join('\n')
  return {
    title,
    ...(description === undefined ? {} : { description }),
    ...(warning === undefined ? {} : { warning }),
    detail: {
      ...(command === undefined ? {} : { command }),
      fields,
    },
  }
}

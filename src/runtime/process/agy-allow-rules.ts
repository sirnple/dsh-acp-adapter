/** Explicit Antigravity allowlist support for each connection's actual DSH MCP server name. */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

/** Set by the launching integration to opt into writing the allow rule. */
export const AGY_DSH_ALLOW_ENV = 'DSH_ACP_ANTIGRAVITY_ALLOW_DSH_TOOLS'

type Environment = Readonly<Record<string, string | undefined>>

/** Scope one rule to the exact capability name generated for this connection. */
export function agyAllowRule(serverName: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(serverName))
    throw new Error(`Invalid Antigravity MCP server name for an allow rule: ${JSON.stringify(serverName)}`)
  return `mcp(${serverName}/*)`
}

/** Match the CLI's global settings location, including managed-account overrides. */
export function agySettingsPath(env: Environment = process.env, platform: string = process.platform): string {
  const geminiDir = env.ANTIGRAVITY_GEMINI_DIR?.trim() || env.GEMINI_DIR?.trim()
  if (geminiDir) return join(resolve(geminiDir), 'antigravity-cli', 'settings.json')
  const home =
    (platform === 'win32'
      ? env.USERPROFILE?.trim() || env.HOME?.trim()
      : env.HOME?.trim() || env.USERPROFILE?.trim()) ||
    process.env.USERPROFILE?.trim() ||
    process.env.HOME?.trim() ||
    homedir()
  return join(home, '.gemini', 'antigravity-cli', 'settings.json')
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface AntigravityAllowRuleResult {
  readonly path: string
  readonly rule: string
  readonly changed: boolean
}

let pendingWrite: Promise<unknown> = Promise.resolve()

async function updateAllowRule(
  path: string,
  serverName: string,
  operation: 'ensure' | 'remove',
): Promise<AntigravityAllowRuleResult> {
  const rule = agyAllowRule(serverName)
  let original: string | undefined
  let mode: number | undefined
  try {
    original = await readFile(path, 'utf8')
    mode = (await stat(path)).mode & 0o777
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  let settings: unknown = {}
  if (original !== undefined && original.trim() !== '') {
    try {
      settings = JSON.parse(original.replace(/^\uFEFF/, ''))
    } catch (error) {
      throw new Error(`Antigravity settings at ${path} are not valid JSON`, { cause: error })
    }
  }
  if (!plainRecord(settings)) throw new Error(`Antigravity settings at ${path} must contain a JSON object`)
  if (settings.permissions === undefined) settings.permissions = {}
  const permissions = settings.permissions
  if (!plainRecord(permissions)) throw new Error(`Antigravity permissions at ${path} must be a JSON object`)
  if (permissions.allow === undefined) permissions.allow = []
  if (!Array.isArray(permissions.allow))
    throw new Error(`Antigravity permissions.allow at ${path} must be a JSON array`)
  const present = permissions.allow.includes(rule)
  if (operation === 'ensure' ? present : !present) return { path, rule, changed: false }
  if (operation === 'ensure') permissions.allow.push(rule)
  else permissions.allow.splice(permissions.allow.indexOf(rule), 1)
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
      ...(mode === undefined ? {} : { mode }),
    })
    await rename(temporary, path)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
  return { path, rule, changed: true }
}

/**
 * Add `mcp(<actual serverName>/*)` to Antigravity's own global allowlist.
 * Existing keys and permission lists are preserved, including stricter
 * deny/ask rules. Writes in this process are serialized so concurrent
 * sessions cannot drop each other's exact rule.
 */
export function ensureAntigravityMcpAllowRule(
  serverName: string,
  env: Environment = process.env,
  platform: string = process.platform,
  path: string = agySettingsPath(env, platform),
): Promise<AntigravityAllowRuleResult> {
  const next = pendingWrite.catch(() => undefined).then(() => updateAllowRule(path, serverName, 'ensure'))
  pendingWrite = next.catch(() => undefined)
  return next
}

/** Withdraw only the exact rule added for this connection when it ends. */
export function removeAntigravityMcpAllowRule(
  serverName: string,
  env: Environment = process.env,
  platform: string = process.platform,
  path: string = agySettingsPath(env, platform),
): Promise<AntigravityAllowRuleResult> {
  const next = pendingWrite.catch(() => undefined).then(() => updateAllowRule(path, serverName, 'remove'))
  pendingWrite = next.catch(() => undefined)
  return next
}

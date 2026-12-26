import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AGY_DSH_ALLOW_ENV,
  agyAllowRule,
  agySettingsPath,
  ensureAntigravityMcpAllowRule,
  removeAntigravityMcpAllowRule,
} from '../../../src/runtime/process/agy-allow-rules.ts'
import { prepareAgentLaunch } from '../../../src/host/composition/agent-launch.ts'

const directories: string[] = []
const temporary = () => {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-acp-agy-rules-'))
  directories.push(directory)
  return directory
}
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

const server = 'dshteam_0123456789abcdef'

describe('Antigravity per-connection DSH allowlist', () => {
  it('targets the actual generated server name and adds it while preserving all other settings', async () => {
    const path = join(temporary(), 'antigravity-cli', 'settings.json')
    mkdirSync(dirname(path), { recursive: true })
    const original = {
      trustedWorkspaces: ['C:\\work'],
      theme: 'dark',
      permissions: {
        allow: ['mcp(other/*)'],
        ask: [`mcp(${server}/terminal_send)`],
        deny: [`mcp(${server}/secret_tool)`],
      },
    }
    writeFileSync(path, JSON.stringify(original, null, 2) + '\n')
    const rule = `mcp(${server}/*)`
    expect(agyAllowRule(server)).toBe(rule)

    await expect(ensureAntigravityMcpAllowRule(server, {}, 'win32', path)).resolves.toEqual({
      path,
      rule,
      changed: true,
    })
    const updated = JSON.parse(readFileSync(path, 'utf8'))
    expect(updated).toEqual({
      ...original,
      permissions: {
        ...original.permissions,
        allow: ['mcp(other/*)', rule],
      },
    })
    await expect(ensureAntigravityMcpAllowRule(server, {}, 'win32', path)).resolves.toMatchObject({ changed: false })
    expect(JSON.parse(readFileSync(path, 'utf8')).permissions.allow).toEqual(['mcp(other/*)', rule])
  })

  it('removes only its exact per-connection rule on close', async () => {
    const path = join(temporary(), '.gemini', 'antigravity-cli', 'settings.json')
    const other = 'dshteam_fedcba9876543210'
    await ensureAntigravityMcpAllowRule(other, {}, 'win32', path)
    await ensureAntigravityMcpAllowRule(server, {}, 'win32', path)
    await expect(removeAntigravityMcpAllowRule(server, {}, 'win32', path)).resolves.toMatchObject({ changed: true })
    expect(JSON.parse(readFileSync(path, 'utf8')).permissions.allow).toEqual([`mcp(${other}/*)`])
    await expect(removeAntigravityMcpAllowRule(server, {}, 'win32', path)).resolves.toMatchObject({ changed: false })
  })

  it('serializes concurrent writes for distinct session names without dropping either rule', async () => {
    const path = join(temporary(), '.gemini', 'antigravity-cli', 'settings.json')
    const second = 'dshteam_fedcba9876543210'
    const results = await Promise.all([
      ensureAntigravityMcpAllowRule(server, {}, 'win32', path),
      ensureAntigravityMcpAllowRule(second, {}, 'win32', path),
    ])
    expect(results.map((result) => result.changed)).toEqual([true, true])
    expect(JSON.parse(readFileSync(path, 'utf8')).permissions.allow).toEqual([`mcp(${server}/*)`, `mcp(${second}/*)`])
  })

  it('resolves managed-account settings through ANTIGRAVITY_GEMINI_DIR and system settings through the home directory', () => {
    const account = temporary()
    expect(agySettingsPath({ ANTIGRAVITY_GEMINI_DIR: account })).toBe(join(account, 'antigravity-cli', 'settings.json'))
    const home = temporary()
    expect(agySettingsPath({ [process.platform === 'win32' ? 'USERPROFILE' : 'HOME']: home })).toBe(
      join(home, '.gemini', 'antigravity-cli', 'settings.json'),
    )
  })

  it.each(['*', 'dsh/other', 'mcp(dsh/*)', ''])(
    'rejects an unsafe server name %j before touching settings',
    async (name) => {
      const path = join(temporary(), 'settings.json')
      expect(() => agyAllowRule(name)).toThrow('Invalid Antigravity MCP server name')
      await expect(ensureAntigravityMcpAllowRule(name, {}, 'win32', path)).rejects.toThrow(
        'Invalid Antigravity MCP server name',
      )
      expect(existsSync(path)).toBe(false)
    },
  )

  it.each([
    ['invalid JSON', '{"permissions":'],
    ['non-object permissions', '{"permissions":[]}'],
    ['non-array allow', '{"permissions":{"allow":"mcp(dsh/*)"}}'],
  ])('leaves malformed settings untouched for %s', async (_name, contents) => {
    const path = join(temporary(), 'settings.json')
    writeFileSync(path, contents)
    await expect(ensureAntigravityMcpAllowRule(server, {}, 'win32', path)).rejects.toThrow()
    expect(readFileSync(path, 'utf8')).toBe(contents)
  })

  it('does not forward the bridge opt-in environment or touch settings during process launch', async () => {
    const directory = temporary()
    const env = { [AGY_DSH_ALLOW_ENV]: '1', USERPROFILE: directory, HOME: directory }
    const launch = await prepareAgentLaunch('antigravity', {
      name: 'Test Antigravity',
      command: 'custom-agy',
      args: ['acp'],
      runtime: 'antigravity',
      env,
    })
    expect(launch.env).not.toHaveProperty(AGY_DSH_ALLOW_ENV)
    expect(launch.spawnPlan?.env).not.toHaveProperty(AGY_DSH_ALLOW_ENV)
    // The rule is added only once the bridge has generated the actual name.
    expect(existsSync(agySettingsPath(env))).toBe(false)
  })
})

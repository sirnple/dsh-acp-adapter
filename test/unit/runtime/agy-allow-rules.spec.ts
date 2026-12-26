import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AGY_DSH_ALLOW_ENV,
  AGY_DSH_ALLOW_RULE,
  agySettingsPath,
  ensureAntigravityDshAllowRule,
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

describe('Antigravity DSH allowlist', () => {
  it('adds mcp(dsh/*) while preserving settings, existing allow entries and stricter lists', async () => {
    const path = join(temporary(), 'antigravity-cli', 'settings.json')
    mkdirSync(dirname(path), { recursive: true })
    const original = {
      trustedWorkspaces: ['C:\\work'],
      theme: 'dark',
      permissions: {
        allow: ['mcp(other/*)'],
        ask: ['mcp(dsh/terminal_send)'],
        deny: ['mcp(dsh/secret_tool)'],
      },
    }
    writeFileSync(path, JSON.stringify(original, null, 2) + '\n')

    await expect(ensureAntigravityDshAllowRule({}, 'win32', path)).resolves.toEqual({
      path,
      rule: AGY_DSH_ALLOW_RULE,
      changed: true,
    })
    const updated = JSON.parse(readFileSync(path, 'utf8'))
    expect(updated).toEqual({
      ...original,
      permissions: {
        ...original.permissions,
        allow: ['mcp(other/*)', 'mcp(dsh/*)'],
      },
    })
    await expect(ensureAntigravityDshAllowRule({}, 'win32', path)).resolves.toMatchObject({ changed: false })
    expect(JSON.parse(readFileSync(path, 'utf8')).permissions.allow).toEqual(['mcp(other/*)', 'mcp(dsh/*)'])
  })

  it('creates a missing settings file and serializes concurrent writes', async () => {
    const path = join(temporary(), '.gemini', 'antigravity-cli', 'settings.json')
    const results = await Promise.all([
      ensureAntigravityDshAllowRule({}, 'win32', path),
      ensureAntigravityDshAllowRule({}, 'win32', path),
    ])
    expect(results.map((result) => result.changed).sort()).toEqual([false, true])
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ permissions: { allow: ['mcp(dsh/*)'] } })
  })

  it('resolves managed-account settings through ANTIGRAVITY_GEMINI_DIR and system settings through the home directory', () => {
    const account = temporary()
    expect(agySettingsPath({ ANTIGRAVITY_GEMINI_DIR: account })).toBe(join(account, 'antigravity-cli', 'settings.json'))
    const home = temporary()
    expect(agySettingsPath({ [process.platform === 'win32' ? 'USERPROFILE' : 'HOME']: home })).toBe(
      join(home, '.gemini', 'antigravity-cli', 'settings.json'),
    )
  })

  it.each([
    ['invalid JSON', '{"permissions":'],
    ['non-object permissions', '{"permissions":[]}'],
    ['non-array allow', '{"permissions":{"allow":"mcp(dsh/*)"}}'],
  ])('leaves malformed settings untouched for %s', async (_name, contents) => {
    const path = join(temporary(), 'settings.json')
    writeFileSync(path, contents)
    await expect(ensureAntigravityDshAllowRule({}, 'win32', path)).rejects.toThrow()
    expect(readFileSync(path, 'utf8')).toBe(contents)
  })

  it('writes the rule before launch only when opted in and does not forward the internal flag', async () => {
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
    const path = agySettingsPath(env)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ permissions: { allow: ['mcp(dsh/*)'] } })
  })

  it('does not write settings without the launch opt-in', async () => {
    const directory = temporary()
    const env = { USERPROFILE: directory, HOME: directory }
    await prepareAgentLaunch('antigravity', {
      name: 'Test Antigravity',
      command: 'custom-agy',
      args: ['acp'],
      runtime: 'antigravity',
      env,
    })
    expect(existsSync(agySettingsPath(env))).toBe(false)
  })
})

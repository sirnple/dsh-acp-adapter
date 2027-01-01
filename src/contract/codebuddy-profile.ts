import type { AcpStubAgentConfig } from './agent-config.ts'

/** CodeBuddy 2.161.2 omits agentInfo. Only its documented direct, Registry or
 * opt-in proxy-wrapped launch qualifies. */
export function isAnonymousCodeBuddyLaunch(
  profile: Pick<AcpStubAgentConfig, 'command' | 'args' | 'runtime'> | undefined,
): boolean {
  if (!profile || (profile.runtime !== undefined && profile.runtime !== 'codebuddy')) return false
  const command = profile.command
    .split(/[\\/]/u)
    .at(-1)
    ?.toLowerCase()
    .replace(/\.(?:cmd|exe)$/u, '')
  const args = profile.args
  if (command === 'codebuddy' || command === 'codebuddy-code') return args.length === 1 && args[0] === '--acp'
  if (profile.runtime === 'codebuddy' && args.length >= 2 && args.at(-1) === '--acp') {
    const binary = args
      .at(-2)
      ?.split(/[\\/]/u)
      .at(-1)
      ?.toLowerCase()
      .replace(/\.(?:cmd|exe|js|mjs|cjs)$/u, '')
    if (binary === 'codebuddy' || binary === 'codebuddy-code') return true
  }
  if (command !== 'npx' || profile.runtime !== 'codebuddy') return false
  const index = args[0] === '-y' || args[0] === '--yes' ? 1 : 0
  return (
    args.length === index + 2 &&
    /^@tencent-ai\/codebuddy-code(?:@[\w.+-]+)?$/u.test(args[index] ?? '') &&
    args[index + 1] === '--acp'
  )
}

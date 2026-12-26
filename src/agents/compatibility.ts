/** Immutable Agent differences. Shared connection, lifecycle and permission
 * owners consume these narrow facts; these modules never own a second client. */
import type { AcpAgentId, AcpStubAgentConfig } from '../contract/agent-config.ts'
import { antigravityCompatibility } from './antigravity.ts'
import { claudeCompatibility } from './claude.ts'
import { isCodeBuddyPeer, codebuddySessionOptions } from './codebuddy.ts'
import { isAnonymousCodeBuddyLaunch } from '../contract/codebuddy-profile.ts'
import { codexModelProbeOptions } from './codex.ts'
import { devinModelProbeOptions, devinToolDiscoveryInstructions } from './devin.ts'
import { isOpenCodePeer } from './opencode.ts'

export { isClaudeQuestion } from './claude.ts'
export { isOpenCodeQuestion } from './opencode.ts'

export function executableOverrideEnvFor(runtime: AcpAgentId | undefined): string | undefined {
  if (runtime === 'claude') return claudeCompatibility.executableOverrideEnv
  if (runtime === 'antigravity') return antigravityCompatibility.executableOverrideEnv
  return undefined
}

export function toolDiscoveryInstructions(runtime: string | undefined, serverName?: string): string {
  if (runtime === 'devin') return devinToolDiscoveryInstructions
  if (runtime === 'grok')
    return `Grok MCP tools are named \`${serverName ?? 'server'}__<tool>\`. Call them through \`use_tool\` with \`tool_name\` set to that exact fully qualified name, never an unqualified tool name.`
  return 'Use supported discovery operations to fetch the needed definitions, including entries missing from a truncated catalog.'
}

export function modelProbeOptions(
  runtime: AcpAgentId | undefined,
  profile?: Pick<AcpStubAgentConfig, 'command' | 'args' | 'runtime'>,
): {
  probeModelConfigOptions: boolean | 'if-anonymous'
  probeModelConfigConcurrency: number
} {
  if (runtime === 'devin') return devinModelProbeOptions
  if (runtime === 'codex') return codexModelProbeOptions
  if ((runtime === undefined || runtime === 'codebuddy') && isAnonymousCodeBuddyLaunch(profile))
    return { probeModelConfigOptions: 'if-anonymous', probeModelConfigConcurrency: 1 }
  return {
    probeModelConfigOptions: runtime === 'antigravity' && antigravityCompatibility.probeModelConfigOptions,
    probeModelConfigConcurrency: 1,
  }
}

/** These are observed protocol identities, not catalog names or profile ids. */
export function hasModelSpecificConfiguration(agentName: string | undefined): boolean {
  return isCodeBuddyPeer(agentName)
}

/**
 * Peers that may change one of their named models on an existing ACP session.
 * OpenCode and CodeBuddy report their identity on the handshake; an anonymous
 * CodeBuddy launch qualifies only when the profile explicitly names that runtime.
 * Grok Build 1.0.116 omits `agentInfo`, so its explicit `runtime: 'grok'` is
 * the binding. Antigravity ACP Server 1.6.4 reports its name and capabilities;
 * an explicit `runtime: 'antigravity'` with that identity qualifies as well.
 * When a peer does report a name, it must still identify the bound runtime.
 */
function switchablePeer(
  agentName: string | undefined,
  profile?: Pick<AcpStubAgentConfig, 'command' | 'args' | 'runtime'>,
): 'opencode' | 'codebuddy' | 'grok' | 'antigravity' | undefined {
  if (isOpenCodePeer(agentName)) return 'opencode'
  if (agentName === undefined ? isAnonymousCodeBuddyLaunch(profile) : isCodeBuddyPeer(agentName)) return 'codebuddy'
  if (profile?.runtime === 'grok' && (agentName === undefined || /^grok(?:\b|$)/i.test(agentName))) return 'grok'
  if (profile?.runtime === 'antigravity' && agentName !== undefined && /^antigravity(?: acp server)?$/i.test(agentName))
    return 'antigravity'
  return undefined
}

export function supportsAgentManagedModels(
  agentName: string | undefined,
  profile?: Pick<AcpStubAgentConfig, 'command' | 'args' | 'runtime'>,
): boolean {
  return switchablePeer(agentName, profile) !== undefined
}

/** An anonymous CodeBuddy handshake can become named across versions; it cannot become OpenCode. */
export function sameSwitchableAgent(
  saved: string | undefined,
  live: string | undefined,
  profile: Pick<AcpStubAgentConfig, 'command' | 'args' | 'runtime'>,
): boolean {
  const previous = switchablePeer(saved, profile)
  return previous !== undefined && previous === switchablePeer(live, profile)
}

export function sessionCompatibilityOptions(
  runtime: AcpAgentId | undefined,
  profile?: Pick<AcpStubAgentConfig, 'command' | 'args' | 'runtime'>,
) {
  return {
    enableClaudeDraftSubagents: runtime === 'claude' && claudeCompatibility.enableDraftSubagents,
    ...codebuddySessionOptions(runtime, profile),
  }
}

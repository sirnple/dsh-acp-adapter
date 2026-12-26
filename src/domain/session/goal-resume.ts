import type { SessionEventLike } from './session-facts.ts'

/**
 * An explicit goal resume is a native Host action that may wake an Agent with
 * queued automatic messages instead of a direct user message. Only the native
 * `goal/change` record written after the interrupted dispatch and before the
 * current step authorizes that wake to restore the original ACP session.
 */
export function hasExplicitGoalResume(
  events: readonly SessionEventLike[] | undefined,
  interruptedStepStartSeq: number | undefined,
  currentStepStartSeq: number,
): boolean {
  if (
    !Array.isArray(events) ||
    interruptedStepStartSeq === undefined ||
    !Number.isSafeInteger(interruptedStepStartSeq) ||
    !Number.isSafeInteger(currentStepStartSeq) ||
    currentStepStartSeq <= interruptedStepStartSeq
  )
    return false
  return events.some((event) => {
    if (
      event.seq <= interruptedStepStartSeq ||
      event.seq > currentStepStartSeq ||
      event.type !== 'goal/change' ||
      event.data === null ||
      typeof event.data !== 'object'
    )
      return false
    const data = event.data as { kind?: unknown; operation?: unknown }
    return data.kind === 'goal/change' && data.operation === 'resume'
  })
}

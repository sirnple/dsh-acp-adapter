import { describe, expect, it } from 'vitest'
import { hasExplicitGoalResume } from '../../../src/domain/session/goal-resume.ts'
import type { SessionEventLike } from '../../../src/domain/session/session-facts.ts'

const goal = (seq: number, operation: unknown, kind: unknown = 'goal/change'): SessionEventLike => ({
  type: 'goal/change',
  seq,
  data: { kind, version: 1, operation, goal: { id: 'goal-test', revision: 2 } },
})

describe('explicit goal-resume authorization', () => {
  it('accepts only a native goal resume recorded after the interrupted step and before the current step', () => {
    const events = [
      { type: 'step/start', seq: 1, data: { turn: 1, step: 0 } },
      goal(2, 'pause'),
      goal(3, 'resume'),
      goal(4, 'resume', 'goal/snapshot'),
      { type: 'plugin:timeline/tree', seq: 5, data: { operation: 'resume' } },
      { type: 'step/start', seq: 6, data: { turn: 2, step: 0 } },
      goal(7, 'resume'),
    ]
    expect(hasExplicitGoalResume(events, 1, 6)).toBe(true)
    expect(hasExplicitGoalResume(events, 2, 6)).toBe(true)
    expect(hasExplicitGoalResume(events, 3, 6)).toBe(false)
    expect(hasExplicitGoalResume(events, 2, 2)).toBe(false)
    expect(hasExplicitGoalResume([goal(3, 'pause'), goal(4, 'complete')], 1, 6)).toBe(false)
    expect(hasExplicitGoalResume([goal(3, 'resume', 'goal/snapshot')], 1, 6)).toBe(false)
    expect(hasExplicitGoalResume(events, undefined, 6)).toBe(false)
    expect(hasExplicitGoalResume(undefined, 1, 6)).toBe(false)
  })
})

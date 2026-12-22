import { describe, expect, it } from 'vitest'
import { canStep, eventForPhase, eventForWatchedPhase, IllegalMove, isAbsorbingState, isFinishedState, RUN_EVENTS, RUN_STATES, step, stepWatched } from '../leg-states.js'
import type { RunEvent, RunState } from '../leg-states.js'

/** Every move the table allows, written out: a move not on this list must throw. */
const ALLOWED: ReadonlyArray<readonly [RunState, RunEvent, RunState]> = [
  ['quoted', 'ask', 'awaiting-signature'],
  ['quoted', 'broke', 'failed'],
  ['awaiting-signature', 'signed', 'broadcast'],
  ['awaiting-signature', 'rejected', 'failed'],
  ['awaiting-signature', 'broke', 'failed'],
  ['awaiting-signature', 'cancelled', 'awaiting-signature'],
  ['broadcast', 'seen', 'confirming'],
  ['broadcast', 'finished', 'done'],
  ['broadcast', 'broke', 'failed'],
  ['broadcast', 'refund-due', 'refund-pending'],
  ['confirming', 'finished', 'done'],
  ['confirming', 'broke', 'failed'],
  ['confirming', 'refund-due', 'refund-pending'],
  ['refund-pending', 'refunded', 'refunded'],
  ['broadcast', 'refunded', 'refunded'],
  ['confirming', 'refunded', 'refunded'],
  ['refund-pending', 'finished', 'done'],
  ['refund-pending', 'rejected', 'refund-pending'],
  ['refund-pending', 'cancelled', 'refund-pending']
]

describe('the state table of a leg', () => {
  it('allows exactly the listed moves and throws for every other pair', () => {
    for (const state of RUN_STATES) {
      for (const event of RUN_EVENTS) {
        const listed = ALLOWED.find(([from, on]) => from === state && on === event)
        if (listed === undefined) {
          expect(() => step(state, event), `${state} + ${event}`).toThrow(IllegalMove)
          expect(canStep(state, event)).toBe(false)
        } else {
          expect(step(state, event), `${state} + ${event}`).toBe(listed[2])
        }
      }
    }
  })

  it('has no state between awaiting-signature and broadcast: the bytes on disk make a leg broadcast', () => {
    expect(RUN_STATES as readonly string[]).not.toContain('signed')
    expect(step('awaiting-signature', 'signed')).toBe('broadcast')
    for (const event of RUN_EVENTS) {
      if (event !== 'signed') expect(['broadcast', 'confirming', 'done']).not.toContain(canStep('awaiting-signature', event) ? step('awaiting-signature', event) : 'none')
    }
  })

  it('makes done, failed and refunded absorbing: nothing leaves them', () => {
    for (const state of ['done', 'failed', 'refunded'] as const) {
      expect(isAbsorbingState(state)).toBe(true)
      expect(isFinishedState(state)).toBe(true)
      for (const event of RUN_EVENTS) expect(canStep(state, event)).toBe(false)
    }
    expect(isAbsorbingState('refund-pending')).toBe(false)
    expect(isFinishedState('refund-pending')).toBe(false)
  })

  it('leads refund-pending only to its refund, or to done when the swap was claimed after all: never back to the leg\'s forward steps', () => {
    const reachable = new Set<RunState>()
    const walk = (state: RunState): void => {
      for (const event of RUN_EVENTS) {
        if (!canStep(state, event)) continue
        const next = step(state, event)
        if (!reachable.has(next)) { reachable.add(next); walk(next) }
      }
    }
    walk('refund-pending')
    expect([...reachable].sort()).toEqual(['done', 'refund-pending', 'refunded'])
  })

  it('keeps a refund signature answered no or closed due, and a forward one closed awaiting; only a no on a forward leg ends it', () => {
    expect(step('refund-pending', 'rejected')).toBe('refund-pending')
    expect(step('refund-pending', 'cancelled')).toBe('refund-pending')
    expect(step('awaiting-signature', 'cancelled')).toBe('awaiting-signature')
    expect(step('awaiting-signature', 'rejected')).toBe('failed')
  })

  it('lets a leg that is already confirming only finish, fail or fall back on its refund', () => {
    expect(RUN_EVENTS.filter((event) => canStep('confirming', event)).sort()).toEqual(['broke', 'finished', 'refund-due', 'refunded'])
  })

  it('reads an executor phase as the event it stands for from the state the leg is in, and as nothing from any other', () => {
    expect(eventForPhase('awaiting-signature', 'signed')).toBe('signed')
    expect(eventForPhase('broadcast', 'signed')).toBeUndefined()
    expect(eventForPhase('broadcast', 'broadcast')).toBeUndefined()
    expect(eventForPhase('broadcast', 'confirming')).toBe('seen')
    expect(eventForPhase('confirming', 'done')).toBe('finished')
    expect(eventForPhase('broadcast', 'failed')).toBe('broke')
    expect(eventForPhase('confirming', 'refund-pending')).toBe('refund-due')
    expect(eventForPhase('refund-pending', 'refunded')).toBe('refunded')
    // A facilitator may send the coins back with no step of the person's.
    for (const state of ['broadcast', 'confirming'] as const) expect(eventForPhase(state, 'refunded'), state).toBe('refunded')
    expect(eventForPhase('refund-pending', 'done')).toBe('finished')
    expect(eventForPhase('refund-pending', 'failed')).toBeUndefined()
    expect(eventForPhase('refund-pending', 'broadcast')).toBeUndefined()
    expect(eventForPhase('done', 'failed')).toBeUndefined()
    expect(eventForPhase('refunded', 'refunded')).toBeUndefined()
    expect(eventForPhase('broadcast', 'nonsense')).toBeUndefined()
  })
})

describe('the one way out of failed: a lockup that is watched', () => {
  it('leaves failed absorbing for every event of the table, and opens only three moves for a leg whose lockup or send is watched', () => {
    for (const event of RUN_EVENTS) {
      expect(canStep('failed', event)).toBe(false)
      if (event === 'refund-due') expect(stepWatched(event)).toBe('refund-pending')
      else if (event === 'finished') expect(stepWatched(event)).toBe('done')
      else if (event === 'seen') expect(stepWatched(event)).toBe('confirming')
      else expect(() => stepWatched(event), event).toThrow(IllegalMove)
    }
  })

  it('reads a phase of the executor as the event a watched leg takes, and as nothing from any other phase', () => {
    expect(eventForWatchedPhase('refund-pending')).toBe('refund-due')
    expect(eventForWatchedPhase('done')).toBe('finished')
    expect(eventForWatchedPhase('confirming')).toBe('seen')
    for (const phase of ['signed', 'broadcast', 'failed', 'refunded']) expect(eventForWatchedPhase(phase), phase).toBeUndefined()
  })
})

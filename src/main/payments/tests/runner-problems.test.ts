// What the runner lists as a payment that cannot go on: a wait that lapsed at the site's deadline is no service's trouble, a deadline that passed while a service had the step is.
import { describe, expect, it } from 'vitest'
import { problemsOf } from '../runner-problems.js'
import type { ProblemSources } from '../runner-problems.js'
import type { StoredLeg } from '../in-progress-model.js'
import { heldOf, legOf, paymentOf, storedLeg } from './payments-fixture.js'

const EMPTY: Omit<ProblemSources, 'payments'> = { parked: new Map(), slow: new Set(), swapsWait: new Set(), swapInCopy: new Set(), unreadable: 0, unreadableSince: 0 }

/** A payment whose second step ended as `change` makes that step. */
const endedAt = (change: Partial<StoredLeg>): ProblemSources => ({
  ...EMPTY,
  payments: [paymentOf({ legs: [storedLeg({ state: 'done' }), storedLeg({ leg: legOf(true), state: 'failed', ...change })] })]
})

describe('a step that ended at the site\'s deadline', () => {
  it('is listed against no service when the person\'s wait for it lapsed', () => {
    expect(problemsOf(endedAt({ stop: 'wait-lapsed' }))).toEqual([])
  })

  it('is listed against its service when the deadline passed while it was asked, or after bytes were signed for it', () => {
    expect(problemsOf(endedAt({ stop: 'deadline-passed' }))).toMatchObject([{ reason: 'deadline-passed' }])
    expect(problemsOf(endedAt({ stop: 'deadline-passed', held: heldOf({ phase: 'failed' }) }))).toMatchObject([{ reason: 'deadline-passed' }])
  })
})

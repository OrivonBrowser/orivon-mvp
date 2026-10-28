import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { ConformanceReport } from '../../standards/conformance.js'
import { hasOwnPrincipal, isVerifiedImplementation } from '../grant-record.js'
import type { GrantConformance, IntegrationGrant } from '../grant-record.js'
import { HASH, ORIGIN } from './fixtures.js'

const report: ConformanceReport = { passed: 4, answered: 3, ran: 4, skipped: 1, failed: [] }
const run = (over: Partial<GrantConformance> = {}): GrantConformance => ({ ...report, at: 5, ...over })

describe('isVerifiedImplementation', () => {
  it('holds when every vector that ran passed and at least one expected a value or a shape', () => {
    expect(isVerifiedImplementation(run())).toBe(true)
    expect(isVerifiedImplementation(run({ answered: 1 }))).toBe(true)
  })

  it('does not hold for a run that passed only refusals', () => {
    expect(isVerifiedImplementation(run({ passed: 1, ran: 1, answered: 0 }))).toBe(false)
  })

  it('does not hold for a run with a failed vector, or one that ran fewer than it passed', () => {
    expect(isVerifiedImplementation(run({ passed: 3, failed: [{ fn: 'getBalance', reason: 'wrong shape' }] }))).toBe(false)
    expect(isVerifiedImplementation(run({ passed: 3 }))).toBe(false)
  })

  it('does not hold when nothing ran, or the record has no run', () => {
    expect(isVerifiedImplementation(run({ passed: 0, ran: 0, answered: 0 }))).toBe(false)
    expect(isVerifiedImplementation(undefined)).toBe(false)
  })

  it('does not hold for a count that is not a whole number', () => {
    expect(isVerifiedImplementation(run({ passed: 0, ran: 0, answered: 1 }))).toBe(false)
    expect(isVerifiedImplementation(run({ answered: 5 }))).toBe(false)
    expect(isVerifiedImplementation(run({ answered: Number.NaN }))).toBe(false)
    expect(isVerifiedImplementation(run({ answered: 0.5 }))).toBe(false)
  })
})

describe('hasOwnPrincipal', () => {
  const grant: IntegrationGrant = {
    principal: integrationPrincipal(ORIGIN, 'drpc') ?? '',
    origin: ORIGIN,
    declarationId: 'drpc',
    type: 'network-node',
    scope: 'browser',
    grants: [{ id: 'network-node', risk: 5, optional: false, on: true }],
    uses: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }],
    providerOverrides: {},
    declarationHash: HASH,
    conformance: run(),
    grantedAt: 6
  }

  it('is true for the principal the origin and the declaration id make', () => {
    expect(hasOwnPrincipal(grant)).toBe(true)
  })

  it('is false for another integration\'s principal, a site\'s, a forged one and an origin that makes none', () => {
    expect(hasOwnPrincipal({ ...grant, principal: integrationPrincipal(ORIGIN, 'other') ?? '' })).toBe(false)
    expect(hasOwnPrincipal({ ...grant, principal: ORIGIN })).toBe(false)
    expect(hasOwnPrincipal({ ...grant, principal: 'internal:browser' })).toBe(false)
    expect(hasOwnPrincipal({ ...grant, origin: 'https://site.example/path' })).toBe(false)
  })
})

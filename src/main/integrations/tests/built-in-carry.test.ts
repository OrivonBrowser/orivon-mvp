// What the person gave a row that an earlier build ran under a principal of its own, on the row that took it over: what they allowed it and nothing else, the daily limits they set, the providers they chose
// for it and its mode, once. Over the real service and the real ledger, with the new row as its package's pre-install draws it.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../../broker/use-contracts.js'
import { carriedInto, carryBuiltInRecords } from '../built-in-carry.js'
import type { BuiltInCarried } from '../built-in-carry.js'
import { grantFor } from './support.js'
import { AGENT, ASSISTANT, CHAIN, KEYS, TOKENS, assistantRig } from './use-groups-rig.js'
import type { Rig } from './use-groups-rig.js'

const EARLIER = 'https://earlier.invalid'
const WAS = integrationPrincipal(EARLIER, 'assistant') ?? ''
const CARRY: readonly BuiltInCarried[] = [{ was: WAS, now: AGENT }]

interface Earlier { readonly uses: Record<string, readonly string[]>, readonly limits?: Record<string, number>, readonly overrides?: Record<string, string> }

/** The assistant drawn with `spend` on and no limit, beside what the earlier build kept for the row it took over. */
function rigWith (earlier: Earlier | undefined): Rig {
  const rig = assistantRig([])
  rig.service.grants.put({ ...rig.record()!, uses: [{ code: CHAIN, groups: ['read', 'broadcast'] }, { code: TOKENS, groups: ['spend'] }], providerOverrides: {} })
  rig.use.restorePrincipal(AGENT, TOKENS, ['spend'], {})
  if (earlier !== undefined) {
    const uses = Object.entries(earlier.uses).map(([code, groups]) => ({ code, groups }))
    rig.service.grants.put(grantFor(ASSISTANT, EARLIER, { grants: [], uses, providerOverrides: earlier.overrides ?? {} }))
    for (const { code, groups } of uses) for (const group of groups) rig.use.restorePrincipal(WAS, code, [group], earlier.limits?.[group] === undefined ? {} : { [group]: earlier.limits[group]! })
  }
  return rig
}

const carry = (rig: Rig, { use = rig.use, moveMode = () => true, privateSession = false }: { use?: BrokerUseMethods, moveMode?: () => boolean, privateSession?: boolean } = {}): string[] => {
  const log: string[] = []
  carryBuiltInRecords({ integrations: { entries: rig.service.entries, grants: rig.service.grants, privateSession }, use, moveMode, log: (line) => { log.push(line) } }, CARRY)
  return log
}
const held = (rig: Rig, principal = AGENT): Record<string, unknown> => Object.fromEntries(rig.use.grantedPrincipal(principal).map((row) => [`${row.code} ${row.group}`, row.dailyBudget ?? 'default']))
const recorded = (rig: Rig): Record<string, readonly string[]> => Object.fromEntries((rig.record()?.uses ?? []).map((use) => [use.code, use.groups]))

describe('what the person allowed a row an earlier build ran', () => {
  it('is what the row that took over holds: a group they had turned on is on though its package draws it off, one they had turned off is off though it is drawn on', () => {
    const rig = rigWith({ uses: { [CHAIN]: ['read', 'broadcast'], [TOKENS]: ['publish'] } })
    expect(carry(rig)).toEqual([])
    expect(recorded(rig)).toEqual({ [CHAIN]: ['read', 'broadcast'], [TOKENS]: ['publish'] })
    expect(Object.keys(held(rig)).sort()).toEqual([`${CHAIN} broadcast`, `${CHAIN} read`, `${TOKENS} publish`])
  })

  it('gives nothing of a code they allowed nothing of, and nothing of one the new declaration does not ask for', () => {
    const rig = rigWith({ uses: { [CHAIN]: ['read', 'broadcast'], 'OTHER_0_1@other.eth': ['act'] } })
    carry(rig)
    expect(recorded(rig)).toEqual({ [CHAIN]: ['read', 'broadcast'] })
    expect(Object.keys(held(rig)).some((row) => row.startsWith(TOKENS) || row.startsWith(KEYS) || row.startsWith('OTHER'))).toBe(false)
  })

  it('keeps what a code it cannot do without was given, whatever the earlier record says of it', () => {
    const rig = rigWith({ uses: { [TOKENS]: ['spend'] } })
    carry(rig)
    expect(recorded(rig)[CHAIN]).toEqual(['read', 'broadcast'])
  })

  it('keeps the daily limit they had set, on a group both rows hold and on one only the earlier one held', () => {
    const rig = rigWith({ uses: { [CHAIN]: ['read', 'broadcast'], [TOKENS]: ['spend'] }, limits: { spend: 123_456 } })
    carry(rig)
    expect(held(rig)[`${TOKENS} spend`]).toBe(123_456)
  })

  it('keeps the provider they chose for the integration alone, of a code the new declaration asks for', () => {
    const rig = rigWith({ uses: { [CHAIN]: ['read', 'broadcast'] }, overrides: { [CHAIN]: 'builtin:chain', 'OTHER_0_1@other.eth': 'builtin:gone' } })
    carry(rig)
    expect(rig.record()?.providerOverrides).toEqual({ [CHAIN]: 'builtin:chain' })
  })

  it('leaves nothing of the earlier row, so a second start changes nothing the person has changed since', () => {
    const rig = rigWith({ uses: { [CHAIN]: ['read', 'broadcast'], [TOKENS]: ['spend', 'publish'] } })
    carry(rig)
    expect(rig.service.grants.get(WAS)).toBeUndefined()
    expect(held(rig, WAS)).toEqual({})
    rig.use.revokePrincipal(AGENT, TOKENS, 'publish')
    carry(rig)
    expect(Object.keys(held(rig))).not.toContain(`${TOKENS} publish`)
  })
})

describe('a row that took over with nothing to take, or that cannot take it yet', () => {
  it('stays as its package drew it when the person was never asked about the earlier one', () => {
    const rig = rigWith(undefined)
    carry(rig)
    expect(recorded(rig)).toEqual({ [CHAIN]: ['read', 'broadcast'], [TOKENS]: ['spend'] })
  })

  it('is carried to at the next start when its mode could not be written, and nothing has moved until then', () => {
    const rig = rigWith({ uses: { [TOKENS]: ['publish'] } })
    carry(rig, { moveMode: () => false })
    expect(recorded(rig)[TOKENS]).toEqual(['spend'])
    expect(rig.service.grants.get(WAS)).toBeDefined()
    carry(rig)
    expect(recorded(rig)[TOKENS]).toEqual(['publish'])
  })

  it('is carried to at the next start when the ledger could not be written, with the limit still there to read', () => {
    const rig = rigWith({ uses: { [CHAIN]: ['read', 'broadcast'], [TOKENS]: ['spend'] }, limits: { spend: 5000 } })
    const failing = { ...rig.use, restorePrincipal: () => { throw new Error('the disk is full') } } as unknown as BrokerUseMethods
    expect(carry(rig, { use: failing })).toHaveLength(1)
    expect(rig.service.grants.get(WAS)).toBeDefined()
    carry(rig)
    expect(held(rig)[`${TOKENS} spend`]).toBe(5000)
    expect(rig.service.grants.get(WAS)).toBeUndefined()
  })

  it('is given nothing in a private session', () => {
    const rig = rigWith({ uses: { [TOKENS]: ['publish'] } })
    carry(rig, { privateSession: true })
    expect(recorded(rig)[TOKENS]).toEqual(['spend'])
    expect(rig.service.grants.get(WAS)).toBeDefined()
  })
})

it('an optional row of the package keeps the switch the person had set, and one the earlier build did not have starts as drawn', () => {
  const record = grantFor(ASSISTANT, 'https://new.example', { grants: [{ id: 'background', risk: 3, optional: true, on: true }, { id: 'share', risk: 3, optional: true, on: false }, { id: 'core', risk: 7, optional: false, on: true }] })
  const earlier = grantFor(ASSISTANT, EARLIER, { grants: [{ id: 'background', risk: 3, optional: true, on: false }] })
  expect(carriedInto(record, earlier, ASSISTANT).grants.map((grant) => [grant.id, grant.on])).toEqual([['background', false], ['share', false], ['core', true]])
})

import { describe, expect, it, vi } from 'vitest'
import type { CodeGrantPlan, PlanCode } from '../../../broker/use-contracts.js'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import { APP, stubBroker } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { BrokerCall } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { codesAllowed, declaredCodePlan, grantAllowedCodes } from '../install-consent-codes.js'

const entry = (code: string, groups: Array<{ id: string, granted?: boolean }>, extra: Partial<PlanCode> = {}): PlanCode => ({
  code,
  known: groups.length > 0,
  groups: groups.map(({ id, granted }) => ({ id, words: id, risk: 2, section: 'read', alreadyGranted: granted === true })),
  declined: false,
  ...extra
})
const planOf = (...codes: PlanCode[]): CodeGrantPlan => ({ origin: APP, codes, unasked: codes.length > 0 })
const declaring = (...standards: string[]) => ({ ...manifestWith({}), standards })
const brokerOf = (plan: CodeGrantPlan, calls: BrokerCall[] = []): ReturnType<typeof stubBroker> => stubBroker(calls, { use: { plan: () => plan, grant: () => {} } })

describe('declaredCodePlan', () => {
  it('reads nothing of the broker for a manifest that declares no code', () => {
    const calls: BrokerCall[] = []
    expect(declaredCodePlan(brokerOf(planOf(), calls), APP, manifestWith({}))).toBeUndefined()
    expect(declaredCodePlan(brokerOf(planOf(), calls), APP, declaring())).toBeUndefined()
    expect(calls).toEqual([])
  })

  it('plans the declared codes for the origin, all their groups', () => {
    const calls: BrokerCall[] = []
    const plan = planOf(entry('ETH_NET_0_1', [{ id: 'read' }]))
    expect(declaredCodePlan(brokerOf(plan, calls), APP, declaring('ETH_NET_0_1'))).toEqual(plan)
    expect(calls).toEqual([{ method: 'use.plan', origin: APP, args: [['ETH_NET_0_1']] }])
  })

  it('keeps a described code with a group to switch, and drops one nothing describes, a declined one and one fully granted', () => {
    const plan = planOf(
      entry('ETH_NET_0_1', [{ id: 'read', granted: true }, { id: 'broadcast' }]),
      entry('XMR_0_1', []),
      entry('WEB3_SCORE_0_1', [{ id: 'read' }], { declined: true }),
      entry('IPFS_0_1', [{ id: 'read', granted: true }])
    )
    const asked = declaredCodePlan(brokerOf(plan), APP, declaring('ETH_NET_0_1', 'XMR_0_1', 'WEB3_SCORE_0_1', 'IPFS_0_1'))
    expect(asked?.codes.map((code) => code.code)).toEqual(['ETH_NET_0_1'])
    expect(asked?.unasked).toBe(true)
  })

  it('is undefined when nothing is left to ask', () => {
    expect(declaredCodePlan(brokerOf(planOf(entry('XMR_0_1', []))), APP, declaring('XMR_0_1'))).toBeUndefined()
  })
})

describe('codesAllowed', () => {
  const plan = planOf(entry('ETH_NET_0_1', [{ id: 'read' }, { id: 'broadcast' }, { id: 'sign', granted: true }]), entry('WEB3_SCORE_0_1', [{ id: 'read' }]))

  it('keeps the groups the plan offered, in its order', () => {
    expect(codesAllowed(plan, [{ code: 'WEB3_SCORE_0_1', groups: ['read'] }, { code: 'ETH_NET_0_1', groups: ['broadcast', 'read'] }])).toEqual([
      { code: 'ETH_NET_0_1', groups: ['read', 'broadcast'] },
      { code: 'WEB3_SCORE_0_1', groups: ['read'] }
    ])
  })

  it('drops a group not offered, one already granted, a code not in the plan and a code with nothing left', () => {
    expect(codesAllowed(plan, [{ code: 'ETH_NET_0_1', groups: ['wipe', 'sign'] }, { code: 'XMR_0_1', groups: ['read'] }])).toEqual([])
    expect(codesAllowed(plan, [])).toEqual([])
  })
})

describe('grantAllowedCodes', () => {
  const codes = { plan: planOf(entry('ETH_NET_0_1', [{ id: 'read' }])), groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] }

  it('grants remembered, asked at install', () => {
    const calls: BrokerCall[] = []
    grantAllowedCodes(brokerOf(codes.plan, calls), APP, codes)
    expect(calls).toEqual([{ method: 'use.grant', origin: APP, args: [codes.plan, { decision: 'remembered', groups: codes.groups }, { askedAtInstall: true }] }])
  })

  it('records what the page it was asked on was served under, as a code asked for later does', () => {
    const calls: BrokerCall[] = []
    grantAllowedCodes(brokerOf(codes.plan, calls), APP, codes, 'unchecked-https')
    expect((calls[0]?.args as unknown[])[2]).toEqual({ askedAtInstall: true, givenUnder: 'unchecked-https' })
  })

  it('grants nothing for no answer, or an answer with no group', () => {
    const calls: BrokerCall[] = []
    grantAllowedCodes(brokerOf(codes.plan, calls), APP, undefined)
    grantAllowedCodes(brokerOf(codes.plan, calls), APP, { plan: codes.plan, groups: [] })
    expect(calls).toEqual([])
  })

  it('logs and goes on when the broker refuses', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const refusing = stubBroker([], { use: { grant: () => { throw new Error('limit') } } })
    expect(() => { grantAllowedCodes(refusing, APP, codes) }).not.toThrow()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

import { describe, expect, it, vi } from 'vitest'
import { grantAll, grantNone, dismissed } from './install-consent.test-helpers.js'
import type { InstallConsentPrompt } from '../install-consent.js'
import { applyInstallConsent, askInstallConsent } from '../install-consent-ask.js'
import type { DialogCaller } from '../request-grant.js'
import { APP, stubBroker } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { BrokerCall } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { CodeGrantAnswer, CodeGrantPlan, PlanCode } from '../../../broker/use-contracts.js'
import type { Manifest } from '../../../contracts/index.js'

// The first visit's two halves of the install question (ADR-0074): asking decides and records nothing,
// applying grants only once the files are checked, and closing with nothing switched on is a no.

const MANIFEST = manifestWith({ net: { tcp: { connect: ['api.example.com:443'] } }, fs: { quotaBytes: 1024 } })
const PER_CAPABILITY = { ...MANIFEST, consentGranularity: 'per-capability' as const }
const present: DialogCaller = { window: () => undefined, stillOn: () => true }
const gone: DialogCaller = { window: () => undefined, stillOn: () => false }

function broker (calls: BrokerCall[] = [], held: readonly string[] = [], declined: readonly string[] | undefined = undefined): ReturnType<typeof stubBroker> {
  return stubBroker(calls, {
    grants: async () => held.map((capability) => ({ id: capability, origin: APP, capability: capability as 'fs', patterns: [], grantedAt: 0 })),
    declinedCapabilitiesFor: async () => declined as undefined,
    clearDeclinedConsent: async () => {},
    recordDeclinedConsent: async () => {},
    grant: async (origin, capability, patterns) => ({ id: 'g', origin, capability, patterns, grantedAt: 0 })
  })
}

describe('askInstallConsent', () => {
  it('accepts every switched-on capability, and touches no grant', async () => {
    const calls: BrokerCall[] = []
    const ask = await askInstallConsent(broker(calls), grantAll, APP, MANIFEST)
    expect(ask).toEqual({ outcome: 'accepted', capabilities: expect.arrayContaining(['tcp.connect', 'fs']), refused: [] })
    expect(calls.filter((call) => call.method === 'grant' || call.method === 'recordDeclinedConsent' || call.method === 'clearDeclinedConsent')).toEqual([])
  })

  it('accepts a subset and names what was left off, for both granularities', async () => {
    const onlyFs: InstallConsentPrompt = async () => ['fs']
    expect(await askInstallConsent(broker(), onlyFs, APP, MANIFEST)).toEqual({ outcome: 'accepted', capabilities: ['fs'], refused: ['tcp.connect'] })
    expect(await askInstallConsent(broker(), onlyFs, APP, PER_CAPABILITY)).toEqual({ outcome: 'accepted', capabilities: ['fs'], refused: ['tcp.connect'] })
  })

  it('is denied when the question was closed with nothing switched on, and records nothing', async () => {
    const calls: BrokerCall[] = []
    expect(await askInstallConsent(broker(calls), grantNone, APP, MANIFEST)).toEqual({ outcome: 'denied' })
    expect(await askInstallConsent(broker(calls), grantNone, APP, PER_CAPABILITY)).toEqual({ outcome: 'denied' })
    expect(calls.some((call) => call.method === 'recordDeclinedConsent')).toBe(false)
  })

  it('is left for Escape, a closed tab, a navigation, a prompt that failed, or a tab that moved on', async () => {
    expect(await askInstallConsent(broker(), dismissed, APP, MANIFEST)).toEqual({ outcome: 'left' })
    expect(await askInstallConsent(broker(), dismissed, APP, PER_CAPABILITY)).toEqual({ outcome: 'left' })
    expect(await askInstallConsent(broker(), async () => { throw new Error('no window') }, APP, MANIFEST)).toEqual({ outcome: 'left' })
    expect(await askInstallConsent(broker(), grantAll, APP, MANIFEST, gone)).toEqual({ outcome: 'left' })
    expect(await askInstallConsent(broker(), grantAll, APP, MANIFEST, present)).toMatchObject({ outcome: 'accepted' })
  })

  it('asks nothing of a manifest that declares nothing, or whose declared set is all held, or when no prompt is wired', async () => {
    const consent = vi.fn(grantAll)
    expect(await askInstallConsent(broker(), consent, APP, manifestWith({}))).toEqual({ outcome: 'not-asked' })
    expect(await askInstallConsent(broker([], ['tcp.connect', 'fs']), consent, APP, MANIFEST)).toEqual({ outcome: 'not-asked' })
    expect(await askInstallConsent(broker(), undefined, APP, MANIFEST)).toEqual({ outcome: 'not-asked' })
    expect(consent).not.toHaveBeenCalled()
  })

  it('does not ask again about a capability an earlier question already refused', async () => {
    const consent = vi.fn(grantAll)
    expect(await askInstallConsent(broker([], [], ['tcp.connect', 'fs']), consent, APP, MANIFEST)).toEqual({ outcome: 'not-asked' })
    expect(consent).not.toHaveBeenCalled()
  })

  it('asks only about what is outstanding, and never accepts what it did not ask about', async () => {
    const consent = vi.fn<InstallConsentPrompt>(async () => ['fs', 'tcp.connect', 'id'])
    const ask = await askInstallConsent(broker([], ['fs']), consent, APP, MANIFEST)
    expect(consent).toHaveBeenCalledWith(APP, MANIFEST, ['tcp.connect'])
    expect(ask).toEqual({ outcome: 'accepted', capabilities: ['tcp.connect'], refused: [] })
  })
})

describe('applyInstallConsent', () => {
  it('grants each accepted capability, bounded by the manifest, after clearing an old decline', async () => {
    const calls: BrokerCall[] = []
    await applyInstallConsent(broker(calls), APP, MANIFEST, { outcome: 'accepted', capabilities: ['tcp.connect', 'fs'], refused: [] })
    const granted = calls.filter((call) => call.method === 'grant').map((call) => (call.args as { capability: string }).capability)
    expect(granted.sort()).toEqual(['fs', 'tcp.connect'])
    expect(calls.findIndex((call) => call.method === 'clearDeclinedConsent')).toBeLessThan(calls.findIndex((call) => call.method === 'grant'))
  })

  it('records the capabilities refused one by one, as the old question did, and grants only the rest', async () => {
    const calls: BrokerCall[] = []
    await applyInstallConsent(broker(calls), APP, PER_CAPABILITY, { outcome: 'accepted', capabilities: ['fs'], refused: ['tcp.connect'] })
    expect(calls).toContainEqual({ method: 'recordDeclinedConsent', origin: APP, args: ['tcp.connect'] })
    expect(calls.filter((call) => call.method === 'grant')).toHaveLength(1)
  })

  it('does nothing for an answer that granted nothing', async () => {
    const calls: BrokerCall[] = []
    await applyInstallConsent(broker(calls), APP, MANIFEST, { outcome: 'denied' })
    await applyInstallConsent(broker(calls), APP, MANIFEST, { outcome: 'not-asked' })
    expect(calls).toEqual([])
  })
})

describe('the codes a manifest declares', () => {
  const entry = (code: string, groups: string[], extra: Partial<PlanCode> = {}): PlanCode => ({ code, known: groups.length > 0, groups: groups.map((id) => ({ id, words: id, risk: 2, section: 'read', alreadyGranted: false })), declined: false, ...extra })
  const PLAN: CodeGrantPlan = { origin: APP, unasked: true, codes: [entry('ETH_NET_0_1', ['read', 'broadcast']), entry('XMR_0_1', []), entry('WEB3_SCORE_0_1', ['read'], { declined: true })] }
  const ASKED: CodeGrantPlan = { ...PLAN, codes: [PLAN.codes[0] as PlanCode] }
  const DECLARING: Manifest = { ...MANIFEST, standards: ['ETH_NET_0_1', 'XMR_0_1', 'WEB3_SCORE_0_1'] }
  const CODES_ONLY: Manifest = { ...manifestWith({}), standards: ['ETH_NET_0_1'] }
  const withPlan = (calls: BrokerCall[] = [], plan: CodeGrantPlan = PLAN): ReturnType<typeof stubBroker> => stubBroker(calls, {
    grants: async () => [],
    declinedCapabilitiesFor: async () => undefined,
    clearDeclinedConsent: async () => {},
    recordDeclinedConsent: async () => {},
    grant: async (origin, capability, patterns) => ({ id: 'g', origin, capability, patterns, grantedAt: 0 }),
    use: { plan: () => plan, grant: () => {} }
  })
  const onlyRead: InstallConsentPrompt = async (_origin, _manifest, capabilities) => ({ capabilities, codes: [{ code: 'ETH_NET_0_1', groups: ['read'] }] })

  it('asks with the plan narrowed to what a code row can show: a described code with a group to switch, not declined', async () => {
    const consent = vi.fn(onlyRead)
    await askInstallConsent(withPlan(), consent, APP, DECLARING)
    expect(consent).toHaveBeenCalledWith(APP, DECLARING, expect.arrayContaining(['fs']), undefined, ASKED)
  })

  it('reads no plan of the broker and passes the prompt no codes for a manifest that declares none', async () => {
    const calls: BrokerCall[] = []
    const consent = vi.fn(grantAll)
    await askInstallConsent(withPlan(calls), consent, APP, MANIFEST)
    expect(calls.some((call) => call.method === 'use.plan')).toBe(false)
    expect(consent.mock.calls[0]).toHaveLength(3)
  })

  it('is accepted with the groups allowed and the plan they were allowed against, and what was left off is not a refusal', async () => {
    const calls: BrokerCall[] = []
    const ask = await askInstallConsent(withPlan(calls), onlyRead, APP, DECLARING)
    expect(ask).toEqual({ outcome: 'accepted', capabilities: expect.arrayContaining(['fs']), refused: [], codes: { plan: ASKED, groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] } })
    expect(calls.some((call) => call.method === 'recordDeclinedConsent' || call.method === 'use.declineFor')).toBe(false)
  })

  it('is accepted on a code group alone, even when every capability is left off', async () => {
    const codesOnly: InstallConsentPrompt = async () => ({ capabilities: [], codes: [{ code: 'ETH_NET_0_1', groups: ['broadcast'] }] })
    expect(await askInstallConsent(withPlan(), codesOnly, APP, DECLARING)).toMatchObject({ outcome: 'accepted', capabilities: [], refused: expect.arrayContaining(['fs']), codes: { groups: [{ code: 'ETH_NET_0_1', groups: ['broadcast'] }] } })
  })

  it('is denied when the question was closed with every capability and every group off', async () => {
    const none: InstallConsentPrompt = async () => ({ capabilities: [], codes: [] })
    expect(await askInstallConsent(withPlan(), none, APP, DECLARING)).toEqual({ outcome: 'denied' })
    expect(await askInstallConsent(withPlan(), grantNone, APP, DECLARING)).toEqual({ outcome: 'denied' })
  })

  it('never refuses an app over a question that asked only about codes: closed with every group off, or not drawn, it is not asked', async () => {
    const none: InstallConsentPrompt = async () => ({ capabilities: [], codes: [] })
    expect(await askInstallConsent(withPlan(), none, APP, CODES_ONLY)).toEqual({ outcome: 'not-asked' })
    expect(await askInstallConsent(withPlan(), dismissed, APP, CODES_ONLY)).toEqual({ outcome: 'not-asked' })
  })

  it('never accepts a group it did not offer, a code it did not ask, or a capability it did not ask about', async () => {
    const wild: InstallConsentPrompt = async () => ({ capabilities: ['id'], codes: [{ code: 'ETH_NET_0_1', groups: ['wipe'] }, { code: 'WEB3_SCORE_0_1', groups: ['read'] }, { code: 'XMR_0_1', groups: ['read'] }] })
    expect(await askInstallConsent(withPlan(), wild, APP, DECLARING)).toEqual({ outcome: 'denied' })
  })

  it('asks a manifest that declares only codes, and a manifest whose codes are all granted or described by nothing asks nothing', async () => {
    const consent = vi.fn<InstallConsentPrompt>(async () => ({ capabilities: [], codes: [{ code: 'ETH_NET_0_1', groups: ['read'] }] }))
    expect(await askInstallConsent(withPlan(), consent, APP, CODES_ONLY)).toMatchObject({ outcome: 'accepted', capabilities: [], refused: [] })
    expect(consent).toHaveBeenCalledWith(APP, CODES_ONLY, [], undefined, ASKED)
    const held: PlanCode = { code: 'ETH_NET_0_1', known: true, declined: false, groups: [{ id: 'read', words: 'read', risk: 2, section: 'read', alreadyGranted: true }] }
    const granted: CodeGrantPlan = { ...PLAN, codes: [held] }
    expect(await askInstallConsent(withPlan([], granted), consent, APP, CODES_ONLY)).toEqual({ outcome: 'not-asked' })
    expect(await askInstallConsent(withPlan([], { ...PLAN, codes: [entry('XMR_0_1', [])] }), consent, APP, CODES_ONLY)).toEqual({ outcome: 'not-asked' })
    expect(consent).toHaveBeenCalledTimes(1)
  })

  it('is left for a way out of the question, codes or not', async () => {
    expect(await askInstallConsent(withPlan(), dismissed, APP, DECLARING)).toEqual({ outcome: 'left' })
    expect(await askInstallConsent(withPlan(), onlyRead, APP, DECLARING, gone)).toEqual({ outcome: 'left' })
  })

  describe('applyInstallConsent', () => {
    const answer = (groups: CodeGrantAnswer['groups']): Parameters<typeof applyInstallConsent>[3] => ({ outcome: 'accepted', capabilities: ['fs'], refused: [], codes: { plan: ASKED, groups } })

    it('grants the groups allowed, remembered and marked as asked at install, after the capabilities', async () => {
      const calls: BrokerCall[] = []
      await applyInstallConsent(withPlan(calls), APP, DECLARING, answer([{ code: 'ETH_NET_0_1', groups: ['read'] }]))
      const used = calls.find((call) => call.method === 'use.grant')
      expect(used?.args).toEqual([ASKED, { decision: 'remembered', groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] }, { askedAtInstall: true, givenUnder: 'checked' }])
      expect(calls.findIndex((call) => call.method === 'grant')).toBeLessThan(calls.findIndex((call) => call.method === 'use.grant'))
    })

    it('grants no code when none was allowed, and keeps going when granting one fails', async () => {
      const calls: BrokerCall[] = []
      await applyInstallConsent(withPlan(calls), APP, DECLARING, { outcome: 'accepted', capabilities: ['fs'], refused: [] })
      expect(calls.some((call) => call.method === 'use.grant')).toBe(false)
      const failing = stubBroker([], { grants: async () => [], clearDeclinedConsent: async () => {}, recordDeclinedConsent: async () => {}, grant: async (o, c, p) => ({ id: 'g', origin: o, capability: c, patterns: p, grantedAt: 0 }), use: { grant: () => { throw new Error('limit') } } })
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      await expect(applyInstallConsent(failing, APP, DECLARING, answer([{ code: 'ETH_NET_0_1', groups: ['read'] }]))).resolves.toBeUndefined()
      expect(log).toHaveBeenCalled()
      log.mockRestore()
    })

    it('leaves the earlier refusals of capabilities as they were when only codes were asked', async () => {
      const calls: BrokerCall[] = []
      await applyInstallConsent(withPlan(calls), APP, CODES_ONLY, { outcome: 'accepted', capabilities: [], refused: [], codes: { plan: ASKED, groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] } })
      expect(calls.map((call) => call.method)).toEqual(['use.grant'])
    })
  })
})

import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { APP, baseDeps, manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { SubsystemContext } from '../../registry.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { mixedVerdict } from '../../../trust/score-mix.js'

// Whether an unlimited grant shows as a warning or as softened, by what the softening source says of the origin.

const OTHER = 'https://not-a-real-origin.invalid'

const NO_TRUST: SiteTrustSources = {
  isOriginServedFromCacheSync: () => false,
  pinCoverageFor: () => undefined,
  nameEvidenceFor: async () => undefined,
  levelOverrideFor: () => undefined,
  deliveryOverrideFor: () => undefined,
  localDdocHashFor: async () => undefined,
  providerVerdictFor: async () => mixedVerdict([{ status: 'off' }], true)
}

function ctxWith (broker: Broker): SubsystemContext {
  return { broker } as unknown as SubsystemContext
}

describe('createSiteInfoController -- an unlimited grant softened by the score', () => {
  it('shows an unlimited grant softened when the softening source says so for its origin, and asks it only for a page with a warned row', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } }, fs: {} }))
    await broker.grant(APP, 'tcp.connect', ['*:*'])
    const asked: string[] = []
    const softening: SiteTrustSources['softeningFor'] = async (origin) => { asked.push(origin); return await Promise.resolve(origin === APP ? 4 : undefined) }
    const controller = createSiteInfoController(ctxWith(broker), { ...NO_TRUST, softeningFor: softening })

    expect((await controller.siteSummaryFor(APP)).warning).toBe(false)
    expect(asked).toEqual([APP])

    const plain = createBroker(baseDeps())
    await plain.registerApp(OTHER, manifestWith({ fs: {} }))
    await plain.grant(OTHER, 'fs', [])
    asked.length = 0
    expect((await createSiteInfoController(ctxWith(plain), { ...NO_TRUST, softeningFor: softening }).siteSummaryFor(OTHER)).warning).toBe(false)
    expect(asked).toEqual([])
  })

  it('keeps the warning when the softening source says the origin does not soften', async () => {
    const broker = createBroker(baseDeps())
    await broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } } }))
    await broker.grant(APP, 'tcp.connect', ['*:*'])
    const controller = createSiteInfoController(ctxWith(broker), { ...NO_TRUST, softeningFor: async () => await Promise.resolve(undefined) })

    expect((await controller.siteSummaryFor(APP)).warning).toBe(true)
  })
})

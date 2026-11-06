import { describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { publishWebFetch } from '../../registry-web-fetch.js'
import type { WebFetch } from '../../standards/web-fetch/web-fetch-provider.js'
import { createSiteInfoController } from '../site-info-controller.js'
import type { SiteTrustSources } from '../site-info-controller.js'
import { mixedVerdict } from '../../../trust/score-mix.js'

const NO_TRUST: SiteTrustSources = {
  isOriginServedFromCacheSync: () => false,
  pinCoverageFor: () => undefined,
  nameEvidenceFor: async () => undefined,
  levelOverrideFor: () => undefined,
  deliveryOverrideFor: () => undefined,
  localDdocHashFor: async () => undefined,
  providerVerdictFor: async () => mixedVerdict([{ status: 'off' }], true)
}

const ORIGIN = 'https://bisq.eth'

describe('the pages read for a site\'s integrations, when its data is deleted from the site popup', () => {
  it('are forgotten by the page reader, for the site\'s origin', () => {
    const ctx = {} as unknown as SubsystemContext
    const forgetSite = vi.fn()
    publishWebFetch(ctx, { forgetSite } as unknown as WebFetch)
    createSiteInfoController(ctx, NO_TRUST).forgetWebReads(ORIGIN)
    expect(forgetSite).toHaveBeenCalledWith(ORIGIN)
  })

  it('are left alone, without an error, while no page reader is published', () => {
    const ctx = {} as unknown as SubsystemContext
    expect(() => { createSiteInfoController(ctx, NO_TRUST).forgetWebReads(ORIGIN) }).not.toThrow()
  })
})

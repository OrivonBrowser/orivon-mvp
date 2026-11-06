import { describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { publishModels } from '../../registry-models.js'
import type { ModelService } from '../../standards/model-providers/model-service.js'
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

describe('the calls a site made to the person\'s AI models, when its data is deleted from the site popup', () => {
  it('are forgotten by the models, for the site\'s origin', () => {
    const ctx = {} as unknown as SubsystemContext
    const forgetCallsOf = vi.fn()
    publishModels(ctx, { forgetCallsOf } as unknown as ModelService)
    createSiteInfoController(ctx, NO_TRUST).forgetModelCalls(ORIGIN)
    expect(forgetCallsOf).toHaveBeenCalledWith(ORIGIN)
  })

  it('are left alone, without an error, while no model connections are published', () => {
    const ctx = {} as unknown as SubsystemContext
    expect(() => { createSiteInfoController(ctx, NO_TRUST).forgetModelCalls(ORIGIN) }).not.toThrow()
  })
})

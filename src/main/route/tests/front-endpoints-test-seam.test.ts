// The seam of the fronts' endpoints is a test build's alone: an ordinary build, which is what a unit test runs as, publishes nothing and leaves the
// question to the verifier host as it is.

import { afterEach, describe, expect, it } from 'vitest'
import { installFrontEndpointsSeam, watchOutcomes } from '../front-endpoints-test-seam.js'

afterEach(() => { globalThis.__orivonDevFrontEndpoints = undefined })

describe('the fronts\' endpoints seam outside a test build', () => {
  it('publishes nothing', () => {
    installFrontEndpointsSeam({ name: () => ({ port: 1, username: 'orivon', secret: 'secret' }), bridge: () => ({ port: 3, username: 'orivon', secret: 'secret' }), tunnel: async () => ({ port: 2, username: 'orivon', secret: 'secret' }) })
    expect(globalThis.__orivonDevFrontEndpoints).toBeUndefined()
  })

  it('hands the question back as it is, so no answer of the host is kept', async () => {
    const ask = async (): Promise<{ kind: 'engine' }> => ({ kind: 'engine' })
    expect(watchOutcomes(ask)).toBe(ask)
  })
})

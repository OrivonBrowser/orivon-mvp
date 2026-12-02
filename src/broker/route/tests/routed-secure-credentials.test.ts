// A routed `connectSecure` loads the app's credentials as a direct one does, so it is refused the same way when they
// take the runtime longer than the broker allows to open: before the route is asked for a connection, and without the
// main thread opening them (../../adapters/credential-probe.ts).

import { Socket } from 'node:net'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { dialSecureThroughRoute } from '../routed-secure.js'
import type { Route } from '../provider.js'
import { probesRunning } from '../../adapters/credential-probe.js'
import { generateCostlyPfxFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'
import type { CostlyPfxFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'

let costly: CostlyPfxFixture

beforeAll(() => {
  // Twice what the broker allows to open at the very least, on any machine this runs on.
  costly = generateCostlyPfxFixture(2_000_000)
})

describe('a routed connectSecure with credentials that take too long to open', () => {
  it('is refused as invalid, naming the bundle, and the route is never asked to connect', async () => {
    const connect = vi.fn(async () => new Socket())
    const route: Route = { provider: { connect } }

    const error = await dialSecureThroughRoute(route, { host: 'secure.example', port: 443 }, { pfx: costly.pfx, passphrase: costly.passphrase }, new AbortController().signal)
      .then(() => undefined, (rejected: unknown) => rejected as { code: string, message: string })

    expect(error).toMatchObject({ code: 'invalid', message: 'pfx is too costly to decrypt' })
    expect(error?.message).not.toContain(costly.passphrase)
    expect(connect).not.toHaveBeenCalled()
    // The refused bundle's thread runs its derivation to the end: let it, so no later test meets a full set of workers.
    for (let waited = 0; probesRunning() > 0 && waited < 10_000; waited += 25) await new Promise((resolve) => setTimeout(resolve, 25))
  })
})

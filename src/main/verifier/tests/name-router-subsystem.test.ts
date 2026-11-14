// The name router is fed when the registry of integrations exists, so that what the browser reads at start (an app allowed before a restart, served
// again before any tab can ask) already sees which names are on the integration path.

import { afterEach, describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { servedByVerifier } from '../../../loader/fetch/verifier-origin.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { builtIn, seeded } from '../../integrations/tests/support.js'
import type { ClaimSource } from '../claim-source.js'
import { nameRouterSubsystem } from '../name-router-subsystem.js'
import type { NameRouterSource } from '../name-router-feed.js'

const ENS = builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'] })

function registry (entries: readonly IntegrationEntry[]): ClaimSource & NameRouterSource {
  return { entries: () => entries, revocationOf: () => undefined, grants: { stopped: () => new Set(), get: () => undefined, onChange: () => () => {} }, onChange: () => () => {} }
}

afterEach(() => { NAME_ROUTER.setGroups([]) })

describe('the subsystem that feeds the name router', () => {
  it('leaves every name on the engine path until it starts', () => {
    expect(servedByVerifier('https://shop.eth/')).toBe(false)
  })

  it('puts the names of a resolver the registry holds on the integration path as it starts, which the loader reads as the verifier\'s', async () => {
    await nameRouterSubsystem.afterReady?.({ integrations: registry(seeded(ENS)) } as never)
    expect(NAME_ROUTER.pathOf('shop.eth')).toBe('integration')
    expect(servedByVerifier('https://shop.eth/')).toBe(true)
  })

  it('does nothing in a run with no registry of integrations', async () => {
    await nameRouterSubsystem.afterReady?.({} as never)
    expect(servedByVerifier('https://shop.eth/')).toBe(false)
  })
})

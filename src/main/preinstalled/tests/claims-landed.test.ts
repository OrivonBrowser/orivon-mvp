import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { moveClaim } from '../../../integrations/claim-order.js'
import { claimedSchemes } from '../../../integrations/claimed-schemes.js'
import type { EntryRef } from '../../../integrations/registry-model.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ownRowsOf } from '../../integrations/listed-origins.js'
import type { ListedNames } from '../../integrations/listed-origins.js'
import { declarationHashOf, readIntegrations } from '../../../loader/manifest/integrations.js'
import { installed, profile } from '../../integrations/tests/support.js'
import { CLAIMS_LANDED_FILE, landClaimsOnce } from '../claims-landed.js'

const PACKET = 'https://packet.orivon.eth'
const PERSON = 'https://person.example'
const quiet = (): void => {}
/** A protocol as the loader reads it out of a manifest, so the hash a file keeps for it is the one a read of the file finds. */
const protocol = (id: string, scheme: string): Integration => readIntegrations({ integrations: [{ type: 'protocol', id, name: id.toUpperCase(), schemes: [scheme], identity: 'ipfs' }] }, true).integrations?.[0] as Integration
const names: ListedNames = {
  of: (origin) => origin === PACKET ? { origin, name: 'orivon.packet', title: 'A packet' } : undefined,
  paired: (name, origin) => name === 'orivon.packet' && origin === PACKET
}

/** A profile from before the person could order the schemes: the person's claim was installed before the packet's two rows, so install order puts it first. */
function earlier (userData = profile()) {
  const service = createIntegrationsService({ userData, privateSession: false, log: quiet })
  service.seedBuiltIns([])
  for (const [origin, id, scheme] of [[PERSON, 'person', 'pnet'], [PACKET, 'packet', 'anet'], [PACKET, 'packet-too', 'bnet']] as const) {
    expect(service.install(installed(protocol(id, scheme), scheme, origin, { declarationHash: declarationHashOf(protocol(id, scheme)) })).ok).toBe(true)
  }
  const order = (): string[] => claimedSchemes(service.entries(), () => undefined).map((claim) => claim.scheme)
  return { userData, service, order }
}

describe('the start that lands the build\'s own claims', () => {
  it('puts them ahead of a claim a person added first, once', () => {
    const { userData, service, order } = earlier()
    // Added as an install adds a row without knowing the package: install order stands.
    expect(order()).toEqual(['pnet', 'anet', 'bnet'])
    expect(landClaimsOnce({ integrations: service, own: ownRowsOf(names), userData, log: quiet })).toBe('landed')
    expect(order()).toEqual(['anet', 'bnet', 'pnet'])
    expect(existsSync(join(userData, 'integrations', CLAIMS_LANDED_FILE))).toBe(true)
  })

  it('changes nothing at the next start, and leaves a move the person made since where they put it', () => {
    const { userData, service, order } = earlier()
    landClaimsOnce({ integrations: service, own: ownRowsOf(names), userData, log: quiet })
    const claims = claimedSchemes(service.entries(), () => undefined).map((claim): EntryRef => ({ id: claim.row, key: claim.scheme }))
    const person = claims.find((claim) => claim.key === 'pnet') as EntryRef
    expect(service.change((entries) => moveClaim(entries, person, claims, 0)).ok).toBe(true)
    expect(order()).toEqual(['pnet', 'anet', 'bnet'])
    // The next start reads the same files, as a restart does.
    const restarted = createIntegrationsService({ userData, privateSession: false, log: quiet })
    restarted.seedBuiltIns([])
    expect(landClaimsOnce({ integrations: restarted, own: ownRowsOf(names), userData, log: quiet })).toBe('kept')
    expect(claimedSchemes(restarted.entries(), () => undefined).map((claim) => claim.scheme)).toEqual(['pnet', 'anet', 'bnet'])
  })

  it('does nothing in a private window, which writes nothing and is not marked', () => {
    const { userData } = earlier()
    const window = createIntegrationsService({ userData, privateSession: true, log: quiet })
    window.seedBuiltIns([])
    expect(landClaimsOnce({ integrations: window, own: ownRowsOf(names), userData, log: quiet })).toBe('unchanged')
    expect(existsSync(join(userData, 'integrations', CLAIMS_LANDED_FILE))).toBe(false)
  })

  it('takes a row of an origin the build does not pair with a package for a person\'s, so nothing a site names itself is ahead', () => {
    const { userData, service, order } = earlier()
    landClaimsOnce({ integrations: service, own: ownRowsOf({ ...names, paired: () => false }), userData, log: quiet })
    expect(order()).toEqual(['pnet', 'anet', 'bnet'])
  })
})

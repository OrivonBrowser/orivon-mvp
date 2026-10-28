// A profile that already holds integrations a site added, written the way an install writes them, for a spec that needs them
// there without the install itself: its rows, its record and the code grants of each integration's own principal.
import { nodeCodeGrantStorage } from '../../src/broker/grants/node-code-grant-storage.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Integration } from '../../src/contracts/index.js'
import { keysOf } from '../../src/integrations/registry-model.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'

/** Installs each declaration under `origin` (an https origin: a loopback row is never written) with a record and one code grant. */
export function seedInstalledIntegrations (userData: string, origin: string, declarations: readonly Integration[]): void {
  const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  for (const declaration of declarations) {
    const declarationHash = declarationHashOf(declaration)
    for (const key of keysOf(declaration)) {
      const added = service.install({ builtIn: false, origin, declaration, declarationHash, key, installedAt: 2 })
      if (!added.ok) throw new Error(`the seed could not add ${declaration.id}: ${added.reason}`)
    }
    const principal = integrationPrincipal(origin, declaration.id)
    if (principal === null) throw new Error(`${origin} cannot name a publisher`)
    nodeCodeGrantStorage(userData).write(principal, [{ code: 'ETH_NET_0_1_READONLY', group: 'read', grantedAt: 5, askedAtInstall: true }])
    service.grants.put({
      principal, origin, declarationId: declaration.id, type: declaration.type, scope: 'browser',
      grants: [{ id: declaration.type, risk: 8, optional: false, on: true }],
      uses: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }], providerOverrides: {}, declarationHash, grantedAt: 3
    })
  }
}

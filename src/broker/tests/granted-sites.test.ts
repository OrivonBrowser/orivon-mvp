import { describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import { integrationPrincipal } from '../policy/principal.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../grants/code-grant-storage.js'
import { APP, baseDeps, manifestWith, memoryLedgerStorage } from './index.test-helpers.js'

// The one list of the sites the browser's grants name, for what must reach every site that may own something: a site is named by an app grant kept on disk, by a registration of this run, or by a code
// grant alone (a site that only publishes through an integration holds no other).

const PERSISTED = 'https://persisted.example'
const PUBLISHER = 'https://publisher.example'
const NOBODY = 'https://nobody.example'
const INTEGRATION = integrationPrincipal('https://integration.example', 'node') ?? ''
const ROW: PersistedCodeGrant = { code: 'SWARM_0_4', group: 'publish', grantedAt: 1, askedAtInstall: false }

function memoryCodeGrants (): CodeGrantStorage {
  const files = new Map<string, readonly PersistedCodeGrant[]>()
  return {
    read: (principal) => files.get(principal),
    write: (principal, grants) => { files.set(principal, grants) },
    delete: (principal) => { files.delete(principal) },
    listPrincipals: () => [...files.keys()]
  }
}

describe('Broker.app.grantedSitesSync', () => {
  it('names a site that holds only a code grant, beside a persisted app and a registered origin, each once', async () => {
    const ledgerStorage = memoryLedgerStorage()
    ledgerStorage.grants.set(PERSISTED, { 'net.tcp.connect': { patterns: ['a.example:443'], grantedAt: 1 } })
    const codeGrantStorage = memoryCodeGrants()
    codeGrantStorage.write(PUBLISHER, [ROW])
    codeGrantStorage.write(APP, [ROW])
    const broker = createBroker(baseDeps({ ledgerStorage, codeGrantStorage }))
    await broker.registerApp(APP, manifestWith({}))
    expect([...broker.app.grantedSitesSync()].sort()).toEqual([APP, PERSISTED, PUBLISHER].sort())
  })

  it('names no site nothing names, and no integration, whatever grant it holds', () => {
    const codeGrantStorage = memoryCodeGrants()
    codeGrantStorage.write(INTEGRATION, [ROW])
    const broker = createBroker(baseDeps({ ledgerStorage: memoryLedgerStorage(), codeGrantStorage }))
    expect(broker.app.grantedSitesSync()).toEqual([])
    expect(broker.app.grantedSitesSync()).not.toContain(NOBODY)
  })

  it('stops naming a site once its code grants are forgotten', async () => {
    const codeGrantStorage = memoryCodeGrants()
    codeGrantStorage.write(PUBLISHER, [ROW])
    const broker = createBroker(baseDeps({ ledgerStorage: memoryLedgerStorage(), codeGrantStorage }))
    expect(broker.app.grantedSitesSync()).toEqual([PUBLISHER])
    await broker.forgetCodeGrants(PUBLISHER)
    expect(broker.app.grantedSitesSync()).toEqual([])
  })
})

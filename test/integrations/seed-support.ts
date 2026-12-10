// A profile that already holds integrations a site added, written the way an install writes them, for a spec that needs them
// there without the install itself: its rows, its record and the code grants of each integration's own principal.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nodeCodeGrantStorage } from '../../src/broker/grants/node-code-grant-storage.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Integration } from '../../src/contracts/index.js'
import { parseCatalogueFeedText, serializeCatalogueFeed } from '../../src/integrations/catalogue-feed.js'
import { keysOf } from '../../src/integrations/registry-model.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { FEEDS_DIR } from '../../src/main/integrations/catalogue-feeds.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { INTEGRATIONS_DIR } from '../../src/main/integrations/stored-file.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { feedCid } from './catalogue-support.js'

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

/** The site the seeded fixture protocol is said to come from. Nothing serves it: the protocol's page is never started. */
const SEEDED_PROTOCOL_SITE = 'https://fixture-protocol.orivon.test'

/**
 * A profile that already serves `fixproto://`: the declaration of test/apps/integrations/fixture-protocol/ installed as a row, so the browser reads `<name>.fixproto.orivon` as a site its protocol
 * serves (it shows the address as `fixproto://<name>/`, and an app kept there runs where websites run). The protocol answers no read, since its page never starts.
 */
export function seedFixtureProtocol (userData: string): void {
  const manifest = JSON.parse(fixtureProtocolSiteFiles()['.well-known/orivon.json'] as string) as { integrations: Integration[] }
  seedInstalledIntegrations(userData, SEEDED_PROTOCOL_SITE, manifest.integrations)
}

/**
 * Keeps a catalogue feed in the profile as a fetch of it would have (the parsed feed, marked with the reader that kept it, which is what the browser writes), and returns the `ipfs://` address a
 * catalogue declaration names it by. A profile that holds the file has nothing for the browser to fetch, so a seeded catalogue row never reaches for the network.
 */
export async function keepCatalogueFeed (userData: string, text: string): Promise<string> {
  const cid = await feedCid(text)
  const folder = join(userData, INTEGRATIONS_DIR, FEEDS_DIR)
  await mkdir(folder, { recursive: true })
  const parsed = parseCatalogueFeedText(text)
  await writeFile(join(folder, `${cid}.json`), parsed.ok ? serializeCatalogueFeed(parsed.feed) : text)
  return `ipfs://${cid}`
}

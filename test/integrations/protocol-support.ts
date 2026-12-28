// What the specs of a protocol integration share: the sites that offer one for `fixproto://`, how they are served, and the rows the
// registry holds of the type.
import type { ElectronApplication, Page } from 'playwright'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { PACKET_ORIGINS } from '../support/preinstalled-packets.js'
import { waitFor } from '../support/smoke-helpers.mjs'

export const SITE_A = 'fixa.eth'
export const SITE_B = 'fixb.eth'
export const SITE_RESERVED = 'fixreserved.eth'
export const SITE_LAX = 'fixlax.eth'
export const SITE_OTF = 'fixotf.eth'
export const ORIGIN_A = `https://${SITE_A}`
export const ORIGIN_B = `https://${SITE_B}`
export const ORIGIN_RESERVED = `https://${SITE_RESERVED}`
export const ORIGIN_LAX = `https://${SITE_LAX}`
export const ORIGIN_OTF = `https://${SITE_OTF}`
export const NAME_A = 'Fixture protocol'
export const NAME_B = 'Second protocol'
export const NAME_LAX = 'Lax protocol'
/** The names the rig's sites are published under, for `launchPhase`. */
export const PROTOCOL_NAMES = { [SITE_A]: 'a', [SITE_B]: 'b', [SITE_RESERVED]: 'reserved', [SITE_LAX]: 'lax' }

/** Serves the four sites: two that offer a working protocol for `fixproto`, one that also declares a scheme nobody may serve, and one whose page fails a test. */
export async function startProtocolSites (): Promise<Rig> {
  return await startRig({
    a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A })),
    b: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.b.example', protocolId: 'second', protocolName: NAME_B })),
    reserved: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.reserved.example', reserved: true })),
    lax: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.lax.example', protocolId: 'lax', protocolName: NAME_LAX, lax: true }))
  }, {})
}

/** What the registry holds of the protocols a person added, as `[name, scheme, state]`, in the order of their rows: the rows of the packets that offer a protocol (web3://, eth://), which every profile holds from its first start, are left out. */
export const protocolRows = (userData: string): Array<[string, string, string]> =>
  readInstalledEntries(userData).filter((entry) => entry.type === 'protocol' && (entry.origin === undefined || !PACKET_ORIGINS.includes(entry.origin))).sort((a, b) => a.order - b.order).map((entry) => [entry.name, entry.key, entry.state])

/** The grant records of what a person added: each packet that offers a protocol holds a record from the first start, and an install never makes or changes it. */
export const addedGrants = (userData: string): ReturnType<typeof readStoredGrants> => readStoredGrants(userData).filter((record) => !PACKET_ORIGINS.includes(record.origin))

interface InstallHook { readonly outcomes: Array<{ outcome: string, ids?: readonly string[], refusals?: ReadonlyArray<{ code: string, words: string }> }> }

/** How each install the test hook started has ended, in order. */
export async function installedOutcomes (app: ElectronApplication): Promise<InstallHook['outcomes']> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: InstallHook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes]
  })
}

/**
 * How the address bar writes the site of the tab in front, up to and including `host` (`https://name`, `scheme://name` or the bare name): the words a sheet or a page
 * must use for that site too. Empty when the bar never shows `host`.
 */
export async function siteWordsInBar (chrome: Page, host: string): Promise<string> {
  const read = async (): Promise<string> => await chrome.evaluate(() => (document.querySelector('#address') as HTMLInputElement | null)?.value ?? '')
  if (!(await waitFor(async () => (await read()).includes(host), 15_000))) return ''
  const shown = await read()
  return shown.slice(0, shown.indexOf(host) + host.length)
}

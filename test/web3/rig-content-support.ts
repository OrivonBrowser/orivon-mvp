// What the specs that serve their pages from the web3 update rig (app-update-support.ts) share when they need more than the rig gives:
// the address the rig's content store gives a site as its own, the launch environment and the fixture names for content that sits in
// several rigs, the profile a spec seeds to choose its own Web3 Score provider, and what a tunnel fixture saw of the rig's content.
// The rig's content store is still an IPFS gateway, so this file is the one place those specs name its address and its wire format;
// a spec that uses it names no package.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ipfsGatewayEnv } from '../support/ipfs-gateway-names.js'
import { shownOnIpfs } from '../support/e2e-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { tunnelNamesOf } from './app-update-support.js'
import type { Rig } from './app-update-support.js'

/** The address the content of `site` has of its own, which no name stands for: where the rig's content store holds it. */
export const ownAddressOf = (rig: Rig, site: string): string => `ipfs://${rig.gateway.roots[site]!}`

/** The address the bar shows for `url` once a page the rig serves has loaded: the name, under the scheme the rig's content is read by. */
export const shownOnRig = (url: string): string => shownOnIpfs(url)

/** The launch environment under which the content stores of `rigs` are read in the order given: the first is asked first. */
export const rigsEnv = (...rigs: readonly Rig[]): Record<string, string> => ipfsGatewayEnv(...rigs.map((rig) => rig.gateway))

/** The fixture names (`ORIVON_TEST_ETH_FIXTURES`) of a launch whose names lead to sites of different rigs: name -> the rig and the site in it. */
export const rigNames = (table: Record<string, readonly [Rig, string]>): string => JSON.stringify(Object.fromEntries(Object.entries(table).map(([name, [rig, site]]) => [name, ownAddressOf(rig, site)])))

/** What a spec seeds into a new profile to choose its own Web3 Score provider (none when `address` is undefined), with `more` settings beside it. */
export function providerSeed (address: string | undefined, more: Record<string, unknown> = {}): (dir: string) => Promise<void> {
  return async (dir) => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { ...(address === undefined ? {} : { 'web3.scoreProvider': address }), ...more } }))
  }
}

/** Whether a tunnel fixture, started with `names: tunnelNamesOf(rig)`, was asked to connect to the server a read of the rig's content goes to. */
export const askedForContent = (tunnel: Pick<Socks5Fixture, 'requests'>, rig: Rig): boolean =>
  tunnel.requests.some((request) => Object.keys(tunnelNamesOf(rig)).includes(`${request.destination}:${String(request.port)}`))

/** How many block reads the rig's content store has answered, whoever made them. */
export const blockReadsOf = (rig: Rig): number => rig.gateway.requests.filter((request) => request.endsWith('?format=raw')).length

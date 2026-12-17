import { describe, expect, it } from 'vitest'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { listSites, pairedNamesOf } from '../../preinstalled/listed.js'
import type { SubsystemContext } from '../../registry.js'
import { packageFacts } from '../detail-deps.js'
import { createIntegrationsService } from '../integrations-service.js'
import { createPackageNames } from '../package-names.js'
import { packagesOf } from '../packages.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { IPFS_MANIFEST, IPFS_PACKET_ORIGIN, installIpfsPacket } from './ipfs-packet.test-helpers.js'
import { SWARM_MANIFEST, SWARM_PACKET_ORIGIN } from './swarm-packet.test-helpers.js'
import { installed, nodeDeclaration, profile } from './support.js'

const PACKET = 'https://swarm.orivon.eth'
const SITE = 'https://swarm.example'

/** A context whose install holds only the names this test keeps, as far as the package facts read it. */
const contextOf = (names: ReturnType<typeof createPackageNames> | undefined): SubsystemContext =>
  ({ integrationInstall: names === undefined ? undefined : { packageNames: names } }) as unknown as SubsystemContext

describe('which packages the package facts say the build carries', () => {
  const names = createPackageNames({ userData: undefined, paired: (name, origin) => name === 'orivon.swarm' && origin === PACKET })
  names.keep({ origin: PACKET, name: 'orivon.swarm', title: 'Swarm' }, () => true)
  names.keep({ origin: SITE, name: 'orivon.swarm', title: 'Swarm' }, () => true)

  it('says so for the origin the build\'s list pairs with its name, and for no other origin', () => {
    const { carried } = packageFacts(contextOf(names))
    expect(carried?.(PACKET)).toBe(true)
    expect(carried?.(SITE)).toBe(false)
    expect(carried?.('https://nobody.example')).toBe(false)
  })

  it('says no while the install is not published, and a later ask sees it once it is', () => {
    const context = contextOf(undefined)
    const { carried } = packageFacts(context)
    expect(carried?.(PACKET)).toBe(false)
    ;(context as { integrationInstall?: unknown }).integrationInstall = { packageNames: names }
    expect(carried?.(PACKET)).toBe(true)
  })
})

describe('which packages the package facts say the build\'s list pairs with an origin', () => {
  const listed = [{ name: 'orivon.swarm', origin: PACKET, title: 'Swarm' }]

  it('are the list\'s, read at each ask, whether or not their origin holds anything', () => {
    const names = createPackageNames({ userData: undefined, listed: () => listed })
    expect(packageFacts(contextOf(names)).listed?.()).toEqual(listed)
    expect(names.list()).toEqual([])
  })

  it('are none while the install is not published, and a later ask sees them once it is', () => {
    const context = contextOf(undefined)
    const facts = packageFacts(context)
    expect(facts.listed?.()).toEqual([])
    ;(context as { integrationInstall?: unknown }).integrationInstall = { packageNames: createPackageNames({ userData: undefined, listed: () => listed }) }
    expect(facts.listed?.()).toEqual(listed)
  })
})

describe('whether the package facts let a package of the build read as verified', () => {
  // The pairing the running browser builds from the build's own list, and the records the first start keeps for the IPFS and Swarm packages.
  const paired = pairedNamesOf(listSites(PREINSTALLED_PACKETS, [], [], '/nowhere').packets)
  const names = createPackageNames({ userData: undefined, paired })
  names.keep({ origin: IPFS_PACKET_ORIGIN, name: 'orivon.ipfs', title: IPFS_MANIFEST.name, info: IPFS_MANIFEST.package }, () => true)
  names.keep({ origin: SWARM_PACKET_ORIGIN, name: 'orivon.swarm', title: SWARM_MANIFEST.name, info: SWARM_MANIFEST.package }, () => true)

  const cards = (context: SubsystemContext) => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    seedBuiltins(service, builtinEnv(service))
    installIpfsPacket(service)
    expect(service.install(installed(nodeDeclaration('node', ['SWARM_0_1']), 'SWARM_0_1', SWARM_PACKET_ORIGIN)).ok).toBe(true)
    return packagesOf({ entries: service.entries(), names: packageFacts(context).names })
  }

  it('shows the IPFS and Swarm packages as verified: the build\'s list pairs each name with the origin its packet is added from', () => {
    const list = cards(contextOf(names))
    expect(list.find((each) => each.name === 'orivon.ipfs')).toMatchObject({ origin: IPFS_PACKET_ORIGIN, verified: true, builtIn: false })
    expect(list.find((each) => each.name === 'orivon.swarm')).toMatchObject({ origin: SWARM_PACKET_ORIGIN, verified: true, builtIn: false })
  })

  it('pairs a name with its own origin only, and with none while the install is not published', () => {
    const { paired: asked } = packageFacts(contextOf(names)).names
    expect(asked?.('orivon.ipfs', IPFS_PACKET_ORIGIN)).toBe(true)
    expect(asked?.('orivon.ipfs', SWARM_PACKET_ORIGIN)).toBe(false)
    expect(asked?.('orivon.ipfs', 'https://ipfs.example')).toBe(false)
    expect(packageFacts(contextOf(undefined)).names.paired?.('orivon.ipfs', IPFS_PACKET_ORIGIN)).toBe(false)
  })
})

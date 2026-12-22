// What a first start proves of the packages the build carries, and what proves the rest. A first start adds each package through the install a person's Add takes, minus the test hosts: the files are
// still held to the hash the build embedded, and every check that reads only the declaration, the files or the profile still runs. The vectors those hosts would run are a fact about the build's own
// bytes, so this spec is where the build proves them:
//   - a first start starts no test host for a package the build carries: the pass's line says each packet was checked by the build, no record of theirs holds a test count, and every Address list a listing
//     declares a description for is pinned under it;
//   - with `ORIVON_TEST_PACKET_CHECKS=full` the pre-install makes every check a person's install makes, test hosts included: every packet the build carries is added, each record holds the count of the tests
//     that ran, and the description each Address list's page answered is the one its listing declares, so a listing can never drift from the page it describes;
//   - the build's own files handed in by folder (`swap` of `ORIVON_TEST_PREINSTALLED_SITES`) are not the build's: they run every check, test hosts included.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-packet-checks.test.ts
import { resolve } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { bundleTree } from '../../src/broker/policy/bundle-hash.js'
import type { IntegrationGrant } from '../../src/integrations/grant-record.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { checkSnapshot } from '../../src/main/preinstalled/snapshot.js'
import { PACKETS_DIR, readPacketFolder } from '../../src/main/preinstalled/store.js'
import type { PreinstalledSite } from '../../src/main/preinstalled/sites.js'
import type { PacketListing } from '../../src/main/shipped-bundle/packet.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { pinOfList } from '../../src/wallet/address-list.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { packetDeclarations, recordedOutcome, writeListing } from './preinstalled-support.js'
import type { PacketDeclaration } from './preinstalled-support.js'

const TEST_TIMEOUT_MS = 240_000
/** The longest the first pass of a profile may take on a loaded machine, a pass with every host check included. */
const PASS_WAIT_MS = 180_000
const DDOC = '/.well-known/orivon-ddoc.json'
/** The types an install holds to the vectors of a code through a host of its own. */
const HOSTED_TYPES: readonly string[] = ['crypto', 'address-list']

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The packets that list only extensions: the default profile's switch is off in every launch of the suite, so such a packet is skipped at the first start. */
const listsOnlyExtensions = (declared: readonly PacketDeclaration[]): boolean => declared.length > 0 && declared.every((declaration) => declaration.type === 'extension')

interface Try {
  readonly outcome: string
  readonly checkedByBuild: boolean
}

interface Start {
  readonly tries: ReadonlyMap<string, Try>
  readonly grants: readonly IntegrationGrant[]
  readonly output: string
  /** What each packet that is tried at the first start recorded as how it ended. */
  readonly recorded: ReadonlyMap<string, string | undefined>
}

/** The tries the first pass's line names, by host: `a.example 12 ms (installed; checked by the build), b.example 8 ms (installed)`. */
function triesOf (output: string): ReadonlyMap<string, Try> {
  const line = /\[preinstalled\] the pass took \d+ ms: ([^\n]*)/.exec(output)?.[1] ?? ''
  const tries = new Map<string, Try>()
  for (const each of line.split(', ')) {
    const match = /^(\S+) \d+ ms \(([^;)]+)(; checked by the build)?\)$/.exec(each)
    if (match !== null) tries.set(match[1] ?? '', { outcome: match[2] ?? '', checkedByBuild: match[3] !== undefined })
  }
  return tries
}

/** A first start of a fresh profile: waits for the pass that adds the packets to end, and reads what it left. */
async function firstStart (env: Record<string, string>): Promise<Start> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env })
  try {
    expect(await waitFor(() => /\[preinstalled\] the pass took/.test(mainOutput(app)), PASS_WAIT_MS), 'the first pass ended and said how long each try took').toBe(true)
    const userData = profileOf(app)
    const output = mainOutput(app)
    const recorded = new Map(PREINSTALLED_PACKETS.map((packet) => [packet.name, recordedOutcome(userData, originOf(packet))] as const))
    return { tries: triesOf(output), grants: readStoredGrants(userData), output, recorded }
  } finally {
    await closeElectron(app)
  }
}

/** The packets of the build that are tried at a first start, each with the host its try is named by in the pass's line. */
async function triedPackets (): Promise<ReadonlyArray<{ readonly packet: PacketListing, readonly host: string, readonly origin: string }>> {
  const tried: Array<{ packet: PacketListing, host: string, origin: string }> = []
  for (const packet of PREINSTALLED_PACKETS) {
    if (listsOnlyExtensions(await packetDeclarations(packet))) continue
    const origin = originOf(packet)
    tried.push({ packet, host: new URL(origin).host, origin })
  }
  return tried
}

/** Each Address list pin a record holds for a packet, compared with the path the packet's manifest declares for that coin: how many were compared, and the ones that differ. */
async function pinsAgainstDeclarations (grants: readonly IntegrationGrant[]): Promise<{ readonly compared: number, readonly differing: string[] }> {
  let compared = 0
  const differing: string[] = []
  for (const packet of PREINSTALLED_PACKETS) {
    const origin = originOf(packet)
    const declarations = await packetDeclarations(packet)
    for (const grant of grants.filter((each) => each.origin === origin)) {
      const declaration = declarations.find((each) => each.id === grant.declarationId)
      for (const [code, pin] of Object.entries(grant.listPins ?? {})) {
        const path = declaration?.type === 'address-list' ? declaration.paths?.find((each) => each.code === code) : undefined
        const declared = path === undefined ? undefined : pinOfList({ id: grant.declarationId, code: code as never, label: grant.declarationId, kind: 'derivation', pathTemplate: path.pathTemplate, ...(path.format === undefined ? {} : { format: path.format }) })
        compared += 1
        if (declared !== pin) differing.push(`${grant.declarationId} ${code}: recorded ${pin}, manifest says ${String(declared)}`)
      }
    }
  }
  return { compared, differing }
}

/** How many Address lists the packets the build carries list, by what their manifests declare: each is pinned under a description once, so a list a listing leaves undeclared shows as one not compared. */
async function listedAddressLists (): Promise<number> {
  let count = 0
  for (const packet of PREINSTALLED_PACKETS) {
    for (const declaration of await packetDeclarations(packet)) count += declaration.type === 'address-list' ? (declaration.codes ?? []).length : 0
  }
  return count
}

it('adds each package the build carries with no test host at a first start, recording no test count for it and pinning each Address list under the path its manifest declares', async () => {
  const tried = await triedPackets()
  expect(tried, 'the build carries packets a first start tries').not.toEqual([])
  const start = await firstStart({})
  for (const { packet, host, origin } of tried) {
    expect(start.recorded.get(packet.name), `${packet.name} is added by the first pass`).toBe('installed')
    expect(start.tries.get(host), `the pass's line says the try of ${packet.name} started no test host: ${start.output.slice(start.output.indexOf('[preinstalled] the pass took'), start.output.indexOf('[preinstalled] the pass took') + 600)}`).toEqual({ outcome: 'installed', checkedByBuild: true })
    const own = start.grants.filter((grant) => grant.origin === origin)
    expect(own.length, `${packet.name} has a record for what it added`).toBeGreaterThan(0)
    expect(own.filter((grant) => grant.conformance !== undefined).map((grant) => grant.declarationId), `no record of ${packet.name} holds the count of tests a host ran`).toEqual([])
  }
  expect(start.output, 'no host of an install check failed or was refused in the first pass').not.toMatch(/\(install check\)/)
  const pins = await pinsAgainstDeclarations(start.grants)
  const lists = await listedAddressLists()
  expect(lists, 'the build carries Address lists').toBeGreaterThan(0)
  expect(pins.compared, 'every Address list a package of the build lists is pinned under the path its manifest declares').toBe(lists)
  expect(pins.differing).toEqual([])
}, TEST_TIMEOUT_MS)

it('makes every check a person\'s install makes when a test build asks for them, so the build\'s packets are proven by this run and the listing of each Address list is what its page answers', async () => {
  const tried = await triedPackets()
  const start = await firstStart({ ORIVON_TEST_PACKET_CHECKS: 'full' })
  for (const { packet, host, origin } of tried) {
    expect(start.recorded.get(packet.name), `${packet.name} passed every check and is added: ${start.output.slice(start.output.indexOf('[preinstalled]'), start.output.indexOf('[preinstalled]') + 600)}`).toBe('installed')
    expect(start.tries.get(host), `the pass's line names the try of ${packet.name}, with no words of the build's checks`).toEqual({ outcome: 'installed', checkedByBuild: false })
    expect(start.grants.some((grant) => grant.origin === origin), `${packet.name} has a record for what it added`).toBe(true)
  }
  const counted = start.grants.filter((grant) => tried.some(({ origin }) => origin === grant.origin) && grant.conformance !== undefined)
  expect(counted.length, 'the tests of the hosts were counted for what the build carries').toBeGreaterThan(0)
  const pins = await pinsAgainstDeclarations(start.grants)
  expect(pins.compared, 'every Address list of the build answered its description through its host, and its listing declares one').toBe(await listedAddressLists())
  expect(pins.differing, 'the description each list\'s page answered is the one its listing declares').toEqual([])
}, TEST_TIMEOUT_MS)

/** `packet`'s own files as the build embedded them, handed in as a folder: the listing a spec gives the first start in the place of the build's packet. */
async function handedInByFolder (packet: PacketListing): Promise<{ readonly site: PreinstalledSite, readonly files: ReadonlyMap<string, Uint8Array> }> {
  const bytes = await readPacketFolder(resolve('out/main', PACKETS_DIR, packet.name))
  const tree = await bundleTree([...bytes].filter(([path]) => path !== DDOC).map(([path, content]) => ({ path, content })))
  const site: PreinstalledSite = { address: packet.address, folder: packet.name, ids: packet.ids, ...(packet.optional === undefined ? {} : { optional: packet.optional }), ...(packet.starts === undefined ? {} : { starts: packet.starts }), bundleHash: tree.root, publisher: packet.publisher }
  return { site, files: await checkSnapshot(site, bytes) }
}

it('runs every check, test hosts included, for the build\'s own files when a test hands them in by folder, and only for those', async () => {
  const tried = await triedPackets()
  let swapped: (typeof tried)[number] | undefined
  for (const each of tried) {
    if ((await packetDeclarations(each.packet)).some((declaration) => HOSTED_TYPES.includes(declaration.type))) { swapped = each; break }
  }
  if (swapped === undefined) throw new Error('the build carries no packet with a Crypto or an Address list, which an install tests through a host')
  const listing = writeListing([], undefined, [await handedInByFolder(swapped.packet)])
  try {
    const start = await firstStart({ ...listing.env })
    expect(start.recorded.get(swapped.packet.name), `${swapped.packet.name} handed in by folder is added: ${start.output.slice(start.output.indexOf('[preinstalled]'), start.output.indexOf('[preinstalled]') + 600)}`).toBe('installed')
    expect(start.tries.get(swapped.host), 'the folder\'s try ran every check').toEqual({ outcome: 'installed', checkedByBuild: false })
    expect(start.grants.filter((grant) => grant.origin === swapped?.origin && grant.conformance !== undefined).length, 'a host tested what the folder holds').toBeGreaterThan(0)
    for (const { packet, host } of tried) {
      if (packet.name === swapped.packet.name) continue
      expect(start.tries.get(host), `${packet.name} is still the build's own and starts no test host`).toEqual({ outcome: 'installed', checkedByBuild: true })
    }
  } finally {
    listing.dispose()
  }
}, TEST_TIMEOUT_MS)

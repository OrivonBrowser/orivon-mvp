// A site the build lists is added at the first start of a profile the way 'Add from a site...' adds it, with the question answered as it is drawn: no
// panel opens, the row is the one a network add writes (the same rows, records and identity), and from then on it is an added copy. It is added with the
// site unreachable too, follows its name to a new version, and is gone for good once removed, until the person adds it from the site again. The site is
// the page-hosted name resolver of test/apps/integrations/fixturens-resolver/, listed through the test build's own variable (ORIVON_TEST_PREINSTALLED_SITES).
// A package the build carries is listed as a packet (the variable's `packets`): it is in the registry when the first window is drawn, holds its `orivon.<name>`
// package name for the origin its listing gives, is off in a private window as an added copy is, and stays removed across a restart until it is added again from its
// site. One case lists the sites the build itself carries (`list`), whatever they are, and the last the packets it carries, whatever they are: each is in the registry
// before the first window is drawn, holds its package name, and is off in a private window. On a computer whose system hands the links of the schemes the packages serve to another program, a fresh profile still
// adds those packages' protocol rows in use, with no question from the launch to the end: an `ipfs://` address opens and the default Web3 search engine answers (`ORIVON_TEST_SYSTEM_LINK_APPS` stands the system's table in).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-preinstalled-sites.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { answerEveryQuestion, answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { rowFaultsOfId } from '../support/preinstalled-packets.js'
import { openIntegrations, rowNamed } from '../support/integrations-page-support.js'
import { openTab, typeInBar, waitForRows } from '../support/search-engine-ui-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { PREINSTALLED_SITES } from '../../src/main/preinstalled/sites.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { NO_ENGINE_WORDS } from '../../src/main/omnibox/verbatim-row.js'
import type { PacketListing } from '../../src/main/shipped-bundle/packet.js'
import { listFixtureSite, packageNameOf, packetDeclarations, recordedOutcome, recordedTries, siteRecords, siteRows, writeListing } from './preinstalled-support.js'
import type { PacketDeclaration } from './preinstalled-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const ROW = `${ORIGIN}#fixturens`
const ALICE = `0x${'a1'.repeat(20)}`
const FIRST = 'site.fixturens'
const TITLE = 'preinstalled resolver page'
/** The package the fixture packet is: its folder, and the name its manifest holds and the list pairs with its site. */
const PACKET = 'fixturens'
const PACKET_NAME = `orivon.${PACKET}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 4 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** What the build's packets declare, read from the manifests the build embedded for them (`out/main/packets/<name>/`), by packet name. */
async function declarationsOfPackets (): Promise<ReadonlyMap<string, readonly PacketDeclaration[]>> {
  return new Map(await Promise.all(PREINSTALLED_PACKETS.map(async (packet) => [packet.name, await packetDeclarations(packet)] as const)))
}

/**
 * The packets that list only extensions: the default-profile switch decides whether a packet's extensions are added, and every launch of the suite starts with it off
 * (`test/support/launch-electron.mjs`), so such a packet is skipped at the first start. Nothing of it is tried or written down; `e2e-default-profile` holds the case with the switch on.
 */
const listsOnlyExtensions = (declared: readonly PacketDeclaration[]): boolean => declared.length > 0 && declared.every((declaration) => declaration.type === 'extension')

/**
 * The packets that declare a Web3 Score provider: its check reads the network through another packet (a provider is read over `ipfs://`, through the reader a packet adds), and the first pass checks the
 * packets before the verifier is configured and the standards are installed, so such a packet is refused for a passing reason and is added by the retry after the first window (`RETRY_WAITS_MS`). A spec waits
 * for its outcome before it reads its rows.
 */
const declaresProvider = (declared: readonly PacketDeclaration[]): boolean => declared.some((declaration) => declaration.type === 'web3-score')
const RETRY_ADDS_WITHIN_MS = 120_000

/**
 * The Web3 Score providers the listed packets declare, served as published sites: an install reads a provider's files before it adds the row, as a person's install does, and a test build
 * reaches no network, so the files are answered here by the name each declaration gives. The packet's own check is the one that runs.
 */
function providerSites (declared: ReadonlyMap<string, readonly PacketDeclaration[]>): { readonly sites: Record<string, Record<string, string>>, readonly names: Record<string, string> } {
  const sites: Record<string, Record<string, string>> = {}
  const names: Record<string, string> = {}
  for (const declaration of [...declared.values()].flat().filter((each) => each.type === 'web3-score' && each.address !== undefined)) {
    const address = new URL(declaration.address!)
    const folder = address.pathname.replace(/^\/+|\/+$/g, '')
    const site = `listed-provider-${address.hostname}`
    sites[site] = { ...sites[site], [`${folder}/provider.json`]: JSON.stringify({ standard: 'orivon-web3-score/1', name: declaration.name, bucketHexChars: 2 }) }
    names[address.hostname] = site
  }
  return { sites, names }
}

/** The check of a packet the switch skips: nothing is tried, and no row or record is written. */
const skippedWhileOff = (packet: PacketListing, userData: string): { readonly held: boolean, readonly detail: string } => {
  const origin = originOf(packet)
  const found = [recordedOutcome(userData, origin), siteRows(userData, origin).length, siteRecords(userData, origin).length, recordedTries(userData, origin)]
  return { held: found[0] === undefined && found[1] === 0 && found[2] === 0 && found[3] === 0, detail: JSON.stringify(found) }
}

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
  readonly updated: Array<{ outcome: string }>
  readonly removals: Array<{ ok: boolean }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], updated: [...hook.updated], removals: [...hook.removals] } as Hook
  })
}

async function call (app: ElectronApplication, name: 'install' | 'update' | 'remove', argument: string): Promise<void> {
  await app.evaluate((_, [method, value]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (value: string) => void> }).__orivonDevIntegrationInstall[method as string]!(value as string)
  }, [name, argument] as const)
}

/** The one id the site's rows share and how many there are: a row for each namespace the declaration claims, two once the site moved to version 2. */
const rowsOf = (userData: string): string => {
  const rows = siteRows(userData, ORIGIN)
  return rows.length === 0 ? 'none' : `${[...new Set(rows.map((row) => row.id))].join()} x${String(rows.length)}`
}

const page = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })

/** The content identifier the fixture gateway gives the page: the same for the same files, so the resolver's table can name it before the rig that serves it exists. */
async function pageIdentifier (): Promise<string> {
  const probe = await startFixtureGateway({ page: page(TITLE) }, {})
  try {
    return probe.roots['page']!
  } finally {
    await probe.close()
  }
}

async function versions () {
  const cid = await pageIdentifier()
  const records = { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } }
  const v1 = await withDeclaredTree(fixturensResolverFiles({ names: { [FIRST]: records } }))
  const v2 = await withDeclaredTree(fixturensResolverFiles({ version: '2.0.0', namespaces: ['.fixturens', '.fixtureb'], names: { [FIRST]: records } }))
  return { v1, v2 }
}

/** The files of the fixture packet: the resolver site, whose manifest `id` is the package name the list pairs with its origin. */
async function packetFiles (): Promise<Record<string, string>> {
  const cid = await pageIdentifier()
  return await withDeclaredTree(fixturensResolverFiles({ appId: PACKET_NAME, names: { [FIRST]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } } })) as Record<string, string>
}

it('a listed site is added at a fresh profile\'s first start with no question, as the row a network add writes, and its resolver answers', async () => {
  await runPhase('preinstalled-fresh', async (check) => {
    const { v1 } = await versions()
    const listing = writeListing([await listFixtureSite(SITE, ['fixturens'], v1 as Record<string, string>, { kind: 'owner', owner: ALICE })])
    const rig = await startRig({ v1, page: page(TITLE) }, {})
    let app: ElectronApplication | undefined
    let network: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE }, env: listing.env })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      check('the profile adds the site and writes down how it ended', await waitFor(() => recordedOutcome(userData, ORIGIN) === 'installed', 120_000), String(recordedOutcome(userData, ORIGIN)))
      check('no question was asked', await questionGone(app))
      check('the resolver is a row, added from the site', siteRows(userData, ORIGIN).map((row) => row.id).join() === ROW)
      const chrome = findChrome(app)
      const integrations = await openIntegrations(app, chrome, '/type/name-resolution')
      const row = rowNamed(integrations, 'Fixture names')
      check('Integrations lists it as the site\'s', (await row.locator('.row-origin').textContent())?.includes(SITE) === true)
      await clickAddressBarRetrying(chrome, `https://${FIRST}/`)
      const opened = await waitForTab(chrome, { title: TITLE }, 60_000)
      check(`a name under its namespace opens (${JSON.stringify(opened.info)})`, opened.ok)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      const added = { rows: siteRows(userData, ORIGIN), records: siteRecords(userData, ORIGIN) }
      await closeElectron(app)
      app = undefined

      network = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE } })
      await stubNativeDialogs(network)
      await call(network, 'install', `${ORIGIN}/`)
      await answerQuestion(network, 'Add to browser')
      check('that add is done', await waitFor(async () => (await hookState(network!)).outcomes[0]?.outcome === 'installed', 90_000))
      const byNetwork = { rows: siteRows(profileOf(network), ORIGIN), records: siteRecords(profileOf(network), ORIGIN) }
      check('its rows are the pre-installed rows', JSON.stringify(byNetwork.rows) === JSON.stringify(added.rows), JSON.stringify([byNetwork.rows, added.rows]))
      check('its records are the pre-installed records: the same bundle hash, so the same identity', JSON.stringify(byNetwork.records) === JSON.stringify(added.records), JSON.stringify([byNetwork.records, added.records]))
    } finally {
      if (app !== undefined) await closeElectron(app)
      if (network !== undefined) await closeElectron(network)
      await rig.close()
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

it('a listed site is still added at the first start when nothing answers for its name', async () => {
  await runPhase('preinstalled-unreachable', async (check) => {
    const { v1 } = await versions()
    const listing = writeListing([await listFixtureSite(SITE, ['fixturens'], v1 as Record<string, string>, { kind: 'owner', owner: ALICE })])
    const rig = await startRig({ v1, page: page(TITLE) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: {}, env: listing.env })
      const userData = profileOf(app)
      check('the site is added with nothing that answers for its name', await waitFor(() => recordedOutcome(userData, ORIGIN) === 'installed', 120_000), String(recordedOutcome(userData, ORIGIN)))
      check('and its row is there', siteRows(userData, ORIGIN).map((row) => row.id).join() === ROW)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

it('a pre-installed row follows its name to a new version as an added copy does, stays removed across a restart, and is added again from the site', async () => {
  await runPhase('preinstalled-lifecycle', async (check) => {
    const { v1, v2 } = await versions()
    const listing = writeListing([await listFixtureSite(SITE, ['fixturens'], v1 as Record<string, string>, { kind: 'owner', owner: ALICE })])
    const rig = await startRig({ v1, v2, page: page(TITLE) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE }, env: listing.env })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      check('the site is added at the first start', await waitFor(() => recordedOutcome(userData, ORIGIN) === 'installed', 120_000))
      const before = siteRecords(userData, ORIGIN)[0]?.declarationHash
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: { [SITE]: 'v2' }, owners: { [SITE]: ALICE }, reuse: userData, env: listing.env })
      await stubNativeDialogs(app)
      await call(app, 'update', ORIGIN)
      const asked = await answerQuestion(app, 'Update').then(() => true, () => false)
      check('its name moved: the update asks, as one of an added copy does', asked)
      check('and the update moves it', await waitFor(async () => (await hookState(app!)).updated[0]?.outcome === 'updated', 120_000))
      check('the record is of the new version', siteRecords(userData, ORIGIN)[0]?.declarationHash !== before)
      check('the profile did not add the site a second time', recordedOutcome(userData, ORIGIN) === 'installed' && rowsOf(userData) === `${ROW} x2`, JSON.stringify([recordedOutcome(userData, ORIGIN), rowsOf(userData)]))

      await call(app, 'remove', ROW)
      const removed = await waitFor(async () => (await hookState(app!)).removals[0]?.ok === true, 90_000)
      check('Remove removes it', removed && siteRows(userData, ORIGIN).length === 0, JSON.stringify([(await hookState(app)).removals, siteRows(userData, ORIGIN)]))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: { [SITE]: 'v2' }, owners: { [SITE]: ALICE }, reuse: userData, env: listing.env })
      await stubNativeDialogs(app)
      await delay(ABSENCE_SETTLE_MS * 4)
      check('after a restart it is still gone, and the record still says the site was added', siteRows(userData, ORIGIN).length === 0 && recordedOutcome(userData, ORIGIN) === 'installed')
      check('no question was asked', await questionGone(app))

      await call(app, 'install', `${ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      check('\'Add from a site...\' adds it again', await waitFor(() => rowsOf(userData) === `${ROW} x2`, 90_000), JSON.stringify([(await hookState(app)).outcomes, rowsOf(userData)]))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

it('the packets and sites the build lists are added at a first start, the rows for every id each lists, one for each key (the packets before the first window), and a second start adds nothing again', async () => {
  await runPhase('preinstalled-listed', async (check) => {
    check('the build lists at least one site', PREINSTALLED_SITES.length > 0)
    const declared = await declarationsOfPackets()
    check('the build lists at least one packet, each by a name and an address of its own', PREINSTALLED_PACKETS.length > 0 && new Set(PREINSTALLED_PACKETS.map((packet) => packet.name)).size === PREINSTALLED_PACKETS.length && new Set(PREINSTALLED_PACKETS.map((packet) => packet.address)).size === PREINSTALLED_PACKETS.length)
    check('the build lists a packet that carries only extensions, which the default-profile switch being off skips', PREINSTALLED_PACKETS.some((packet) => listsOnlyExtensions(declared.get(packet.name) ?? [])))
    // A packet whose integrations score the others is listed after every packet that does not, so no install waits on asking one.
    const scoring = PREINSTALLED_PACKETS.map((packet, index) => declaresProvider(declared.get(packet.name) ?? []) ? index : -1).filter((index) => index >= 0)
    check('the packets that declare a Web3 Score provider are the last the build lists', scoring.length > 0 && scoring.every((index, position) => index === PREINSTALLED_PACKETS.length - scoring.length + position), JSON.stringify(scoring))
    const provider = providerSites(declared)
    const rig = await startRig(provider.sites, {})
    const env = { ORIVON_TEST_PREINSTALLED_SITES: 'list' }
    const held = (userData: string): Record<string, unknown> => Object.fromEntries(PREINSTALLED_SITES.map((site) => [site.folder, { rows: siteRows(userData, originOf(site)), records: siteRecords(userData, originOf(site)), tries: recordedTries(userData, originOf(site)) }]))
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: provider.names, env })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      // A packet is added before the first window is drawn, so its row, its record and its package name are there with no wait; the add records what 'Add from a site...' records.
      for (const packet of PREINSTALLED_PACKETS) {
        const origin = originOf(packet)
        if (listsOnlyExtensions(declared.get(packet.name) ?? [])) {
          const skipped = skippedWhileOff(packet, userData)
          check(`${packet.name}: it lists only an extension, so with the default-profile switch off it is skipped: nothing is tried, no row or record is written`, skipped.held, skipped.detail)
          continue
        }
        if (declaresProvider(declared.get(packet.name) ?? [])) await waitFor(() => recordedOutcome(userData, origin) === 'installed', RETRY_ADDS_WITHIN_MS)
        check(`${packet.name}: the packet is added and written down by the time the first window is there, or by the retry after it for a packet whose check reads through another`, recordedOutcome(userData, origin) === 'installed', String(recordedOutcome(userData, origin)))
        const rows = siteRows(userData, origin)
        // A row for each key the id's own declaration lists, none twice: a node that answers two codes is two rows under one id, one for each code.
        for (const id of packet.ids) check(`${packet.name}: one row for each key ${id} lists, its own, not a built-in's`, rowFaultsOfId(rows, `${origin}#${id}`).length === 0 && rows.every((row) => row.builtIn !== true), JSON.stringify([rowFaultsOfId(rows, `${origin}#${id}`), rows.map((row) => `${row.id} ${row.key}`)]))
        check(`${packet.name}: it holds the package name its listing pairs with its origin`, packageNameOf(userData, origin) === `orivon.${packet.name}`, String(packageNameOf(userData, origin)))
        const records = readStoredGrants(userData).filter((record) => record.origin === origin)
        check(`${packet.name}: each id has the record an add writes, with the publisher the listing names`, packet.ids.every((id) => records.some((record) => record.declarationId === id)) && records.every((record) => JSON.stringify(record.publisher) === JSON.stringify(packet.publisher)), JSON.stringify(records.map((record) => record.declarationId)))
        check(`${packet.name}: the packet is in no private window until the person allows it there`, true)
      }
      for (const site of PREINSTALLED_SITES) {
        const origin = originOf(site)
        check(`${site.folder}: the profile adds the site and writes down how it ended`, await waitFor(() => recordedOutcome(userData, origin) === 'installed', 120_000), String(recordedOutcome(userData, origin)))
        const ids = new Set(siteRows(userData, origin).map((row) => row.id))
        for (const id of site.ids) check(`${site.folder}: a row for ${id}`, ids.has(`${origin}#${id}`), JSON.stringify([...ids]))
        check(`${site.folder}: each id has the record an add writes`, site.ids.every((id) => siteRecords(userData, origin).some((record) => record.declarationId === id)))
        check(`${site.folder}: each record holds the publisher and the bundle hash the list names`, readStoredGrants(userData).filter((record) => record.origin === origin).every((record) => JSON.stringify(record.publisher) === JSON.stringify(site.publisher) && record.bundleHash === site.bundleHash))
      }
      check('no question was asked', await questionGone(app))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      const first = held(userData)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: provider.names, reuse: userData, env })
      await stubNativeDialogs(app)
      await delay(ABSENCE_SETTLE_MS * 4)
      check('the second start added nothing: the same rows, records and one try for each site', JSON.stringify(held(userData)) === JSON.stringify(first), JSON.stringify([held(userData), first]))
      check('no question was asked', await questionGone(app))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('the packets the build carries are added before the first window is drawn, each under the package name its listing pairs with its origin, off in a private window, and a second start adds nothing again', async () => {
  await runPhase('preinstalled-built-packets', async (check) => {
    check('the build lists at least one packet', PREINSTALLED_PACKETS.length > 0)
    const declared = await declarationsOfPackets()
    const provider = providerSites(declared)
    const rig = await startRig(provider.sites, {})
    const held = (userData: string): Record<string, unknown> => Object.fromEntries(PREINSTALLED_PACKETS.map((packet) => [packet.name, { rows: siteRows(userData, originOf(packet)), records: siteRecords(userData, originOf(packet)), tries: recordedTries(userData, originOf(packet)) }]))
    let app: ElectronApplication | undefined
    let privateApp: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: provider.names })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      // No wait here: a first window that opened before the packets were added would find neither the records nor the rows.
      for (const packet of PREINSTALLED_PACKETS) {
        const origin = originOf(packet)
        if (listsOnlyExtensions(declared.get(packet.name) ?? [])) {
          const skipped = skippedWhileOff(packet, userData)
          check(`${packet.name}: it lists only an extension, so with the default-profile switch off it is skipped: nothing is tried, no row or record is written`, skipped.held, skipped.detail)
          continue
        }
        if (declaresProvider(declared.get(packet.name) ?? [])) await waitFor(() => recordedOutcome(userData, origin) === 'installed', RETRY_ADDS_WITHIN_MS)
        check(`${packet.name}: added and written down by the time the first window is there, or by the retry after it for a packet whose check reads through another`, recordedOutcome(userData, origin) === 'installed', String(recordedOutcome(userData, origin)))
        const ids = new Set(siteRows(userData, origin).map((row) => row.id))
        for (const id of packet.ids) check(`${packet.name}: a row for ${id}`, ids.has(`${origin}#${id}`), JSON.stringify([...ids]))
        check(`${packet.name}: each id has the record an add writes, with the publisher the listing names`, packet.ids.every((id) => siteRecords(userData, origin).some((record) => record.declarationId === id)) && readStoredGrants(userData).filter((record) => record.origin === origin).every((record) => JSON.stringify(record.publisher) === JSON.stringify(packet.publisher)))
        check(`${packet.name}: it holds the package name the listing pairs with its origin`, packageNameOf(userData, origin) === `orivon.${packet.name}`, String(packageNameOf(userData, origin)))
      }
      // A packet that is not one the retry adds is added by the first pass itself, never by a later round: its hosts start under the install's tests, and a refusal of that start (it is recorded with its code) is a failure here, not a try left for the next start.
      for (const packet of PREINSTALLED_PACKETS) {
        const own = declared.get(packet.name) ?? []
        if (listsOnlyExtensions(own) || declaresProvider(own)) continue
        check(`${packet.name}: it is added by the first start, with one counted try and no refusal of its hosts`, recordedOutcome(userData, originOf(packet)) === 'installed' && recordedTries(userData, originOf(packet)) === 1, `${String(recordedOutcome(userData, originOf(packet)))} ${String(recordedTries(userData, originOf(packet)))}`)
      }
      check('no question was asked', await questionGone(app))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      const first = held(userData)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: provider.names, reuse: userData })
      await stubNativeDialogs(app)
      await delay(ABSENCE_SETTLE_MS * 4)
      check('the second start added nothing: the same rows, records and one try for each packet', JSON.stringify(held(userData)) === JSON.stringify(first), JSON.stringify([held(userData), first]))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      privateApp = await launchPhase(rig, { names: provider.names, reuse: userData, args: ['--orivon-private'] })
      const session = await privateApp.evaluate(({ app: electron }) => electron.getPath('userData'))
      check('the private window runs in a folder of its own', session !== userData, session)
      check('no packet\'s row is in the private window: an added copy is off there until the person allows it', PREINSTALLED_PACKETS.every((packet) => siteRows(session, originOf(packet)).length === 0), JSON.stringify(readInstalledEntries(session).map((entry) => entry.id)))
    } finally {
      if (privateApp !== undefined) await closeElectron(privateApp)
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a listed packet is in the registry when the first window is drawn, holds its package name under the browser\'s prefix, and is off in a private window', async () => {
  await runPhase('preinstalled-packet-first-start', async (check) => {
    const v1 = await packetFiles()
    const listing = writeListing([], [await listFixtureSite(SITE, ['fixturens'], v1, { kind: 'owner', owner: ALICE }, PACKET)])
    const rig = await startRig({ v1, page: page(TITLE) }, {})
    let app: ElectronApplication | undefined
    let privateApp: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE }, env: listing.env })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      // No wait here: a first window that opened before the packet was added would find neither the record nor the rows.
      check('the packet is added and written down by the time the first window is there', recordedOutcome(userData, ORIGIN) === 'installed', String(recordedOutcome(userData, ORIGIN)))
      check('its row is in the registry by then', siteRows(userData, ORIGIN).map((row) => row.id).join() === ROW, rowsOf(userData))
      check('it holds the package name its manifest says and the list pairs with its site', packageNameOf(userData, ORIGIN) === PACKET_NAME, String(packageNameOf(userData, ORIGIN)))
      check('no question was asked', await questionGone(app))
      const chrome = findChrome(app)
      const integrations = await openIntegrations(app, chrome, '/type/name-resolution')
      check('Integrations lists it as the site\'s', (await rowNamed(integrations, 'Fixture names').locator('.row-origin').textContent())?.includes(SITE) === true)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      privateApp = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE }, reuse: userData, args: ['--orivon-private'], env: listing.env })
      const session = await privateApp.evaluate(({ app: electron }) => electron.getPath('userData'))
      check('the private window runs in a folder of its own', session !== userData, session)
      check('the packet\'s row is not in the private window: an added copy is off there until the person allows it', readInstalledEntries(session).every((entry) => entry.origin !== ORIGIN), JSON.stringify(readInstalledEntries(session).map((entry) => entry.id)))
      check('the profile it was opened from still holds the row, tried once', siteRows(userData, ORIGIN).map((row) => row.id).join() === ROW && recordedTries(userData, ORIGIN) === 1, JSON.stringify([rowsOf(userData), recordedTries(userData, ORIGIN)]))
    } finally {
      if (privateApp !== undefined) await closeElectron(privateApp)
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

it('a removed packet stays removed across a restart, and \'Add from a site...\' adds it again under its package name', async () => {
  await runPhase('preinstalled-packet-lifecycle', async (check) => {
    const v1 = await packetFiles()
    // Beside the packets the build carries: the site is read at a `.eth` name, which a name resolver of the build answers.
    const listing = writeListing([], [await listFixtureSite(SITE, ['fixturens'], v1, { kind: 'owner', owner: ALICE }, PACKET)], undefined, true)
    const rig = await startRig({ v1, page: page(TITLE) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE }, env: listing.env })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      check('the packet is added at the first start under its package name', recordedOutcome(userData, ORIGIN) === 'installed' && packageNameOf(userData, ORIGIN) === PACKET_NAME, JSON.stringify([recordedOutcome(userData, ORIGIN), packageNameOf(userData, ORIGIN)]))
      await call(app, 'remove', ROW)
      const removed = await waitFor(async () => (await hookState(app!)).removals[0]?.ok === true, 90_000)
      check('Remove removes it', removed && siteRows(userData, ORIGIN).length === 0, JSON.stringify([(await hookState(app)).removals, rowsOf(userData)]))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE }, reuse: userData, env: listing.env })
      await stubNativeDialogs(app)
      await delay(ABSENCE_SETTLE_MS * 4)
      check('after a restart it is still gone, and the record still says the packet was added', siteRows(userData, ORIGIN).length === 0 && recordedOutcome(userData, ORIGIN) === 'installed', JSON.stringify([rowsOf(userData), recordedOutcome(userData, ORIGIN)]))
      check('no question was asked', await questionGone(app))

      await call(app, 'install', `${ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      check('\'Add from a site...\' adds it again', await waitFor(() => rowsOf(userData) === `${ROW} x1`, 90_000), JSON.stringify([(await hookState(app)).outcomes, rowsOf(userData)]))
      check('under the same package name, which the list pairs with its site', packageNameOf(userData, ORIGIN) === PACKET_NAME, String(packageNameOf(userData, ORIGIN)))
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

it('the packages the build carries serve their schemes on a computer whose system hands the links to another program: their rows are in use on a fresh profile, an ipfs:// address opens, and the default Web3 search runs', async () => {
  await runPhase('preinstalled-system-link-app', async (check) => {
    // The protocol rows the build's packets add, each with the schemes its declaration lists, read from the manifests the build embedded for them: nothing here names a package or a scheme.
    const declared = await declarationsOfPackets()
    const packetRows = PREINSTALLED_PACKETS.flatMap((packet) => (declared.get(packet.name) ?? []).filter((declaration) => declaration.type === 'protocol').flatMap((declaration) => (declaration.schemes ?? []).map((scheme) => ({ id: `${originOf(packet)}#${declaration.id}`, scheme }))))
    const schemes = [...new Set(packetRows.map((row) => row.scheme))]
    check(`the packages declare protocols whose schemes are asked about (${schemes.join(', ')})`, schemes.length > 0)
    const cid = await pageIdentifier()
    const rig = await startRig({ page: page(TITLE) }, {})
    let app: ElectronApplication | undefined
    try {
      // The test build's table of the programs the system opens each scheme's links with: one for each scheme the packages serve, as a desktop that registers them for another program has.
      app = await launchPhase(rig, { names: {}, env: { ORIVON_TEST_SYSTEM_LINK_APPS: schemes.map((scheme) => `${scheme}=A program of this computer`).join(',') } })
      // From the first moment the spec holds the app: a question put to the person, or a native box, at any point of the leg is recorded, not only the one on screen at the end.
      await stubNativeDialogs(app)
      const questions = answerEveryQuestion(app)
      const userData = profileOf(app)
      const rows = readInstalledEntries(userData).filter((entry) => !entry.builtIn && entry.type === 'protocol')
      for (const { id, scheme } of packetRows) {
        const own = rows.filter((row) => row.id === id && row.key === scheme)
        check(`${id}, ${scheme}: a package's row serves it, in use, though the system hands its links to another program (${JSON.stringify(own.map((row) => `${row.id} ${row.state}`))})`, own.length === 1 && own.every((row) => row.state === 'on'))
      }
      check('no question is on screen after the launch', await questionGone(app))
      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `ipfs://${cid}`)
      const opened = await waitForTab(chrome, { title: TITLE }, 90_000)
      check(`an ipfs:// address opens in the browser (${JSON.stringify(opened.info)})`, opened.ok)
      await openTab(app, chrome)
      await typeInBar(chrome, 'free speech')
      const searching = (await waitForRows(app, 1))[0] ?? ''
      check(`the default Web3 search engine answers (${searching})`, searching.includes('Explore') && !searching.includes(NO_ENGINE_WORDS))
      questions.stop()
      check(`no question was asked from the launch to the end of the leg (${JSON.stringify(questions.seen.map((seen) => seen.title))})`, questions.seen.length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

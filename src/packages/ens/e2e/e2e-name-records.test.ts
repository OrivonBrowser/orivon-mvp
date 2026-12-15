// A site granted the `manage` group of NAMES_0_2 asks to change the contenthash of a `.eth` name. The ENS resolver only reads names: it holds no key and sends nothing, so it answers every
// well-formed request `unavailable` with the words that send the person to the record page of the ENS package, and draws no sheet, signs nothing and sends nothing. A request that is none
// (a record other than `contenthash`, an address that is not an ipfs://, ipns:// or bzz:// one or has a path, a name not in normal form) is `invalid`, and a site that was not allowed to manage
// has no `setRecord` at all. The IPNS name is made for the site by the fixture IPFS node, as publishing does, and the manifest of a Swarm feed by a stand-in for the Swarm node.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ens/e2e/e2e-name-records.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bytesToHex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { encodeContenthash } from '../../../protocols/ens/contenthash-encode.js'
import { RECORD_CHANGE_ELSEWHERE } from '../integration/answers.js'
import { ENS_NAME } from '../integration/declaration.js'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { confirmGone } from '../../../../test/support/confirm-support.js'
import { PUBLIC_V2_RESOLVER, RESOLVER, V2_RESOLVER, ZERO, startEnsChain } from '../../../../test/support/ens-chain-fixture.js'
import type { RunningEnsChain } from '../../../../test/support/ens-chain-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { openSite, runCode, useAnswersOnce, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { startSwarmPage } from '../../../../test/integrations/swarm-publish-support.js'

const ME = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const SOMEONE = '0x00000000000000000000000000000000000000d4'
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
/** The IPFS example of EIP-1577: the folder the name points at before the change. */
const old = encodeContenthash('ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4')
if (!old.ok) throw new Error('the old address is not one')
const OLD_HEX = bytesToHex(old.bytes)
/** A key nobody made on this computer. */
const FOREIGN_KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const GROUPS = ['resolve', 'manage'] as const
const IPFS = { code: 'IPFS_0_2', groups: ['read', 'store', 'preview', 'inspect', 'publish', 'address'] }

type Answer = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string, readonly message: string }

let app: ElectronApplication
let chrome: Page
let chain: RunningEnsChain
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let peer: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let swarm: Awaited<ReturnType<typeof startSwarmPage>>
const servers: AppServer[] = []

beforeAll(async () => {
  const network = createFixtureNetwork()
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns', network })
  peer = await startNamedGateway({}, { network })
  publicGateway = await startNamedGateway({})
  swarm = await startSwarmPage()
  const held = OLD_HEX
  chain = await startEnsChain({
    'site.eth': { owner: ME, resolver: RESOLVER, contenthash: held },
    'second.eth': { owner: ME, resolver: RESOLVER, contenthash: held },
    'declined.eth': { owner: ME, resolver: RESOLVER, contenthash: held },
    'stranger.eth': { owner: SOMEONE, resolver: RESOLVER, contenthash: held },
    'bare.eth': { owner: ME, resolver: ZERO, contenthash: '0x' },
    'refused.eth': { owner: ME, resolver: RESOLVER, contenthash: held, refuses: true },
    // On ENSv2: one with no record of its own (its resolver serves a default), one with a record of its own, one on the public resolver that refuses its owner.
    'garden.eth': { owner: ME, resolver: V2_RESOLVER, contenthash: '0x', v2: { roles: [ME], fallback: held } },
    'orchard.eth': { owner: ME, resolver: V2_RESOLVER, contenthash: held, v2: { roles: [ME] } },
    'locked.eth': { owner: ME, resolver: PUBLIC_V2_RESOLVER, contenthash: '0x', v2: { roles: [], resolver: 'public' } }
  })
  const launched = await launchShell({
    seedProfile: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) },
    env: {
      ORIVON_TEST_WALLET_MNEMONIC: PHRASE,
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ORIVON_TEST_ETH_RPC: chain.url,
      ...ipfsGatewayEnv(publicGateway),
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
      ORIVON_TEST_PASSWORD_KEYRING: '1',
      ...swarm.env
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await Promise.all([node.close(), peer.close(), publicGateway.close(), swarm.close(), chain.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A fresh site granted the groups asked, which made a key of its own, and the name of that key. */
async function siteWithKey (id: string, names: readonly string[] = GROUPS): Promise<{ site: AppServer, view: Page, key: string }> {
  const opened = await openSite(app, chrome, id, [{ code: 'NAMES_0_2', groups: names }, IPFS])
  servers.push(opened.site)
  const made = await runCode(opened.site, opened.view, 'IPFS_0_2', [{ fn: 'keyCreate', args: ['my-site'] }])
  const key = (made.steps[0] as { ok: true, value: { name: string } }).value.name
  return { ...opened, key }
}

/** The page's own call of `setRecord`, with the error's message kept. */
async function setRecord (site: AppServer, view: Page, args: readonly string[]): Promise<Answer> {
  return await pageCall(site, view, async (asked: string[]): Promise<Answer> => {
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...a: string[]) => Promise<unknown>> | null> } }).orivon
    const handle = await orivon.use('NAMES_0_2')
    const call = handle?.['setRecord']
    if (call === undefined) return { ok: false, code: 'absent', message: '' }
    try {
      return { ok: true, value: await call(...asked) }
    } catch (error) {
      const { code, message } = error as { code?: string, message?: string }
      return { ok: false, code: code ?? 'error', message: message ?? '' }
    }
  }, [...args])
}

const counts = async (): Promise<Record<string, number>> => await app.evaluate(() => (globalThis as unknown as { __orivonDevNameChanges: { reading: () => Record<string, number> } }).__orivonDevNameChanges.reading())
const judgements = async (): Promise<Record<string, Record<string, number>>> => await app.evaluate(() => (globalThis as unknown as { __orivonDevNameChanges: { judgements: () => Record<string, Record<string, number>> } }).__orivonDevNameChanges.judgements())

// The router tells the words an integration gave under its name, as the person reads them.
const UNAVAILABLE = { ok: false, code: 'unavailable', message: `${ENS_NAME}: ${RECORD_CHANGE_ELSEWHERE}` } as const

/** What a site that asked to change `name` leaves behind: no sheet, nothing mined, the name as it was and nothing counted of a declared call. */
async function nothingHappened (name: string, held: string, mined: number, before: Record<string, number>): Promise<void> {
  expect(await confirmGone(app)).toBe(true)
  expect(chain.mined).toHaveLength(mined)
  expect(chain.contenthashOf(name)).toBe(held)
  expect(await counts()).toEqual(before)
  expect(await noNativeDialogs(app)).toEqual([])
}

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:names-code-set-record-points-to-the-record-page] answers unavailable, in the words that send the person to the record page, for a name the main address manages, with no sheet and nothing signed or sent', async () => {
  const before = await counts()
  const mined = chain.mined.length
  const sends = chain.sends.length
  const simulated = chain.simulatedFrom.length
  const { site, view, key } = await siteWithKey('names-confirm')
  expect(await setRecord(site, view, ['site.eth', 'contenthash', `ipns://${key}`])).toEqual(UNAVAILABLE)
  await nothingHappened('site.eth', OLD_HEX, mined, before)
  expect(chain.sends).toHaveLength(sends)
  expect(chain.simulatedFrom).toHaveLength(simulated)
}, QA_TEST_TIMEOUT_MS)

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:names-code-set-record-points-to-the-record-page] answers unavailable the same way for an address this browser did not publish for the site, with no sheet to say it', async () => {
  const before = await counts()
  const mined = chain.mined.length
  const { site, view } = await siteWithKey('names-declined')
  expect(await setRecord(site, view, ['declined.eth', 'contenthash', `ipns://${FOREIGN_KEY}`])).toEqual(UNAVAILABLE)
  await nothingHappened('declined.eth', OLD_HEX, mined, before)
}, QA_TEST_TIMEOUT_MS)

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:names-code-set-record-points-to-the-record-page] answers unavailable for the manifest of a Swarm feed the browser made for the site, as for any address', async () => {
  const before = await counts()
  const mined = chain.mined.length
  const opened = await openSite(app, chrome, 'names-swarm', [{ code: 'NAMES_0_2', groups: GROUPS }, { code: 'SWARM_0_2', groups: ['read', 'publish'] }])
  servers.push(opened.site)
  expect(await useAnswersOnce(opened.site, opened.view, 'SWARM_0_2', ['publish'])).toBe(true)
  // Making a feed is asked about at the gate, at every call, on every Swarm code: the person says yes before the page makes it.
  const making = runCode(opened.site, opened.view, 'SWARM_0_2', [{ fn: 'feedCreate', args: ['my-site'] }])
  await answerQuestion(app, 'Allow')
  const made = await making
  const manifest = (made.steps[0] as { ok: true, value: { manifest: string } }).value.manifest
  expect(await setRecord(opened.site, opened.view, ['second.eth', 'contenthash', `bzz://${manifest}`])).toEqual(UNAVAILABLE)
  await nothingHappened('second.eth', OLD_HEX, mined, before)
}, QA_TEST_TIMEOUT_MS)

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:names-code-set-record-refuses-what-the-person-does-not-manage] answers unavailable for a name the person does not manage, one with no resolver and one nobody owns, with no sheet and nothing signed, and invalid for a form that is none', async () => {
  const before = await counts()
  const mined = chain.mined.length
  const { site, view, key } = await siteWithKey('names-refused')
  const address = `ipns://${key}`

  // The resolver does not judge who manages a name: a well-formed request is answered the same whoever the name belongs to and whatever resolver it has.
  for (const name of ['stranger.eth', 'bare.eth', 'missing.eth', 'refused.eth']) expect(await setRecord(site, view, [name, 'contenthash', address]), name).toEqual(UNAVAILABLE)
  // No provider serves a namespace other than .eth, so the router has nobody to ask.
  expect(await setRecord(site, view, ['example.com', 'contenthash', address])).toMatchObject({ ok: false, code: 'unavailable' })
  for (const bad of [['site.eth', 'contenthash', 'https://example.com'], ['site.eth', 'contenthash', `${address}/index.html`], ['site.eth', 'contenthash', ''], ['Site.eth', 'contenthash', address], ['site.eth', 'text', address]]) {
    expect(await setRecord(site, view, bad), bad.join(' ')).toMatchObject({ ok: false, code: 'invalid' })
  }
  await nothingHappened('stranger.eth', OLD_HEX, mined, before)
}, QA_TEST_TIMEOUT_MS)

it('[app:names-code-set-record-refuses-what-the-person-does-not-manage] gives a site that was not allowed to manage no way to change a name', async () => {
  const { site, view } = await siteWithKey('names-resolve-only', ['resolve'])
  const mined = chain.mined.length
  const run = await runCode(site, view, 'NAMES_0_2', [{ fn: 'setRecord', args: ['second.eth', 'contenthash', `ipns://${FOREIGN_KEY}`] }], { groups: ['resolve'] })
  expect(run.functions).toEqual(['resolve'])
  expect(run.steps).toEqual([{ ok: false, code: 'absent' }])
  expect(await confirmGone(app)).toBe(true)
  expect(chain.mined).toHaveLength(mined)
}, QA_TEST_TIMEOUT_MS)

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:names-code-set-record-of-an-ensv2-name-points-to-the-record-page] answers unavailable for a name on ENSv2, with no sheet, no setter taken and no judgement counted', async () => {
  const before = await judgements()
  const counted = await counts()
  const mined = chain.mined.length
  const setters = chain.settersTaken.length
  const { site, view, key } = await siteWithKey('names-ensv2')
  const address = `ipns://${key}`
  expect(await setRecord(site, view, ['garden.eth', 'contenthash', address])).toEqual(UNAVAILABLE)
  expect(await setRecord(site, view, ['orchard.eth', 'contenthash', address])).toEqual(UNAVAILABLE)
  await nothingHappened('garden.eth', OLD_HEX, mined, counted)
  expect(chain.contenthashOf('orchard.eth')).toBe(OLD_HEX)
  expect(chain.settersTaken).toHaveLength(setters)
  expect(await judgements()).toEqual(before)
}, QA_TEST_TIMEOUT_MS)

// provisional: a site's setRecord answers unavailable until it is settled whether a site may change a record
it('[app:names-code-set-record-of-an-ensv2-name-points-to-the-record-page] answers unavailable in the same words for a name on ENSv2 whose resolver refuses its owner, with no sheet and nothing signed', async () => {
  const before = await judgements()
  const counted = await counts()
  const mined = chain.mined.length
  const { site, view, key } = await siteWithKey('names-ensv2-locked')
  expect(await setRecord(site, view, ['locked.eth', 'contenthash', `ipns://${key}`])).toEqual(UNAVAILABLE)
  await nothingHappened('locked.eth', '0x', mined, counted)
  expect(await judgements()).toEqual(before)
}, QA_TEST_TIMEOUT_MS)

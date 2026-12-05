// Pointing a person's `.eth` name at what a site published, from a real page in the real shell: a site granted the `manage` group of NAMES_0_2
// asks to change the contenthash of a name; the browser judges from a fixture chain whether the main address manages the name, the wallet draws
// its own sheet on the asking tab with the name, the value it holds, the new value, the fee and whether this browser published that address for
// the site, and only Confirm signs. The signed change is sent through the Ethereum code to the fixture node, which mines it, and the browser
// reads the name again before it answers. A name the account does not manage, one with no resolver and one the resolver will not change draw no
// sheet and sign nothing; Not now answers declined with nothing sent. A name on ENSv2 is judged by the resolver resolution reads, takes the change in
// the form that resolver takes (the name written out), and says on the sheet when the change would end its other records. The IPNS name is made for the site by the fixture IPFS node, as publishing does, and the manifest of a Swarm feed by a stand-in for the Swarm node.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-records.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bytesToHex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { encodeContenthash } from '../../src/protocols/ens/contenthash-encode.js'
import { CANNOT_JUDGE_RESOLVER, V2_RESOLVER_REFUSES_OWNER } from '../../src/protocols/ens/manager-words.js'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { INHERITED_WORDS } from '../../src/wallet/eth/decoders/ens-resolver.js'
import { createFixtureNetwork, startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { PUBLIC_V2_RESOLVER, RESOLVER, V2_RESOLVER, ZERO, startEnsChain } from '../support/ens-chain-fixture.js'
import type { RunningEnsChain } from '../support/ens-chain-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'
import { NODE_ADDRESS, ROOMY, startPublishNode } from './swarm-publish-support.js'
import type { PublishNode } from './swarm-publish-support.js'

const ME = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const SOMEONE = '0x00000000000000000000000000000000000000d4'
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
/** The IPFS example of EIP-1577: the folder the name points at before the change. */
const old = encodeContenthash('ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4')
if (!old.ok) throw new Error('the old address is not one')
const OLD_ADDRESS = old.address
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
let swarm: PublishNode
const servers: AppServer[] = []

const hashOf = (address: string): string => {
  const encoded = encodeContenthash(address)
  if (!encoded.ok) throw new Error(`not an address: ${address}`)
  return bytesToHex(encoded.bytes)
}

beforeAll(async () => {
  const network = createFixtureNetwork()
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns', network })
  peer = await startNamedGateway({}, { network })
  publicGateway = await startNamedGateway({})
  swarm = await startPublishNode()
  swarm.batches = [ROOMY]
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
      ORIVON_TEST_SWARM_STORAGE: JSON.stringify({ node: swarm.origin, rpc: swarm.origin, address: NODE_ADDRESS }),
      ORIVON_TEST_PASSWORD_KEYRING: '1'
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

/** Starts the call, answers the sheet it draws as `answer` says, and returns what the sheet showed and what the page was told. */
async function answering (site: AppServer, view: Page, args: readonly string[], answer: 'confirm' | 'reject'): Promise<{ sheet: Awaited<ReturnType<typeof readConfirm>>, told: Answer }> {
  const pending = setRecord(site, view, args)
  const page = await waitConfirm(app)
  const sheet = await readConfirm(page)
  if (answer === 'confirm') await pressConfirm(page)
  else await pressReject(page)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  return { sheet, told: await pending }
}

const counts = async (): Promise<Record<string, number>> => await app.evaluate(() => (globalThis as unknown as { __orivonDevNameChanges: { reading: () => Record<string, number> } }).__orivonDevNameChanges.reading())
const judgements = async (): Promise<Record<string, Record<string, number>>> => await app.evaluate(() => (globalThis as unknown as { __orivonDevNameChanges: { judgements: () => Record<string, Record<string, number>> } }).__orivonDevNameChanges.judgements())

it('[app:names-code-set-record-confirmed-in-the-wallet] shows the facts of the change on the asking tab, signs and sends only after Confirm, and answers seen once the name reads the new address', async () => {
  const before = await counts()
  const { site, view, key } = await siteWithKey('names-confirm')
  const address = `ipns://${key}`
  const { sheet, told } = await answering(site, view, ['site.eth', 'contenthash', address], 'confirm')

  expect(sheet.asker).toContain(site.origin.replace('http://', ''))
  expect(sheet.headline).toBe('Change where site.eth points')
  const rows = sheet.payloadRows.join('\n')
  expect(rows).toContain('Name: site.eth')
  expect(rows).toContain(`Now: ${OLD_ADDRESS}`)
  expect(rows).toContain(`New: ${address}`)
  expect(rows).toContain('Published here: Yes, for this site')
  expect(rows).toContain('(not verified)')
  expect(sheet.shellRows.join('\n')).toMatch(/Fee: up to .* ETH/)
  expect(sheet.shellRows.join('\n')).toMatch(/Network: Ethereum/)
  expect(sheet.chips).toEqual([])

  expect(told).toMatchObject({ ok: true, value: { status: 'seen', value: address, previous: OLD_ADDRESS, proven: false, transaction: expect.stringMatching(/^0x[0-9a-f]{64}$/) } })
  const value = (told as { value: { transaction: string } }).value
  expect(chain.mined).toEqual([value.transaction])
  expect(chain.sends).toHaveLength(1)
  expect(chain.contenthashOf('site.eth')).toBe(hashOf(address))
  expect(chain.simulatedFrom.every((from) => from.toLowerCase() === ME.toLowerCase())).toBe(true)

  const after = await counts()
  expect(after['seen']).toBe((before['seen'] ?? 0) + 1)
  expect(JSON.stringify(after)).not.toMatch(/site\.eth|k51|0x[0-9a-f]{20}/)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:names-code-set-record-confirmed-in-the-wallet] warns on the sheet of an address this browser did not publish for the site, and sends nothing on Not now', async () => {
  const before = await counts()
  const mined = chain.mined.length
  const { site, view } = await siteWithKey('names-declined')
  const address = `ipns://${FOREIGN_KEY}`
  const { sheet, told } = await answering(site, view, ['declined.eth', 'contenthash', address], 'reject')

  const rows = sheet.payloadRows.join('\n')
  expect(rows).toContain('Name: declined.eth')
  expect(rows).toContain(`New: ${address}`)
  expect(rows).not.toContain('Published here')
  expect(sheet.chips.join(' ')).toContain('Not published here for this site: make sure you control it')
  expect(told).toEqual({ ok: true, value: { status: 'declined' } })
  expect(chain.mined).toHaveLength(mined)
  expect(chain.contenthashOf('declined.eth')).toBe(OLD_HEX)
  expect((await counts())['declined']).toBe((before['declined'] ?? 0) + 1)
}, QA_TEST_TIMEOUT_MS)

it('[app:names-code-set-record-confirmed-in-the-wallet] counts the manifest of a Swarm feed the browser made for the site as an address published here', async () => {
  const opened = await openSite(app, chrome, 'names-swarm', [{ code: 'NAMES_0_2', groups: GROUPS }, { code: 'SWARM_0_2', groups: ['read', 'publish'] }])
  servers.push(opened.site)
  const made = await runCode(opened.site, opened.view, 'SWARM_0_2', [{ fn: 'feedCreate', args: ['my-site'] }])
  const manifest = (made.steps[0] as { ok: true, value: { manifest: string } }).value.manifest
  const address = `bzz://${manifest}`
  const { sheet, told } = await answering(opened.site, opened.view, ['second.eth', 'contenthash', address], 'confirm')

  const rows = sheet.payloadRows.join('\n')
  expect(rows).toContain(`New: ${address}`)
  expect(rows).toContain('Published here: Yes, for this site')
  expect(sheet.chips).toEqual([])
  expect(told).toMatchObject({ ok: true, value: { status: 'seen', value: address, previous: OLD_ADDRESS } })
  expect(chain.contenthashOf('second.eth')).toBe(hashOf(address))
}, QA_TEST_TIMEOUT_MS)

it('[app:names-code-set-record-refuses-what-the-person-does-not-manage] answers not-manager, no-resolver and unavailable with nothing signed and no sheet, and invalid for a form that is none', async () => {
  const before = await counts()
  const mined = chain.mined.length
  const { site, view, key } = await siteWithKey('names-refused')
  const address = `ipns://${key}`

  expect(await setRecord(site, view, ['stranger.eth', 'contenthash', address])).toEqual({ ok: true, value: { status: 'not-manager' } })
  expect(await setRecord(site, view, ['bare.eth', 'contenthash', address])).toEqual({ ok: true, value: { status: 'no-resolver' } })
  expect(await setRecord(site, view, ['missing.eth', 'contenthash', address])).toEqual({ ok: true, value: { status: 'not-manager' } })
  expect(await setRecord(site, view, ['refused.eth', 'contenthash', address])).toEqual({ ok: false, code: 'unavailable', message: CANNOT_JUDGE_RESOLVER })
  // No provider serves a namespace other than .eth, so the router has nobody to ask.
  expect(await setRecord(site, view, ['example.com', 'contenthash', address])).toMatchObject({ ok: false, code: 'unavailable' })
  for (const bad of [['site.eth', 'contenthash', 'https://example.com'], ['site.eth', 'contenthash', `${address}/index.html`], ['site.eth', 'contenthash', ''], ['Site.eth', 'contenthash', address], ['site.eth', 'text', address]]) {
    expect(await setRecord(site, view, bad), bad.join(' ')).toMatchObject({ ok: false, code: 'invalid' })
  }
  expect(await confirmGone(app)).toBe(true)
  expect(chain.mined).toHaveLength(mined)
  expect(chain.contenthashOf('stranger.eth')).toBe(OLD_HEX)

  const after = await counts()
  expect(after['not-manager']).toBe((before['not-manager'] ?? 0) + 2)
  expect(after['no-resolver']).toBe((before['no-resolver'] ?? 0) + 1)
  expect(after['unjudged']).toBe((before['unjudged'] ?? 0) + 1)
  // The router refuses a record type outside the module's enum, and a name of a namespace nobody serves, before the resolver is asked: four are the resolver's own.
  expect(after['invalid']).toBe((before['invalid'] ?? 0) + 4)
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

it('[app:publish-judges-an-ensv2-name-by-its-resolver] changes a name on ENSv2 in the form its resolver takes, and the sheet says its other records stop applying when it has none of its own', async () => {
  const before = await judgements()
  const { site, view, key } = await siteWithKey('names-ensv2')
  const address = `ipns://${key}`
  const { sheet, told } = await answering(site, view, ['garden.eth', 'contenthash', address], 'confirm')

  expect(sheet.headline).toBe('Change where garden.eth points')
  const rows = sheet.payloadRows.join('\n')
  expect(rows).toContain('Name: garden.eth')
  expect(rows).toContain(`Now: ${OLD_ADDRESS}`)
  expect(rows).toContain(`New: ${address}`)
  expect(sheet.chips.join(' ')).toContain(INHERITED_WORDS)
  expect(told).toMatchObject({ ok: true, value: { status: 'seen', value: address, previous: OLD_ADDRESS } })
  expect(chain.settersTaken.at(-1)).toBe('0xc5d7badd')
  expect(chain.contenthashOf('garden.eth')).toBe(hashOf(address))
  expect(chain.simulatedFrom.every((from) => from.toLowerCase() === ME.toLowerCase())).toBe(true)

  const after = await judgements()
  expect(after['registry']?.['v2']).toBe((before['registry']?.['v2'] ?? 0) + 1)
  expect(after['setter']?.['name']).toBe((before['setter']?.['name'] ?? 0) + 1)
  expect(after['records']?.['inherited']).toBe((before['records']?.['inherited'] ?? 0) + 1)
  expect(JSON.stringify(after)).not.toMatch(/garden|k51|0x[0-9a-f]{20}/)
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-judges-an-ensv2-name-by-its-resolver] shows no warning of other records for a name on ENSv2 that has a record of its own, and still changes it by the name', async () => {
  const before = await judgements()
  const { site, view, key } = await siteWithKey('names-ensv2-own')
  const address = `ipns://${key}`
  const { sheet, told } = await answering(site, view, ['orchard.eth', 'contenthash', address], 'confirm')

  expect(sheet.payloadRows.join('\n')).toContain('Name: orchard.eth')
  expect(sheet.chips.join(' ')).not.toContain(INHERITED_WORDS)
  expect(told).toMatchObject({ ok: true, value: { status: 'seen', value: address } })
  expect(chain.settersTaken.at(-1)).toBe('0xc5d7badd')
  expect(chain.contenthashOf('orchard.eth')).toBe(hashOf(address))
  expect((await judgements())['records']).toEqual(before['records'])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-judges-an-ensv2-name-by-its-resolver] answers unavailable, in words that say the resolver does not accept the owner, for a name on ENSv2 whose resolver refuses its owner, with no sheet and nothing signed', async () => {
  const before = await judgements()
  const mined = chain.mined.length
  const { site, view, key } = await siteWithKey('names-ensv2-locked')
  expect(await setRecord(site, view, ['locked.eth', 'contenthash', `ipns://${key}`])).toEqual({ ok: false, code: 'unavailable', message: V2_RESOLVER_REFUSES_OWNER })
  expect(await confirmGone(app)).toBe(true)
  expect(chain.mined).toHaveLength(mined)
  expect((await judgements())['unjudged']?.['v2-refuses']).toBe((before['unjudged']?.['v2-refuses'] ?? 0) + 1)
}, QA_TEST_TIMEOUT_MS)

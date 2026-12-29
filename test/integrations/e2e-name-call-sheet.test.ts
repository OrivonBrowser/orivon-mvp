// The signing sheet of a call to a contract a name-resolution integration declared, from a real page in the real shell: when every Web3
// Score provider the person uses lists the declaration's hash and the person's node shows the contract's code is the one that was checked,
// the sheet is written in the browser's words (the name, what it holds now, what it becomes, and who described the call and who checked it);
// a declaration one provider does not list, or none does, a contract whose code is not the checked code and a proxy that names another
// implementation than the checked one, draw the sheet the call has with no declaration, and leave one line of fixed words in the log. The integration is a row of the registry; the providers are two
// installed integrations served over TLS from loopback; the chain is a JSON-RPC fixture whose code and storage the test build treats as proven.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-call-sheet.test.ts
import { mkdir, writeFile } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { namehash } from 'viem'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { dispatcher, describing, FUNCTIONS, hashOf as codeHashOf, NAMESPACE, resolverOf, SET_CONTENT, SIGNATURES, SIGNATURES_WITH_CONTENT } from '../../src/main/integrations/tests/name-call-world.js'
import { MAYBE_INHERITED_WORDS } from '../../src/packages/coin-lib/eth/decoders/name-calls.js'
import { providerNameShown } from '../../src/trust/provider-name.js'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { createFixtureNetwork, startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'
import { CHANGED, claimData, CONTENT_HELD_ADDRESS, contenthashOf, declaredChain, HELD_BY, HOLDER_SELECTOR, hashOf, labelOf, linesOf, operationFiles, PROVEN_BLOCK, rowOf, setContentByHashData, setContentData, setTextData, sheetAfter, sheetOf as readSheet, UNKNOWN, WORDS_FROM } from './name-call-support.js'
import type { CallSheet, Held, SheetRig } from './name-call-support.js'
import { providerRows, startProvider } from './score-providers-support.js'
import type { Provider } from './score-providers-support.js'
import { ERC1967_IMPLEMENTATION_SLOT } from '../../src/packages/wallet/eth/told/code-walk.js'

const FIRST = 'Fixture provider'
const SECOND = 'Second fixture provider'
const ORIGIN = 'https://demo-names.example'
const PROXIES_ORIGIN = 'https://proxied-names.example'
const PROXIED = '.proxied'
const REGISTRY = `0x${'11'.repeat(20)}`
const UNLISTED = `0x${'22'.repeat(20)}`
const SPLIT = `0x${'44'.repeat(20)}`
const MOVED = `0x${'55'.repeat(20)}`
/** A proxy whose implementation slot names the implementation the declaration names, and one whose slot names another address. */
const PROXY = `0x${'66'.repeat(20)}`
const SHIFTED = `0x${'77'.repeat(20)}`
const IMPLEMENTATION = `0x${'88'.repeat(20)}`
const SHIFTED_IMPLEMENTATION = `0x${'99'.repeat(20)}`
const REDIRECTED = `0x${'aa'.repeat(20)}`
/** A contract that points a name at an address, and the relay and the key the fixture node's IPFS side needs. */
const CONTENT = `0x${'bb'.repeat(20)}`
/** The same code, declared by a resolver that reads a name as its hash. */
const HASHED = `0x${'cc'.repeat(20)}`
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
/** A key nobody made on this computer. */
const FOREIGN_KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const IPFS = { code: 'IPFS_0_2', groups: ['read', 'store', 'preview', 'publish', 'address'] }

const honest = dispatcher(SIGNATURES)
const rewritten = dispatcher(SIGNATURES, [0x60, 0x01])
/** What a proxy's own code does: hand every call to the address in its ERC-1967 implementation slot. It names no selector, and the implementation holds them. */
const forwarding = Uint8Array.from([...[0, 0, 0, 0].flatMap(() => [0x60, 0x00]), 0x7f, ...Buffer.from(ERC1967_IMPLEMENTATION_SLOT.slice(2), 'hex'), 0x54, 0x5a, 0xf4, 0x00])
const pointing = dispatcher(SIGNATURES_WITH_CONTENT)
const deployed = new Map<string, Held>([
  [REGISTRY, { code: honest }], [UNLISTED, { code: honest }], [SPLIT, { code: honest }], [MOVED, { code: rewritten }],
  [PROXY, { code: forwarding, implementation: IMPLEMENTATION }], [SHIFTED, { code: forwarding, implementation: REDIRECTED }],
  [IMPLEMENTATION, { code: honest }], [SHIFTED_IMPLEMENTATION, { code: honest }], [CONTENT, { code: pointing }], [HASHED, { code: pointing }]
])

const contractAt = (address: string, code: Uint8Array = honest) => describing({ code }, { address })
const behind = (address: string, implementation: string) => describing({ code: forwarding }, { address, namespace: PROXIED, implementation: { address: implementation, codeHash: codeHashOf(honest) } })

const contracts = [contractAt(REGISTRY), contractAt(UNLISTED), contractAt(SPLIT), contractAt(MOVED), describing({ code: pointing }, { address: CONTENT, functions: [...FUNCTIONS, SET_CONTENT] }),
  describing({ code: pointing }, { address: HASHED, functions: [{ ...SET_CONTENT, args: [{ role: 'name', as: 'namehash' }, { role: 'value', as: 'contenthash' }] }] })]
const proxied = [behind(PROXY, IMPLEMENTATION), behind(SHIFTED, SHIFTED_IMPLEMENTATION)]
const hashes = Object.fromEntries([...contracts, ...proxied].map((contract) => [contract.address, hashOf(contract)]))

/** The files of a provider's `operation` subject: every contract judged at level 3, and the declarations it confirms. */
const filesConfirming = (confirms: readonly string[]): Record<string, string> => operationFiles([...contracts, ...proxied].map((contract) => contract.address), Object.fromEntries(confirms.map((address) => [address, hashes[address]!])))

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let rpc: RunningEthRpcFixture
let first: Provider
let second: Provider
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture({ handle: declaredChain(deployed) })
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns', network: createFixtureNetwork() })
  publicGateway = await startNamedGateway({})
  const tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-name-call-sheet-')), ['127.0.0.1'])
  first = await startProvider(tls, FIRST, {}, filesConfirming([REGISTRY, SPLIT, MOVED, PROXY, SHIFTED, CONTENT, HASHED]))
  second = await startProvider(tls, SECOND, {}, filesConfirming([REGISTRY, MOVED, PROXY, SHIFTED, CONTENT, HASHED]))
  const launched = await launchShell({
    args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
    env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url, ORIVON_TEST_ETH_PROVEN_BLOCK: PROVEN_BLOCK, ...ipfsGatewayEnv(publicGateway), ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`, ORIVON_TEST_IPFS_NODE: node.url, ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500' },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } }))
      const profile = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
      for (const row of providerRows([first, second], [FIRST, SECOND])) expect(profile.install(row).ok).toBe(true)
      const declaration = resolverOf(contracts, { id: 'demo', name: 'Demo names' })
      expect(profile.install({ builtIn: false, origin: ORIGIN, declaration, declarationHash: declarationHashOf(declaration), key: NAMESPACE, installedAt: 20 }).ok).toBe(true)
      const proxies = resolverOf(proxied, { id: 'proxied', name: 'Proxied names', namespaces: [PROXIED] })
      expect(profile.install({ builtIn: false, origin: PROXIES_ORIGIN, declaration: proxies, declarationHash: declarationHashOf(proxies), key: PROXIED, installedAt: 21 }).ok).toBe(true)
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
  for (const provider of [first, second]) await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  await Promise.all([node.close(), publicGateway.close(), rpc.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** The name the installed Crypto that builds and reads the requests of ETH_0_1 gives itself: the integration that reads a call no declaration describes. */
const ethereumCryptoName = (): string => {
  const row = readInstalledEntries(profileDirOf(app) ?? '').find((entry) => entry.declaration?.type === 'crypto' && entry.declaration.codes.includes('ETH_0_1'))
  if (row?.declaration === undefined) throw new Error('no installed Crypto answers ETH_0_1')
  return row.declaration.name
}

const rig = (): SheetRig => ({ app, chrome, servers, providers: [first, second] })
const sheetOf = async (id: string, to: string, data: string, value?: string): Promise<CallSheet> => await readSheet(rig(), id, to, data, value)
const lines = (): string[] => linesOf(app)

it('[app:eth-0-1-sign-reads-a-declared-name-call] reads a call both providers confirm, under the name of the Crypto that read it, with what the name holds now by the node and who checked it, and keeps the risk and the presses of the sheet it would have drawn', async () => {
  const before = lines().length
  const claim = await sheetOf('declared-claim', REGISTRY, claimData('alice'))
  expect(claim.headline).toBe('Register alice.demo')
  expect(rowOf(claim, 'Name')).toBe('alice.demo')
  expect(rowOf(claim, 'Holder now')).toBe(`${HELD_BY} (not verified)`)
  expect(rowOf(claim, 'Described by')).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  expect(claim.saidChips).toEqual(['This name already belongs to another address'])
  expect(claim.readBy, 'the installed Crypto reads a declared call as it reads any other, and the sheet names it').toContain(`Read by ${ethereumCryptoName()} (as it names itself)`)
  expect(claim.chips, 'no word of the reading is drawn as the browser\'s own').toEqual([])
  expect(lines().slice(before)).toEqual([`${WORDS_FROM} claim-name read, code proven, by demo`])
  const asked = rpc.calls.filter((call) => call.method === 'eth_call' && String((call.params[0] as { to?: string }).to).toLowerCase() === REGISTRY)
  expect(asked.map((call) => String((call.params[0] as { data?: string }).data))).toEqual([`0x${HOLDER_SELECTOR}${labelOf('alice').slice(2)}`])

  const record = await sheetOf('declared-record', REGISTRY, setTextData('alice', 'url', 'https://new.example'))
  expect(record.headline).toMatch(/alice\.demo/)
  expect(rowOf(record, 'Record')).toBe('url')
  expect(rowOf(record, 'Now')).toBe('"https://old.example" (not verified)')
  expect(rowOf(record, 'New')).toBe('"https://new.example"')
  expect(rowOf(record, 'Described by')).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  expect(lines().slice(before)).toEqual([`${WORDS_FROM} claim-name read, code proven, by demo`, `${WORDS_FROM} set-record read, code proven, by demo`])

  const plain = await sheetOf('declared-unlisted', UNLISTED, claimData('alice'))
  expect(plain.headline).toMatch(UNKNOWN)
  const cryptoName = ethereumCryptoName()
  expect(providerNameShown(cryptoName, []), 'the Crypto of Ethereum the build lists claims the browser\'s name, so the qualifier is the one thing this line proves').not.toBe(cryptoName)
  expect(plain.readBy, 'a call no declaration describes is read by the installed Crypto of Ethereum, named as an installed one draws its name').toContain(`Read by ${cryptoName} (as it names itself)`)
  expect([claim.risk, claim.confirm, claim.operation]).toEqual([plain.risk, plain.confirm, plain.operation])
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:eth-0-1-sign-leaves-an-unconfirmed-declared-name-call-unread] [app:eth-0-1-sign-warns-when-a-declared-contract-changed-since-its-check] draws the sheet the call has with no declaration, and says why in the log, for a declaration one provider does not list, one none lists, a contract whose code is not the checked code, and a call that sends coin', async () => {
  const before = lines().length
  const unlisted = await sheetOf('undeclared-unlisted', UNLISTED, claimData('alice'))
  expect(unlisted.headline).toMatch(UNKNOWN)
  expect(rowOf(unlisted, 'Described by')).toBeUndefined()
  expect(unlisted.saidChips).toEqual([])

  const split = await sheetOf('undeclared-split', SPLIT, claimData('alice'))
  expect(split.headline).toMatch(UNKNOWN)
  expect(rowOf(split, 'Described by')).toBeUndefined()

  const moved = await sheetOf('undeclared-moved', MOVED, claimData('alice'))
  expect(moved.headline).toMatch(UNKNOWN)
  expect(moved.saidChips[0]).toBe(CHANGED)
  expect(rowOf(moved, 'Described by')).toBeUndefined()

  const paid = await sheetOf('undeclared-paid', REGISTRY, claimData('alice'), '0xde0b6b3a7640000')
  expect(paid.headline).toMatch(UNKNOWN)
  expect(rowOf(paid, 'Described by')).toBeUndefined()

  const said = lines().slice(before)
  expect(said).toEqual([
    `${WORDS_FROM} not read: unconfirmed`,
    `${WORDS_FROM} not read: unconfirmed`,
    `${WORDS_FROM} not read: code-changed`,
    `${WORDS_FROM} not read: value-sent`
  ])
  for (const line of said) for (const secret of [REGISTRY, UNLISTED, SPLIT, MOVED, 'alice', 'demo', HELD_BY, 'old.example']) expect(line.toLowerCase()).not.toContain(secret.toLowerCase())
}, QA_TEST_TIMEOUT_MS * 4)

it('[app:eth-0-1-sign-warns-when-a-declared-contract-changed-since-its-check] reads a call to a proxy whose implementation is the one that was checked, and draws the sheet of an unknown call with the danger when the proxy now names another implementation', async () => {
  const before = lines().length
  const healthy = await sheetOf('proxy-healthy', PROXY, claimData('alice'))
  expect(healthy.headline).toBe('Register alice.proxied')
  expect(rowOf(healthy, 'Described by')).toBe(`Proxied names, checked by ${FIRST}, ${SECOND}`)
  expect(healthy.saidChips).not.toContain(CHANGED)

  const shifted = await sheetOf('proxy-shifted', SHIFTED, claimData('alice'))
  expect(shifted.headline).toMatch(UNKNOWN)
  expect(shifted.saidChips).toEqual([CHANGED])
  expect(rowOf(shifted, 'Described by')).toBeUndefined()
  expect([shifted.risk, shifted.confirm]).toEqual([healthy.risk, healthy.confirm])
  expect(lines().slice(before)).toEqual([`${WORDS_FROM} claim-name read, code proven, by proxied`, `${WORDS_FROM} not read: implementation-changed`])
  const slots = rpc.calls.filter((call) => call.method === 'eth_getStorageAt' && String(call.params[0]).toLowerCase() === SHIFTED)
  expect(slots.length).toBeGreaterThan(0)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-sign-reads-a-declared-name-call] says on the sheet of a call that points a name at an address what the name pointed at, and whether this browser published the new address for the site', async () => {
  const before = lines().length
  let key = ''
  const mine = await sheetAfter(rig(), 'declared-content-mine', CONTENT, [IPFS], async ({ site, view }) => {
    const made = await runCode(site, view, 'IPFS_0_2', [{ fn: 'keyCreate', args: ['my-site'] }])
    key = (made.steps[0] as { ok: true, value: { name: string } }).value.name
    return setContentData('alice', contenthashOf(`ipns://${key}`))
  })
  expect(mine.headline).toBe('Change where alice.demo points')
  expect(rowOf(mine, 'Name')).toBe('alice.demo')
  expect(rowOf(mine, 'Now')).toBe(`${CONTENT_HELD_ADDRESS} (not verified)`)
  expect(rowOf(mine, 'New')).toBe(`ipns://${key}`)
  expect(rowOf(mine, 'Published here')).toBe('Yes, for this site')
  expect(rowOf(mine, 'Described by')).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  expect(mine.saidChips).toEqual([])

  const foreign = await sheetAfter(rig(), 'declared-content-foreign', CONTENT, [IPFS], async () => setContentData('alice', contenthashOf(`ipns://${FOREIGN_KEY}`)))
  expect(foreign.headline).toBe('Change where alice.demo points')
  expect(rowOf(foreign, 'New')).toBe(`ipns://${FOREIGN_KEY}`)
  expect(rowOf(foreign, 'Published here')).toBeUndefined()
  expect(foreign.saidChips).toEqual(['Not published here for this site: make sure you control it'])
  expect(lines().slice(before)).toEqual([`${WORDS_FROM} set-record read, code proven, by demo`, `${WORDS_FROM} set-record read, code proven, by demo`])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-sign-draws-the-cautious-words-for-a-names-other-records] draws the cautious words for the other records of a name that a site\'s call changes, in the box of the Crypto that read the call', async () => {
  const sheet = await sheetAfter(rig(), 'declared-content-other-records', CONTENT, [IPFS], async () => setContentData('alice', contenthashOf(`ipns://${FOREIGN_KEY}`)))
  expect(sheet.payloadRows).toContain(`Other records: ${MAYBE_INHERITED_WORDS}`)
  expect(sheet.shellRows.some((row) => row.startsWith('Other records: '))).toBe(false)
}, QA_TEST_TIMEOUT_MS)

it('[app:eth-0-1-sign-reads-a-declared-name-call-by-its-namehash] draws the hash, says the browser cannot tell which name a call that gives the name only as its hash changes when the page carries no name, and still shows what the hash holds now as the browser read it', async () => {
  const before = lines().length
  const sheet = await sheetAfter(rig(), 'declared-content-by-hash', HASHED, [], async () => setContentByHashData('alice.demo', contenthashOf(`ipns://${FOREIGN_KEY}`)))
  expect(sheet.headline).toBe('Change where a name points')
  expect(rowOf(sheet, 'Node')).toBe(namehash('alice.demo'))
  expect(rowOf(sheet, 'Name')).toBeUndefined()
  expect(rowOf(sheet, 'Now')).toBe(`${CONTENT_HELD_ADDRESS} (not verified)`)
  expect(rowOf(sheet, 'New')).toBe(`ipns://${FOREIGN_KEY}`)
  expect(rowOf(sheet, 'Described by')).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  expect(sheet.saidChips).toContain('The browser cannot tell which name this changes')
  expect(lines().slice(before)).toEqual([`${WORDS_FROM} set-record read, code proven, by demo`])
}, QA_TEST_TIMEOUT_MS * 2)

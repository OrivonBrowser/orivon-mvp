// The signing sheet of a call to a contract a name-resolution integration declared, from a real page in the real shell: when every Web3
// Score provider the person uses lists the declaration's hash and the person's node shows the contract's code is the one that was checked,
// the sheet is written in the browser's words (the name, what it holds now, what it becomes, and who described the call and who checked it);
// a declaration one provider does not list, or none does, and a contract whose code is not the checked code, draw the sheet the call has
// with no declaration, and leave one line of fixed words in the log. The integration is a row of the registry; the providers are two
// installed integrations served over TLS from loopback; the chain is a JSON-RPC fixture whose code and storage the test build treats as proven.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-call-sheet.test.ts
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToHex } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, parseAbi } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { canonicalJson } from '../../src/standards/canonical-json.js'
import { dispatcher, describing, FUNCTIONS, NAMESPACE, resolverOf, SIGNATURES } from '../../src/main/integrations/tests/name-call-world.js'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { Reply, RpcCall, RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { bucketOf } from '../web3/score-provider-support.js'
import { openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'
import { providerRows, startProvider } from './score-providers-support.js'
import type { Provider } from './score-providers-support.js'

const FIRST = 'Fixture provider'
const SECOND = 'Second fixture provider'
const ORIGIN = 'https://demo-names.example'
const REGISTRY = `0x${'11'.repeat(20)}`
const UNLISTED = `0x${'22'.repeat(20)}`
const SPLIT = `0x${'44'.repeat(20)}`
const MOVED = `0x${'55'.repeat(20)}`
const HELD_BY = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
/** The block the fixture node's code and storage answers read as proven at: the fixture chain's head. */
const PROVEN_BLOCK = '256'
const WORDS_FROM = '[wallet] name call'

const labelOf = (label: string): `0x${string}` => `0x${Buffer.from(label).toString('hex').padEnd(64, '0')}`
const claimData = (label: string): string => encodeFunctionData({ abi: parseAbi(['function claim(bytes32 name)']), args: [labelOf(label)] } as never).slice(2)
const setTextData = (label: string, key: string, value: string): string => encodeFunctionData({ abi: parseAbi(['function setText(bytes32 name, string key, string value)']), args: [labelOf(label), key, value] } as never).slice(2)

const honest = dispatcher(SIGNATURES)
const rewritten = dispatcher(SIGNATURES, [0x60, 0x01])
const deployed = new Map<string, Uint8Array>([[REGISTRY, honest], [UNLISTED, honest], [SPLIT, honest], [MOVED, rewritten]])
const stringWord = (text: string): string => encodeAbiParameters([{ type: 'string' }], [text]).slice(2)
const HOLDER_SELECTOR = encodeFunctionData({ abi: parseAbi(['function holderOf(bytes32 name)']), args: [labelOf('x')] } as never).slice(2, 10)

/** What the fixture node says of the declared contracts: their code, no proxy slot, who holds a name and what a record holds. */
function declaredChain (call: RpcCall): Reply | undefined {
  const asked = call.method === 'eth_call' ? (call.params[0] as { to?: string }).to : call.params[0]
  const code = deployed.get(String(asked).toLowerCase())
  if (code === undefined) return undefined
  if (call.method === 'eth_getCode') return { result: `0x${bytesToHex(code)}` }
  if (call.method === 'eth_getStorageAt') return { result: `0x${'00'.repeat(32)}` }
  if (call.method !== 'eth_call') return undefined
  const data = String((call.params[0] as { data?: string }).data ?? '').slice(2)
  return { result: data.startsWith(HOLDER_SELECTOR) ? `0x${'00'.repeat(12)}${HELD_BY.slice(2)}` : `0x${stringWord('https://old.example')}` }
}

const contractAt = (address: string, code: Uint8Array = honest) => describing({ code }, { address })
const hashOf = (contract: unknown): string => `sha256:${createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(contract)))).digest('hex')}`
const subject = (address: string): string => `caip10:eip155:1:${address}`

const contracts = [contractAt(REGISTRY), contractAt(UNLISTED), contractAt(SPLIT), contractAt(MOVED)]
const hashes = Object.fromEntries(contracts.map((contract) => [contract.address, hashOf(contract)]))

/** The files of a provider's `operation` subject: every contract judged at level 3, and the declarations it confirms. */
function operationFiles (confirms: readonly string[]): Record<string, string> {
  const buckets = new Map<string, unknown[]>()
  for (const contract of contracts) {
    const entry = { id: subject(contract.address), name: 'A fixture name registry', evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, ...(confirms.includes(contract.address) ? { nameCalls: [hashes[contract.address]] } : {}) }
    const bucket = bucketOf(entry.id)
    buckets.set(bucket, [...(buckets.get(bucket) ?? []), entry])
  }
  return Object.fromEntries([...buckets].map(([bucket, entries]) => [`operation/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'operation', bucket, entries })]))
}

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
let first: Provider
let second: Provider
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture({ handle: declaredChain })
  const tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-name-call-sheet-')), ['127.0.0.1'])
  first = await startProvider(tls, FIRST, {}, operationFiles([REGISTRY, SPLIT, MOVED]))
  second = await startProvider(tls, SECOND, {}, operationFiles([REGISTRY, MOVED]))
  const launched = await launchShell({
    args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
    env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url, ORIVON_TEST_ETH_PROVEN_BLOCK: PROVEN_BLOCK },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      const profile = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
      for (const row of providerRows([first, second], [FIRST, SECOND])) expect(profile.install(row).ok).toBe(true)
      const declaration = resolverOf(contracts, { id: 'demo', name: 'Demo names' })
      expect(profile.install({ builtIn: false, origin: ORIGIN, declaration, declarationHash: declarationHashOf(declaration), key: NAMESPACE, installedAt: 20 }).ok).toBe(true)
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
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const transaction = (to: string, data: string, value = '0x0'): Record<string, unknown> => ({ to, data: { $hex: data }, value, nonce: 0, gas: 70_000, maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 })

/** What the sheet of the call says, read as the person sees it, and then rejected: the page is answered `denied`. */
async function sheetOf (id: string, to: string, data: string, value?: string): Promise<Awaited<ReturnType<typeof readConfirm>>> {
  const opened = await openSite(app, chrome, id, [{ code: 'ETH_0_1', groups: ['addresses', 'sign'] }])
  servers.push(opened.site)
  const pending = runCode(opened.site, opened.view, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction(to, data, value)] }], { groups: ['addresses', 'sign'] })
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect((await pending).steps).toEqual([{ ok: false, code: 'denied' }])
  return read
}

const lines = (): string[] => mainOutput(app).split('\n').filter((line) => line.includes(WORDS_FROM)).map((line) => line.slice(line.indexOf(WORDS_FROM)))
const UNKNOWN = /^Contract call \(unknown function 0x[0-9a-f]{8}\)$/
const rowOf = (read: Awaited<ReturnType<typeof readConfirm>>, label: string): string | undefined => read.shellRows.concat(read.payloadRows).find((row) => row.startsWith(`${label}: `))?.slice(label.length + 2)

it('reads a call both providers confirm in the browser\'s words, with what the name holds now by the node and who checked it, and keeps the risk and the presses of the sheet it would have drawn', async () => {
  const before = lines().length
  const claim = await sheetOf('declared-claim', REGISTRY, claimData('alice'))
  expect(claim.headline).toBe('Register alice.demo')
  expect(rowOf(claim, 'Name')).toBe('alice.demo')
  expect(rowOf(claim, 'Holder now')).toBe(`${HELD_BY} (not verified)`)
  expect(rowOf(claim, 'Described by')).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  expect(claim.chips).toEqual(['This name already belongs to another address'])
  expect(lines().slice(before)).toEqual([`${WORDS_FROM} claim-name by demo: now unproven, code proven`])
  const asked = rpc.calls.filter((call) => call.method === 'eth_call' && String((call.params[0] as { to?: string }).to).toLowerCase() === REGISTRY)
  expect(asked.map((call) => String((call.params[0] as { data?: string }).data))).toEqual([`0x${HOLDER_SELECTOR}${labelOf('alice').slice(2)}`])

  const record = await sheetOf('declared-record', REGISTRY, setTextData('alice', 'url', 'https://new.example'))
  expect(record.headline).toMatch(/alice\.demo/)
  expect(rowOf(record, 'Record')).toBe('url')
  expect(rowOf(record, 'Now')).toBe('"https://old.example" (not verified)')
  expect(rowOf(record, 'New')).toBe('"https://new.example"')
  expect(rowOf(record, 'Described by')).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  expect(lines().slice(before)).toEqual([`${WORDS_FROM} claim-name by demo: now unproven, code proven`, `${WORDS_FROM} set-record by demo: now unproven, code proven`])

  const plain = await sheetOf('declared-unlisted', UNLISTED, claimData('alice'))
  expect(plain.headline).toMatch(UNKNOWN)
  expect([claim.risk, claim.confirm, claim.operation]).toEqual([plain.risk, plain.confirm, plain.operation])
}, QA_TEST_TIMEOUT_MS * 3)

it('draws the sheet the call has with no declaration, and says why in the log, for a declaration one provider does not list, one none lists, a contract whose code is not the checked code, and a call that sends coin', async () => {
  const before = lines().length
  const unlisted = await sheetOf('undeclared-unlisted', UNLISTED, claimData('alice'))
  expect(unlisted.headline).toMatch(UNKNOWN)
  expect(rowOf(unlisted, 'Described by')).toBeUndefined()
  expect(unlisted.chips).toEqual([])

  const split = await sheetOf('undeclared-split', SPLIT, claimData('alice'))
  expect(split.headline).toMatch(UNKNOWN)
  expect(rowOf(split, 'Described by')).toBeUndefined()

  const moved = await sheetOf('undeclared-moved', MOVED, claimData('alice'))
  expect(moved.headline).toMatch(UNKNOWN)
  expect(moved.chips[0]).toBe('This contract changed since it was checked: effect unknown')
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

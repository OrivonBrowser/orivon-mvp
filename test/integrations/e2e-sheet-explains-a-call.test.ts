// What the confirmation sheet says of a call to a contract none of the wallet's own readers claimed, from a real page in the real shell:
// when the person's Web3 Score providers explain the function, the sheet frames the first one's words under its name with the values
// read from the call's data; when they name different signatures for it, or the data does not fit the function they name, the sheet is
// the plain one with a caution; a request the wallet reads itself (an approval) never gets a provider's words, and names the spender a
// provider judged. The risk label of such a call is Orivon's, derived from the providers' facts: Low and Medium take one press, High two.
// The providers are two installed integrations of the registry, served over TLS from loopback (Chromium is told to
// trust their key); the chain is a JSON-RPC fixture; the Account holds the published BIP-39 test phrase.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-sheet-explains-a-call.test.ts
import { mkdir } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeFunctionData, keccak256, parseAbi, toFunctionSelector } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirmOnce, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { Reply, RpcCall, RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { prepareWindow } from '../support/qa-visual.js'
import { selfSigned } from '../support/self-signed.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { bucketOf } from '../web3/score-provider-support.js'
import { openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'
import { seedProviders, startProvider } from './score-providers-support.js'
import type { Provider } from './score-providers-support.js'

const FIRST = 'Fixture provider'
const SECOND = 'Second fixture provider'
const SIGNER = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const REGISTRAR = '0x7777777777777777777777777777777777777777'
const SPLIT = '0x8888888888888888888888888888888888888888'
const BROKEN = '0x9999999999999999999999999999999999999999'
const CALM = '0x5555555555555555555555555555555555555555'
const TOKEN = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const SPENDER = '0x3333333333333333333333333333333333333333'
const RESOLVER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const SECRET = `0x8c1f${'00'.repeat(28)}02de`
const SIGNATURE = 'register(string,address,address,bytes32)'
const SELECTOR = toFunctionSelector(SIGNATURE)
const NOTE = 'Takes the price from the allowance you gave.'
const COMMIT_SIGNATURE = 'commit(bytes32)'
const COMMIT_DATA = `${toFunctionSelector(COMMIT_SIGNATURE).slice(2)}${'ab'.repeat(32)}`

/** A contract's address, or an identifier a provider files a copy under, as the subject of an entry. */
const subject = (id: string): string => id.startsWith('evmcode:') ? id : `caip10:eip155:1:${id}`
const word = (value: string): string => value.replace(/^0x/, '').padStart(64, '0')
const approve = (spender: string, amount: bigint): string => `095ea7b3${word(spender)}${word(amount.toString(16))}`

/**
 * A per-person copy of a contract: a minimal proxy of a delegate with 32 bytes of the copy's own data after it, whose ERC-1967 slot names the
 * implementation. Providers file it under the hash of the proxy's 45 bytes and that implementation, and no provider has an entry for its address.
 */
const CLONE = '0x6666666666666666666666666666666666666666'
const DELEGATE = '8e77da0dab32efcc1c75e0bd0e17680ebe0b1414'
const PROXY = `0x363d3d373d3d3d363d73${DELEGATE}5af43d82803e903d91602b57fd5bf3`
const CLONE_CODE = `${PROXY}${'ab'.repeat(32)}`
const IMPLEMENTATION = '0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72'
const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
const PROXY_HASH = '0xff57f28f656c69868fdeb4be6c6384dcab4ca2063756ff519b823536d862b82b'
const CODE_ID = `evmcode:eip155:1:${PROXY_HASH}:${IMPLEMENTATION}`
/** The block the fixture node's code and storage answers read as proven at: the fixture chain's head. */
const PROVEN_BLOCK = '256'
const PROVEN_BLOCK_ENV = 'ORIVON_TEST_ETH_PROVEN_BLOCK'

/** What the fixture node says of the copy: its code, and the implementation its slot names. */
function cloneChain (call: RpcCall): Reply | undefined {
  if (String(call.params[0]).toLowerCase() !== CLONE) return undefined
  if (call.method === 'eth_getCode') return { result: CLONE_CODE }
  if (call.method === 'eth_getStorageAt' && call.params[1] === IMPLEMENTATION_SLOT) return { result: `0x${IMPLEMENTATION.slice(2).padStart(64, '0')}` }
  return undefined
}

/** A name in the DNS wire form a contract keeps in a `bytes`: each label after its length, then a zero byte. */
const wire = (name: string): string => `0x${[...name.split('.').flatMap((label) => [label.length.toString(16).padStart(2, '0'), Buffer.from(label).toString('hex')]), '00'].join('')}`
const setAddressData = (name: string): string => encodeFunctionData({ abi: parseAbi(['function setAddress(bytes name, address to)']), args: [wire(name), RESOLVER] } as never).slice(2)
const setTextData = (name: string, key: string, value: string): string => encodeFunctionData({ abi: parseAbi(['function setText(bytes name, string key, string value)']), args: [wire(name), key, value] } as never).slice(2)
const multicallData = (...items: string[]): string => encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), args: [items.map((item) => `0x${item}`)] } as never).slice(2)
const registerData = encodeFunctionData({ abi: parseAbi([`function ${SIGNATURE}`]), args: ['qaregister', SIGNER, RESOLVER, SECRET] } as never).slice(2)

interface Explains {
  readonly selector: string
  readonly signature: string
  readonly params: readonly string[]
  readonly does: string
  readonly note?: string
  readonly movesValue: boolean
  readonly grantsPower: boolean
  readonly calls?: string
  readonly show?: Readonly<Record<string, 'dns-name'>>
}
const explains = (signature: string, params: readonly string[], does: string, over: Partial<Explains> = {}): Explains => ({ selector: toFunctionSelector(signature), signature, params, does, movesValue: false, grantsPower: false, ...over })

interface Judged { readonly id: string, readonly name: string, readonly level: number, readonly functions?: readonly Explains[] }

/** The files of a provider's `operation` subject for the contracts it judged: entries that share a bucket share its file. */
function operationFiles (judged: readonly Judged[]): Record<string, string> {
  const buckets = new Map<string, unknown[]>()
  for (const each of judged) {
    const entry = { id: subject(each.id), name: each.name, evaluated: '2026-10-03', trustlessity: { level: each.level, privacy: false }, ...(each.functions === undefined ? {} : { functions: each.functions }) }
    const bucket = bucketOf(entry.id)
    buckets.set(bucket, [...(buckets.get(bucket) ?? []), entry])
  }
  return Object.fromEntries([...buckets].map(([bucket, entries]) => [`operation/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'operation', bucket, entries })]))
}

const REGISTER = explains(SIGNATURE, ['label', 'owner', 'resolver', 'secret'], 'Buy {label}.v1.example.eth for good for {owner}, paying its fixed price', { note: NOTE, movesValue: true })
const APPROVE = explains('approve(address,uint256)', ['spender', 'amount'], 'Lets {spender} spend your tokens')
const COMMIT = explains(COMMIT_SIGNATURE, ['commitment'], 'Reserves a name for you before it is paid for')
const MULTICALL = explains('multicall(bytes[])', ['data'], 'Runs several calls in one', { calls: 'data' })
const SET_ADDRESS = explains('setAddress(bytes,address)', ['name', 'to'], 'Points {name} at {to}', { show: { name: 'dns-name' } })
const SET_TEXT = explains('setText(bytes,string,string)', ['name', 'key', 'value'], 'Sets {key} of {name} to {value}', { show: { name: 'dns-name' } })

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
let tls: ReturnType<typeof selfSigned>
let first: Provider
let second: Provider
const servers: AppServer[] = []

/**
 * A launch of the shell on the two providers and the fixture chain. The fixture node's answers about a contract's code and storage read as proven at the block the launch names, and as
 * unproven when `proven` is false: the node's list is read when the shell starts, so a launch without the block is how a suite sees what the sheet says of a copy nothing proved.
 */
async function launchOn (proven: boolean): ReturnType<typeof launchShell> {
  return await launchShell({
    args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
    env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url, ...(proven ? { [PROVEN_BLOCK_ENV]: PROVEN_BLOCK } : {}) },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      seedProviders(dir, [first, second], [FIRST, SECOND])
    }
  })
}

beforeAll(async () => {
  rpc = await startEthRpcFixture({ handle: cloneChain })
  tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-sheet-explains-')), ['127.0.0.1'])
  first = await startProvider(tls, FIRST, {}, operationFiles([
    { id: REGISTRAR, name: 'A fixture registrar', level: 3, functions: [REGISTER] },
    { id: SPLIT, name: 'A fixture registrar', level: 3, functions: [REGISTER] },
    { id: BROKEN, name: 'A fixture registrar', level: 3, functions: [REGISTER] },
    { id: CALM, name: 'A fixture registrar', level: 3, functions: [COMMIT] },
    { id: TOKEN, name: 'A fixture token', level: 3, functions: [APPROVE] },
    { id: SPENDER, name: 'A fixture exchange', level: 3 },
    { id: CODE_ID, name: 'A fixture copy', level: 3, functions: [COMMIT, MULTICALL, SET_ADDRESS, SET_TEXT] }
  ]))
  second = await startProvider(tls, SECOND, {}, operationFiles([
    { id: REGISTRAR, name: 'A registrar', level: 3, functions: [{ ...explains(SIGNATURE, REGISTER.params, 'Register {label} for {owner}'), grantsPower: true }] },
    { id: SPLIT, name: 'A registrar', level: 3, functions: [{ ...REGISTER, signature: 'register(string,address,address,bytes31)' }] },
    { id: BROKEN, name: 'A registrar', level: 3, functions: [REGISTER] },
    { id: CALM, name: 'A registrar', level: 3, functions: [{ ...COMMIT, does: 'Holds a place for a name' }] },
    { id: TOKEN, name: 'A token', level: 3, functions: [APPROVE] },
    { id: CODE_ID, name: 'A copy', level: 3, functions: [{ ...COMMIT, does: 'Holds a place for a name' }, { ...MULTICALL, does: 'Several calls at once' }, { ...SET_ADDRESS, does: 'Sets the address of {name} to {to}' }, SET_TEXT] }
  ]))
  const launched = await launchOn(true)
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

type Sheet = Awaited<ReturnType<typeof readConfirm>>

const transaction = (to: string, data: string): Record<string, unknown> => ({ to, data: { $hex: data }, value: '0x0', nonce: 0, gas: 70_000, maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 })

/**
 * What the sheet of the call says, read as the person sees it. The sheet is then rejected, which the page is answered as `denied`; with
 * `confirm`, it is pressed once instead, which a sheet that asks for one press answers with the signature.
 */
async function sheetOf (id: string, to: string, data: string, answer: 'reject' | 'confirm' = 'reject'): Promise<Sheet> {
  const opened = await openSite(app, chrome, id, [{ code: 'ETH_0_1', groups: ['addresses', 'sign'] }])
  servers.push(opened.site)
  const pending = runCode(opened.site, opened.view, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction(to, data)] }], { groups: ['addresses', 'sign'] })
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  if (answer === 'confirm') await pressConfirmOnce(sheet)
  else await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  const { steps } = await pending
  if (answer === 'confirm') expect(steps).toMatchObject([{ ok: true }])
  else expect(steps).toEqual([{ ok: false, code: 'denied' }])
  return read
}

const BY_CODE = '[sheet-words] rated by its code'
/** The lines the signing sheet leaves in the log, without the name of the Crypto that read the request. */
const wordsLines = (): string[] => mainOutput(app).split('\n').filter((line) => line.includes('[sheet-words]')).map((line) => line.slice(line.indexOf('[sheet-words]')).replace('[sheet-words] Orivon Ethereum: ', '[sheet-words] '))

it('[app:eth-0-1-sign-explains-a-contract-call] frames what the first provider that explains the function says it does, with the values read from the data and the signer marked, and keeps the sentence in a tight window', async () => {
  const before = wordsLines().length
  const roomy = await sheetOf('explained-call', REGISTRAR, registerData)
  expect(roomy.headline).toBe('Contract call to 0x7777...7777')
  expect(roomy.explain).toMatchObject({
    caption: `${FIRST} explains`,
    signature: 'register(label, owner, resolver, secret)',
    does: 'Buy qaregister.v1.example.eth for good for 0x9858...da94 (you), paying its fixed price',
    values: ['qaregister', '0x9858...da94 (you)'],
    params: ['label: qaregister', 'owner: 0x9858...da94 (you)', 'resolver: 0x7099...79C8', 'secret: 0x8c1f...02de'],
    tags: ['Moves value', 'Grants power'],
    shown: true,
    folded: []
  })
  // The provider's note is on the sheet once, under its label: in the block where the Account draws its panel, else in the Details list.
  expect([roomy.explain?.note ?? '', ...roomy.details].filter((text) => text.startsWith(`What ${FIRST} says`) && text.endsWith(NOTE)), JSON.stringify(roomy.details)).toHaveLength(1)
  expect(roomy.shellRows.concat(roomy.payloadRows).some((row) => row.startsWith('Data:'))).toBe(false)
  expect(roomy.saidChips).toEqual([])
  expect(wordsLines().slice(before)).toEqual([`[sheet-words] explained by ${FIRST}; risk medium by flag`])

  try {
    await prepareWindow(app, { width: 500, height: 400 })
    const tight = await sheetOf('explained-call-tight', REGISTRAR, registerData)
    expect(tight.explain).toMatchObject({ caption: `${FIRST} explains`, does: roomy.explain?.does, shown: false })
    expect(tight.explain?.folded).toEqual(['label: qaregister', 'owner: 0x9858...da94 (you)', 'resolver: 0x7099...79C8', 'secret: 0x8c1f...02de'])
  } finally {
    await prepareWindow(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-sign-says-when-providers-cannot-explain-a-call] shows the plain sheet with a caution when the providers name different signatures for the function, or the data does not fit the one they name', async () => {
  const before = wordsLines().length
  const split = await sheetOf('providers-disagree', SPLIT, registerData)
  expect(split.explain).toBeNull()
  expect(split.headline).toBe(`Contract call (unknown function ${SELECTOR})`)
  expect(split.saidChips).toEqual(['Your Web3 Score providers disagree on what this function is'])

  const short = await sheetOf('data-does-not-fit', BROKEN, registerData.slice(0, registerData.length - 16))
  expect(short.explain).toBeNull()
  expect(short.headline).toBe(`Contract call (unknown function ${SELECTOR})`)
  expect(short.saidChips).toEqual([`The data does not fit the function ${FIRST} names`])

  const said = wordsLines().slice(before)
  expect(said).toHaveLength(2)
  expect(said[0]).toBe('[sheet-words] not explained: disagree; risk high by disagree')
  expect(said[1]).toMatch(/^\[sheet-words\] not explained: no-fit \([a-z-]+\); risk high by no-fit$/)
  for (const line of said) for (const secret of [REGISTRAR, SPLIT, BROKEN, SIGNER, 'qaregister', SELECTOR, SIGNATURE]) expect(line.toLowerCase()).not.toContain(secret.toLowerCase())
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-sign-labels-an-explained-call-by-its-providers-facts] sets the risk of an explained call from what every provider says, takes one press for Low and Medium and two for High, and keeps the risk of a request the wallet reads itself', async () => {
  const before = wordsLines().length
  const calm = await sheetOf('calm-call', CALM, COMMIT_DATA, 'confirm')
  expect(calm.explain).toMatchObject({ caption: `${FIRST} explains`, tags: [] })
  expect([calm.risk, calm.confirm]).toEqual(['Low risk', 'Sign'])

  const flagged = await sheetOf('flagged-call', REGISTRAR, registerData)
  expect([flagged.risk, flagged.confirm]).toEqual(['Medium risk', 'Sign'])

  const split = await sheetOf('disagreeing-call', SPLIT, registerData)
  expect([split.risk, split.confirm]).toEqual(['High risk', 'Sign (press twice)'])

  const approval = await sheetOf('approval-risk', TOKEN, approve(SPENDER, 1_000_000n))
  expect(approval.explain).toBeNull()
  expect([approval.risk, approval.confirm]).toEqual(['High risk', 'Sign (press twice)'])

  expect(wordsLines().slice(before)).toEqual([
    `[sheet-words] explained by ${FIRST}; risk low by agreed`,
    `[sheet-words] explained by ${FIRST}; risk medium by flag`,
    '[sheet-words] not explained: disagree; risk high by disagree'
  ])
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:eth-0-1-sign-names-the-spender-a-provider-judged] never draws a provider\'s words for an approval, which the wallet reads itself, and names the spender the provider judged beside its address', async () => {
  const before = wordsLines().length
  const named = await sheetOf('approval-named', TOKEN, approve(SPENDER, 1_000_000n))
  expect(named.explain).toBeNull()
  expect(named.headline).toMatch(/spend/i)
  expect(named.shellRows.concat(named.payloadRows).find((row) => row.startsWith('Spender: '))).toBe(`Spender: ${SPENDER}, A fixture exchange per ${FIRST}`)
  expect(wordsLines().slice(before)).toEqual([])

  const unjudged = await sheetOf('approval-unjudged', TOKEN, approve('0x4444444444444444444444444444444444444444', 5n))
  expect(unjudged.explain).toBeNull()
  expect(unjudged.shellRows.concat(unjudged.payloadRows).find((row) => row.startsWith('Spender: '))).toBe('Spender: 0x4444444444444444444444444444444444444444')
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-sign-rates-a-copy-by-its-code] explains a call to a per-person copy through the entry a provider files under the hash of its code and its implementation, when the light client proved both, and reads not rated when it did not', async () => {
  expect(keccak256(PROXY as `0x${string}`)).toBe(PROXY_HASH)
  const before = wordsLines().length
  const copy = await sheetOf('copy-by-code', CLONE, COMMIT_DATA, 'confirm')
  expect(copy.operation).toBe(`Operation L3 (${FIRST})`)
  expect(copy.explain).toMatchObject({ caption: `${FIRST} explains`, does: 'Reserves a name for you before it is paid for', tags: [] })
  expect([copy.risk, copy.confirm]).toEqual(['Low risk', 'Sign'])
  expect(wordsLines().slice(before)).toEqual([`[sheet-words] explained by ${FIRST}; risk low by agreed`, BY_CODE])
  expect(first.asked).toContain(`/score/operation/${bucketOf(CODE_ID)}.json`)

  const calls = rpc.calls.filter((call) => String(call.params[0]).toLowerCase() === CLONE).map((call) => call.method)
  expect(calls).toEqual(expect.arrayContaining(['eth_getCode', 'eth_getStorageAt']))

  // The nodes of a launch are read when the shell starts, so the same copy asked of a launch that names no proven block is what a light client that proved nothing leaves.
  const proven = { app, chrome }
  const unproven = await launchOn(false)
  app = unproven.app
  chrome = unproven.chrome
  try {
    await stubNativeDialogs(app)
    expect(await verifierListening(app)).toBe(true)
    const off = await sheetOf('copy-not-proven', CLONE, COMMIT_DATA)
    expect(off.operation).toContain('not rated')
    expect(off.explain).toBeNull()
    expect([off.risk, off.confirm]).toEqual(['High risk', 'Sign (press twice)'])
    expect(wordsLines()).toEqual(['[sheet-words] not explained: none; risk high by not-judged', '[sheet-words] no code id: not-proven'])
  } finally {
    await closeElectron(app).catch(() => {})
    app = proven.app
    chrome = proven.chrome
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:eth-0-1-sign-explains-the-calls-a-multicall-makes] draws the sentence of each call a multicall makes in the frame of the provider that explains it, with the names those calls show, and leaves no words for a call no provider explains', async () => {
  const before = wordsLines().length
  const items = [setAddressData('alice.v1.example.eth'), setTextData('alice.v1.example.eth', 'url', 'https://alice.example')]
  const multi = await sheetOf('multicall-explained', CLONE, multicallData(...items), 'confirm')
  expect(multi.headline).toBe('Contract call to 0x6666...6666')
  expect(multi.explain).toMatchObject({
    caption: `${FIRST} explains`,
    signature: 'multicall(data)',
    does: 'Runs several calls in one',
    params: ['data: 2 items'],
    items: ['Points alice.v1.example.eth at 0x7099...79C8', 'Sets url of alice.v1.example.eth to https://alice.example'],
    itemsMore: '',
    tags: []
  })
  expect(multi.explain?.values).toEqual(['alice.v1.example.eth', '0x7099...79C8', 'url', 'alice.v1.example.eth', 'https://alice.example'])
  expect([multi.risk, multi.confirm]).toEqual(['Low risk', 'Sign'])

  const many = await sheetOf('multicall-many', CLONE, multicallData(...Array.from({ length: 5 }, (_, at) => setAddressData(`n${at.toString()}.example.eth`))))
  expect(many.explain?.items).toHaveLength(3)
  expect(many.explain?.itemsMore).toBe('and 2 more')
  expect(many.explain?.params).toEqual(['data: 5 items'])

  const stranger = await sheetOf('multicall-unexplained-item', CLONE, multicallData(items[0] as string, `12345678${'00'.repeat(32)}`))
  expect(stranger.explain).toBeNull()
  expect(stranger.headline).toBe(`Contract call (unknown function ${toFunctionSelector('multicall(bytes[])')})`)
  expect(stranger.saidChips).toEqual([`The data does not fit the function ${FIRST} names`])
  expect([stranger.risk, stranger.confirm]).toEqual(['High risk', 'Sign (press twice)'])

  const nameless = await sheetOf('multicall-broken-name', CLONE, multicallData(encodeFunctionData({ abi: parseAbi(['function setAddress(bytes name, address to)']), args: ['0x05616c696365', RESOLVER] } as never).slice(2)))
  expect(nameless.explain).toBeNull()
  expect([nameless.risk, nameless.confirm]).toEqual(['High risk', 'Sign (press twice)'])

  const said = wordsLines().slice(before)
  expect(said).toEqual([
    `[sheet-words] explained by ${FIRST}; 2 items; risk low by agreed`, BY_CODE,
    `[sheet-words] explained by ${FIRST}; 5 items; risk low by agreed`, BY_CODE,
    '[sheet-words] not explained: no-fit (item-unexplained); risk high by no-fit', BY_CODE,
    '[sheet-words] not explained: no-fit (dns-name); risk high by no-fit', BY_CODE
  ])
  for (const line of said) for (const secret of [CLONE, SIGNER, 'alice', 'example.eth', RESOLVER, setAddressData('alice.v1.example.eth').slice(0, 8)]) expect(line.toLowerCase()).not.toContain(secret.toLowerCase())
}, QA_TEST_TIMEOUT_MS * 5)

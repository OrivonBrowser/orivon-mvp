// What the confirmation sheet says of a call to a contract none of the wallet's own readers claimed, from a real page in the real shell:
// when the person's Web3 Score providers explain the function, the sheet frames the first one's words under its name with the values
// read from the call's data; when they name different signatures for it, or the data does not fit the function they name, the sheet is
// the plain one with a caution; a request the wallet reads itself (an approval) never gets a provider's words, and names the spender a
// provider judged. The risk label of such a call is Orivon's, derived from the providers' facts: Low and Medium take one press, High two.
// The providers are two installed integrations of the registry, served over TLS from loopback (Chromium is told to
// trust their key); the chain is a JSON-RPC fixture; the Account holds the published BIP-39 test phrase.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-sheet-explains-a-call.test.ts
import { mkdir } from 'node:fs/promises'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeFunctionData, parseAbi, toFunctionSelector } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirmOnce, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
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

const subject = (address: string): string => `caip10:eip155:1:${address}`
const word = (value: string): string => value.replace(/^0x/, '').padStart(64, '0')
const approve = (spender: string, amount: bigint): string => `095ea7b3${word(spender)}${word(amount.toString(16))}`
const registerData = encodeFunctionData({ abi: parseAbi([`function ${SIGNATURE}`]), args: ['qaregister', SIGNER, RESOLVER, SECRET] } as never).slice(2)

interface Explains { readonly selector: string, readonly signature: string, readonly params: readonly string[], readonly does: string, readonly note?: string, readonly movesValue: boolean, readonly grantsPower: boolean }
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

let app: ElectronApplication
let chrome: Page
let rpc: RunningEthRpcFixture
let first: Provider
let second: Provider
const servers: AppServer[] = []

beforeAll(async () => {
  rpc = await startEthRpcFixture()
  const tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-sheet-explains-')), ['127.0.0.1'])
  first = await startProvider(tls, FIRST, {}, operationFiles([
    { id: REGISTRAR, name: 'A fixture registrar', level: 3, functions: [REGISTER] },
    { id: SPLIT, name: 'A fixture registrar', level: 3, functions: [REGISTER] },
    { id: BROKEN, name: 'A fixture registrar', level: 3, functions: [REGISTER] },
    { id: CALM, name: 'A fixture registrar', level: 3, functions: [COMMIT] },
    { id: TOKEN, name: 'A fixture token', level: 3, functions: [APPROVE] },
    { id: SPENDER, name: 'A fixture exchange', level: 3 }
  ]))
  second = await startProvider(tls, SECOND, {}, operationFiles([
    { id: REGISTRAR, name: 'A registrar', level: 3, functions: [{ ...explains(SIGNATURE, REGISTER.params, 'Register {label} for {owner}'), grantsPower: true }] },
    { id: SPLIT, name: 'A registrar', level: 3, functions: [{ ...REGISTER, signature: 'register(string,address,address,bytes31)' }] },
    { id: BROKEN, name: 'A registrar', level: 3, functions: [REGISTER] },
    { id: CALM, name: 'A registrar', level: 3, functions: [{ ...COMMIT, does: 'Holds a place for a name' }] },
    { id: TOKEN, name: 'A token', level: 3, functions: [APPROVE] }
  ]))
  const launched = await launchShell({
    args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
    env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: rpc.url },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      seedProviders(dir, [first, second], [FIRST, SECOND])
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

const wordsLines = (): string[] => mainOutput(app).split('\n').filter((line) => line.includes('[sheet-words]')).map((line) => line.slice(line.indexOf('[sheet-words]')))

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
  expect(roomy.details).toContain(`What ${FIRST} says: ${NOTE}`)
  expect(roomy.shellRows.concat(roomy.payloadRows).some((row) => row.startsWith('Data:'))).toBe(false)
  expect(roomy.chips).toEqual([])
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
  expect(split.chips).toEqual(['Your Web3 Score providers disagree on what this function is'])

  const short = await sheetOf('data-does-not-fit', BROKEN, registerData.slice(0, registerData.length - 16))
  expect(short.explain).toBeNull()
  expect(short.headline).toBe(`Contract call (unknown function ${SELECTOR})`)
  expect(short.chips).toEqual([`The data does not fit the function ${FIRST} names`])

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

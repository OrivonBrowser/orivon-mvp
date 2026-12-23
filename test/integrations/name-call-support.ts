// What the specs of a signing sheet for a name system's calls share: the calldata of a call, a node that answers about the contracts a
// resolver declares (their code, their implementation slot, who holds a name and what a record holds), and the `operation` files of a
// Web3 Score provider that rates those contracts and confirms some declarations of them, and the sheet a page's call draws, read as the person sees it.
import { createHash } from 'node:crypto'
import { bytesToHex } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, namehash, parseAbi } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { writeContenthash } from '../../src/standards/record-writing.js'
import { canonicalJson } from '../../src/standards/canonical-json.js'
import { confirmGone, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import type { ConfirmText } from '../support/confirm-support.js'
import type { Reply, RpcCall } from '../support/eth-rpc-fixture.js'
import { mainOutput } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { bucketOf } from '../web3/score-provider-support.js'
import { openSite, runCode, useAnswersOnce } from './code-support.js'
import type { AppServer } from './code-support.js'
import type { Provider } from './score-providers-support.js'

/** The ERC-1967 implementation slot: keccak-256("eip1967.proxy.implementation") minus one. */
const ERC1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'

/** The address the fixture node says holds every name. */
export const HELD_BY = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
/** The block the fixture node's code and storage answers read as proven at: the fixture chain's head. */
export const PROVEN_BLOCK = '256'

export const labelOf = (label: string): `0x${string}` => `0x${Buffer.from(label).toString('hex').padEnd(64, '0')}`
export const claimData = (label: string): string => encodeFunctionData({ abi: parseAbi(['function claim(bytes32 name)']), args: [labelOf(label)] } as never).slice(2)
export const setTextData = (label: string, key: string, value: string): string => encodeFunctionData({ abi: parseAbi(['function setText(bytes32 name, string key, string value)']), args: [labelOf(label), key, value] } as never).slice(2)
export const HOLDER_SELECTOR = encodeFunctionData({ abi: parseAbi(['function holderOf(bytes32 name)']), args: [labelOf('x')] } as never).slice(2, 10)
export const CONTENT_SELECTOR = encodeFunctionData({ abi: parseAbi(['function contentOf(bytes32 name)']), args: [labelOf('x')] } as never).slice(2, 10)
/** The address the fixture node says every name points at before a change: a folder (the example of EIP-1577), and the contenthash that spells it. */
const held = writeContenthash('ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4', ['ipfs', 'bzz'])
if (!held.ok) throw new Error('the held address is not a contenthash')
export const CONTENT_HELD_ADDRESS = held.address
const CONTENT_HELD = `0x${bytesToHex(held.bytes)}` as const
/** The contenthash of an address, as a call to the declared contract carries it. */
export const contenthashOf = (address: string): string => {
  const encoded = writeContenthash(address, ['ipfs', 'bzz'])
  if (!encoded.ok) throw new Error(`not an address: ${address}`)
  return `0x${bytesToHex(encoded.bytes)}`
}
export const setContentData = (label: string, contenthash: string): string => encodeFunctionData({ abi: parseAbi(['function setContent(bytes32 name, bytes hash)']), args: [labelOf(label), contenthash] } as never).slice(2)
/** The call of `setContent` for a contract whose declaration reads the name as its hash. */
export const setContentByHashData = (name: string, contenthash: string): string => encodeFunctionData({ abi: parseAbi(['function setContent(bytes32 node, bytes hash)']), args: [namehash(name), contenthash] } as never).slice(2)
const stringWord = (text: string): string => encodeAbiParameters([{ type: 'string' }], [text]).slice(2)

/** What one address holds on the fixture chain: its code, and the address its implementation slot names, none for a plain contract. */
export interface Held {
  readonly code: Uint8Array
  readonly implementation?: string
}

/** What the fixture node says of the contracts in `deployed`, by lower-case address: the answers to a read of code, of the implementation slot and of the two views. */
export function declaredChain (deployed: ReadonlyMap<string, Held>): (call: RpcCall) => Reply | undefined {
  return (call) => {
    const asked = call.method === 'eth_call' ? (call.params[0] as { to?: string }).to : call.params[0]
    const held = deployed.get(String(asked).toLowerCase())
    if (held === undefined) return undefined
    if (call.method === 'eth_getCode') return { result: `0x${bytesToHex(held.code)}` }
    if (call.method === 'eth_getStorageAt') {
      const named = String(call.params[1]).toLowerCase() === ERC1967_IMPLEMENTATION_SLOT && held.implementation !== undefined
      return { result: `0x${named ? `${'00'.repeat(12)}${held.implementation!.slice(2)}` : '00'.repeat(32)}` }
    }
    if (call.method !== 'eth_call') return undefined
    const data = String((call.params[0] as { data?: string }).data ?? '').slice(2)
    if (data.startsWith(CONTENT_SELECTOR)) return { result: encodeAbiParameters([{ type: 'bytes' }], [CONTENT_HELD]) }
    return { result: data.startsWith(HOLDER_SELECTOR) ? `0x${'00'.repeat(12)}${HELD_BY.slice(2)}` : `0x${stringWord('https://old.example')}` }
  }
}

/** What a provider lists to confirm a declaration: `sha256:` and the digest of the canonical JSON of the contract's entry, computed here and not by the browser's own function. */
export const hashOf = (contract: unknown): string => `sha256:${createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(contract)))).digest('hex')}`
export const subject = (address: string): string => `caip10:eip155:1:${address}`

/** The files of a provider's `operation` subject: each contract of `rated` judged at level 3, and the declaration hash `confirmed` names for its address, when it names one. */
export function operationFiles (rated: readonly string[], confirmed: Readonly<Record<string, string>>): Record<string, string> {
  const buckets = new Map<string, unknown[]>()
  for (const address of rated) {
    const entry = { id: subject(address), name: 'A fixture name registry', evaluated: '2026-10-03', trustlessity: { level: 3, privacy: false }, ...(confirmed[address] === undefined ? {} : { nameCalls: [confirmed[address]] }) }
    const bucket = bucketOf(entry.id)
    buckets.set(bucket, [...(buckets.get(bucket) ?? []), entry])
  }
  return Object.fromEntries([...buckets].map(([bucket, entries]) => [`operation/${bucket}.json`, JSON.stringify({ standard: 'orivon-web3-score/1', subject: 'operation', bucket, entries })]))
}

/** The line the sign flow writes to the log for each sheet it reads, and the head of a line that says why it did not. */
export const WORDS_FROM = 'name call'
export const UNKNOWN = /^Contract call \(unknown function 0x[0-9a-f]{8}\)$/
/** The danger the sheet of a call to a declared contract whose code or implementation is not what was checked carries. */
export const CHANGED = 'This contract changed since it was checked: effect unknown'

const transaction = (to: string, data: string, value = '0x0'): Record<string, unknown> => ({ to, data: { $hex: data }, value, nonce: 0, gas: 70_000, maxFeePerGas: '0x77359400', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 })

export interface CallSheet extends ConfirmText {
  /** The chips the sheet draws as a danger. */
  readonly dangers: string[]
}

/** The shell a call is made in: a fresh page for every call, and the servers of those pages, for the spec to close. */
export interface SheetRig {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly servers: AppServer[]
  /**
   * The Web3 Score providers the person uses. Given, a call is first made once with a function no declaration names, from the same page, and the sheet
   * waits until each provider has been asked about the contract: a rating waits a bounded time for a provider it has not asked yet for the app's origin,
   * and a busy machine can use that time up before the first answer, which reads as a contract nobody rated.
   */
  readonly providers?: ReadonlyArray<Pick<Provider, 'asked'>>
}

/** A call whose first four bytes no declaration names, so the sheet it draws is the unread one and nothing is written to the log about a name call. */
const UNDECLARED_CALL = `deadbeef${'00'.repeat(32)}`

/** One call from a page, the sheet it draws read as the person sees it, and then rejected: the page is answered `denied`. */
async function drawn (app: ElectronApplication, opened: { readonly site: AppServer, readonly view: Page }, to: string, data: string, value?: string): Promise<CallSheet> {
  const pending = runCode(opened.site, opened.view, 'ETH_0_1', [{ fn: 'signTransaction', args: [transaction(to, data, value)] }], { groups: ['addresses', 'sign'] })
  const sheet = await waitConfirm(app).catch(async (error: unknown) => {
    // A call that ended before any sheet was drawn says how it ended.
    const ended = await Promise.race([pending.then((run) => JSON.stringify(run.steps), (failure: unknown) => String(failure)), new Promise<string>((resolve) => { setTimeout(() => { resolve('still waiting') }, 500) })])
    throw new Error(`no sheet was drawn for the call (it is ${ended})`, { cause: error })
  })
  const read = await readConfirm(sheet)
  const dangers = await sheet.evaluate(() => Array.from(document.querySelectorAll('.cs-chip.danger'), (chip) => (chip.textContent ?? '').trim()))
  await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect((await pending).steps).toEqual([{ ok: false, code: 'denied' }])
  return { ...read, dangers }
}

/** Asks for `ETH_0_1` once: a page that asks while the browser reads its Accounts' first lists waits for that read and is given its handle, so the first call of a spec is no `null`. */
async function walletAnswers (opened: { readonly site: AppServer, readonly view: Page }, groups: readonly string[]): Promise<void> {
  expect(await useAnswersOnce(opened.site, opened.view, 'ETH_0_1', groups), 'the wallet answers ETH_0_1').toBe(true)
}

/** The file of a provider's `operation` subject that answers for `contract`. */
const operationPath = (contract: string): string => `/score/operation/${bucketOf(subject(contract))}.json`

/** Waits until every provider has been asked about `contract`, after a call to it of a function no declaration names: see `SheetRig.providers`. */
async function warmed (app: ElectronApplication, opened: { readonly site: AppServer, readonly view: Page }, providers: NonNullable<SheetRig['providers']>, contract: string): Promise<void> {
  const path = operationPath(contract)
  const times = (provider: Pick<Provider, 'asked'>): number => provider.asked.filter((asked) => asked === path).length
  const seen = providers.map(times)
  await drawn(app, opened, contract, UNDECLARED_CALL)
  expect(await waitFor(() => providers.every((provider, at) => times(provider) > seen[at]!), 20_000), 'every provider was asked about the contract').toBe(true)
}

/** What the sheet of the call says, read as the person sees it, and then rejected: the page is answered `denied`. */
export async function sheetOf (rig: SheetRig, id: string, to: string, data: string, value?: string): Promise<CallSheet> {
  return await sheetAfter(rig, id, to, [], async () => data, value)
}

/** The page a sheet is drawn from, and the site that serves it. */
export interface OpenedSite {
  readonly site: AppServer
  readonly view: Page
}

/**
 * `sheetOf` for a call whose data a page has to make first (a key it created, say): the site is granted `grants` besides `ETH_0_1`, and `make` is given the page and answers the call data.
 */
export async function sheetAfter ({ app, chrome, servers, providers }: SheetRig, id: string, to: string, grants: ReadonlyArray<{ readonly code: string, readonly groups: readonly string[] }>, make: (opened: OpenedSite) => Promise<string>, value?: string): Promise<CallSheet> {
  const opened = await openSite(app, chrome, id, [{ code: 'ETH_0_1', groups: ['addresses', 'sign'] }, ...grants])
  servers.push(opened.site)
  await walletAnswers(opened, ['addresses', 'sign'])
  if (providers !== undefined) await warmed(app, opened, providers, to)
  return await drawn(app, opened, to, await make(opened), value)
}

/** One transaction of a series as the site asks for it. */
export interface SeriesAsk {
  readonly to: string
  readonly data?: string
  readonly value?: string
  readonly gas?: number
}

/** One step of a series sheet, read as the person sees it. */
export interface StepSheet {
  readonly headline: string
  readonly chips: string[]
  /** The chips the step draws as a danger. */
  readonly dangers: string[]
  /** The rows the shell wrote, and the rows that came from the request, each as "label: value". */
  readonly shellRows: string[]
  readonly payloadRows: string[]
  /** The caption of the box of the step, and the flags an installed Crypto wrote, drawn in it as quoted lines. */
  readonly caption: string
  readonly said: string[]
}

export interface SeriesSheet extends ConfirmText {
  readonly steps: StepSheet[]
}

const stepsOf = async (sheet: Page): Promise<StepSheet[]> => await sheet.evaluate(() => {
  const rows = (item: Element, selector: string): string[] => Array.from(item.querySelectorAll(`${selector} dt`), (dt) => `${dt.textContent ?? ''}: ${dt.nextElementSibling?.textContent ?? ''}`)
  const texts = (item: Element, selector: string): string[] => Array.from(item.querySelectorAll(selector), (chip) => (chip.textContent ?? '').trim())
  return Array.from(document.querySelectorAll('.cs-sstep'), (item) => ({
    headline: (item.querySelector('.cs-sstep-headline')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    chips: texts(item, '.cs-chip'),
    dangers: texts(item, '.cs-chip.danger'),
    shellRows: rows(item, 'dl.cs-rows:not(.cs-payload-rows)'),
    payloadRows: rows(item, '.cs-payload-rows'),
    caption: (item.querySelector('.cs-payload-caption')?.textContent ?? '').trim(),
    said: texts(item, '.cs-said-chips li.cs-quoted')
  }))
})

/**
 * The one sheet a site's series draws, each step read as the person sees it, and then rejected: the page is answered `denied`. With providers given,
 * every contract a step calls is first asked about, as `sheetOf` does for one.
 */
export async function seriesSheetOf ({ app, chrome, servers, providers }: SheetRig, id: string, steps: readonly SeriesAsk[]): Promise<SeriesSheet> {
  const opened = await openSite(app, chrome, id, [{ code: 'ETH_0_1', groups: ['addresses', 'sign', 'series'] }])
  servers.push(opened.site)
  await walletAnswers(opened, ['addresses', 'sign', 'series'])
  if (providers !== undefined) {
    // Contracts whose rating is in one file are asked about together, so one call to each file is enough: a second would never be asked again.
    const byFile = new Map(steps.filter((step) => step.data !== undefined).map((step) => [operationPath(step.to), step.to]))
    for (const contract of byFile.values()) await warmed(app, opened, providers, contract)
  }
  const asked = steps.map((step) => ({ to: step.to, gas: step.gas ?? 100_000, ...(step.value === undefined ? {} : { value: step.value }), ...(step.data === undefined ? {} : { data: { $hex: step.data } }) }))
  const pending = runCode(opened.site, opened.view, 'ETH_0_1', [{ fn: 'sendSeries', args: [{ chainId: 1, steps: asked }] }], { groups: ['series'] })
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  const inSheet = await stepsOf(sheet)
  await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  expect((await pending).steps).toEqual([{ ok: false, code: 'denied' }])
  return { ...read, steps: inSheet }
}

/** The lines the browser's log holds about name calls so far, from the words every one starts with. */
export const linesOf = (app: ElectronApplication): string[] => mainOutput(app).split('\n').filter((line) => line.includes(WORDS_FROM)).map((line) => line.slice(line.indexOf(WORDS_FROM)))

/** The value of a row of the sheet, shell rows and the payload's alike. */
export const rowOf = (read: ConfirmText, label: string): string | undefined => read.shellRows.concat(read.payloadRows).find((row) => row.startsWith(`${label}: `))?.slice(label.length + 2)

// The rig the specs of the Bitcoin door share: a tab's tools with a world of held rows, asks and calls recorded, a real signer behind the fake sheet, and the Crypto's `page` run by the stand-in
// for the browser.
import { base64, hex } from '@scure/base'
import { expect } from 'vitest'
import { fail } from '../../../../../broker/errors.js'
import type { CompatReply } from '../../../../../broker/transport/compat-validation.js'
import type { CompatTools } from '../../../../../broker/transport/control-ctx.js'
import { ECDSA_SCHEME } from '../../../../../wallet/btc/btc-paths.js'
import { readPsbt } from '../../../../../wallet/btc/psbt-inspect.js'
import { BIP84, BIP86, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt } from '../../../../../wallet/btc/tests/psbt-fixtures.js'
import type { SpendInput } from '../../../../../wallet/btc/tests/psbt-fixtures.js'
import { signBtcPayload } from '../../../../../wallet/sign-payloads/btc.js'
import type { GivenScript } from '../../../../../wallet/btc/psbt-screen.js'
import { BITCOIN_DOOR } from '../../../integration/doors.js'
import type { KeyAsk } from '../../../integration/page-steps.js'
import { createDoorDriver } from '../../../tests/page-driver.js'
import { createBtcPage } from '../index.js'
import type { GivenAddress, WalletNetwork } from '../sats-connect.js'

export const ORIGIN = 'https://dapp.example'
export const PAYMENT = ownAddress(BIP84(0), 'p2wpkh')
export const ORDINALS = ownAddress(BIP86(0), 'p2tr')
export const STRANGER = ownAddress(BIP84(9), 'p2wpkh')
export const DESTINATION = ownScript(BIP84(30), 'p2wpkh')
export const GROUPS: Record<string, readonly string[]> = { BTC_0_1: ['addresses', 'sign'], BTC_NET_0_1_READONLY: ['read'], BTC_NET_0_1: ['read', 'broadcast'] }
export const TXID = 'ab'.repeat(32)

export interface GivenBitcoin {
  readonly network: WalletNetwork
  readonly addresses: readonly GivenAddress[]
  readonly scripts: readonly GivenScript[]
}

export const GIVEN: GivenBitcoin = {
  network: 'mainnet',
  addresses: [
    { purpose: 'payment', address: PAYMENT, publicKey: hex.encode(publicKeyAt(BIP84(0))), addressType: 'p2wpkh' },
    { purpose: 'ordinals', address: ORDINALS, publicKey: hex.encode(publicKeyAt(BIP86(0)).subarray(1)), addressType: 'p2tr' }
  ],
  scripts: [
    { address: PAYMENT, script: ownScript(BIP84(0), 'p2wpkh'), publicKey: publicKeyAt(BIP84(0)), path: BIP84(0), signs: true },
    { address: ORDINALS, script: ownScript(BIP86(0), 'p2tr'), publicKey: publicKeyAt(BIP86(0)), path: BIP86(0), signs: false }
  ]
}

export interface World {
  readonly held: Set<string>
  readonly asks: Array<{ codes: readonly string[], groups: readonly string[] }>
  readonly calls: Array<{ code: string, fn: string, args: readonly unknown[] }>
  readonly revoked: string[]
  /** The question places held now (a notice open). */
  readonly holds: number
  readonly abandon: AbortController
  /** Ends the notice as the question's own clock does (`noticeSignal`). */
  readonly noticeEnds: AbortController
  /** What the door recorded as declined, as `tools.decline` was told. */
  readonly declines: Array<{ codes: readonly string[], groups: readonly string[] }>
  readonly tools: CompatTools
}

export interface WorldOptions {
  readonly tab?: unknown
  /** The document in the tab that asked: the page after a reload is another document of the same tab. */
  readonly document?: unknown
  /** Another question of the frame is open, so it has no place to give. */
  readonly questionOpen?: boolean
  readonly ask?: (codes: readonly string[], groups: readonly string[], world: World) => Promise<void> | void
  /** Answers a call it names, throws to refuse one, and returns undefined to leave the rest to the fake wallet. */
  readonly call?: (code: string, fn: string, args: readonly unknown[], world: World) => Promise<unknown> | unknown
  readonly held?: readonly string[]
  readonly stillOn?: () => boolean
  /** The visit was already declined (a Not now earlier, on this or another code). */
  readonly declined?: boolean
}

export const row = (code: string, group: string): string => `${code}/${group}`
export const CONNECTED = [row('BTC_0_1', 'addresses'), row('BTC_NET_0_1_READONLY', 'read')]
export const COINS = [
  { txid: '11'.repeat(32), index: 0, sats: 50_000, height: 849_000 },
  { txid: '22'.repeat(32), index: 1, sats: 7_000, height: null },
  { txid: '33'.repeat(32), index: 0, sats: 20_000, height: 849_100 }
]

export function allowAll (codes: readonly string[], groups: readonly string[], world: World): void {
  for (const code of codes) for (const group of groups) if (GROUPS[code]?.includes(group) === true) world.held.add(row(code, group))
}

/** The signer is the real one, over the test phrase: a sheet is the person's Confirm, which the fake gives. */
export function signed (psbt: Uint8Array): { psbt: Uint8Array, txHex: string | null } {
  const outcome = signBtcPayload({ scheme: ECDSA_SCHEME, path: BIP84(0), payloadType: 'btc-psbt', payload: psbt, context: { chain: 'bitcoin', network: 'mainnet' } },
    { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => { const key = privateKeyAt(path); return key.length === 0 ? null : key } })
  if (!outcome.ok) throw fail('unavailable', outcome.reason)
  let txHex: string | null = null
  try { txHex = hex.encode((readPsbt(outcome.signature) as NonNullable<ReturnType<typeof readPsbt>>).extract()) } catch { /* not every input is signed */ }
  return { psbt: outcome.signature, txHex }
}

export function worldOf (options: WorldOptions = {}): World {
  const held = new Set<string>(options.held ?? [])
  const abandon = new AbortController()
  const noticeEnds = new AbortController()
  const noticeSignal = AbortSignal.any([abandon.signal, noticeEnds.signal])
  let declined = options.declined === true
  const world: { -readonly [K in keyof World]: World[K] } = { held, asks: [], calls: [], revoked: [], holds: 0, abandon, noticeEnds, declines: [], tools: undefined as unknown as CompatTools }
  world.tools = {
    abandoned: abandon.signal,
    noticeSignal: () => noticeSignal,
    declined: () => declined,
    decline: (codes, groups) => { world.declines.push({ codes, groups }); declined = true },
    caller: { window: () => undefined, stillOn: options.stillOn ?? (() => true), id: options.tab ?? 'tab', ...(options.document === undefined ? {} : { document: options.document }) },
    holds: (code, group) => held.has(row(code, group)),
    ask: async (codes, groups) => {
      world.asks.push({ codes, groups })
      await (options.ask ?? allowAll)(codes, groups, world)
    },
    call: async (code, fn, args) => {
      world.calls.push({ code, fn, args })
      // An override answers what it names; it returns undefined for the rest, which the fake wallet answers.
      const override = options.call === undefined ? undefined : await options.call(code, fn, args, world)
      if (override !== undefined) return override
      if (fn === 'getAddresses') return [PAYMENT]
      if (fn === 'signMessage') return 'c2lnbmVk'
      if (fn === 'signTransaction') return signed(args[0] as Uint8Array)
      if (fn === 'getUTXOs') return COINS
      if (fn === 'estimateFees') return { fastest: 20, fast: 10.2, normal: 4.2, economy: 1 }
      if (fn === 'buildTransaction') return { psbt: buildPsbt([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 50_000n, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT }], [{ script: DESTINATION, amount: 40_000n }]).bytes, feeSats: 800, changeSats: 9_200, changeAddress: PAYMENT }
      if (fn === 'broadcastTransaction') return TXID
      return null
    },
    holdQuestion: () => { if (options.questionOpen === true) throw fail('limit', 'a question is already open for this page'); world.holds += 1; return () => { world.holds -= 1 } },
    payGrant: async () => await Promise.reject(new Error('the Bitcoin provider asks for no payment')),
    revoke: (code, group) => { world.revoked.push(row(code, group)); return held.delete(row(code, group)) }
  }
  return world
}

export interface Site {
  readonly given: () => Promise<GivenBitcoin>
  readonly network: () => Promise<WalletNetwork>
}

/** The browser's answer to a `keys` step, over what a site of this wallet is given. */
export async function keysOf (site: Site, asks: readonly KeyAsk[]): Promise<unknown> {
  const format = (kind: string, network: WalletNetwork): string => network === 'mainnet' ? kind : `${kind}-${network}`
  if (asks.every((ask) => ask.path === 'site:network')) return [{ role: 'network', format: format('p2wpkh', await site.network()) }]
  const given = await site.given()
  return asks.flatMap((ask) => {
    // By role for the address the site was given, by path for another of its own.
    const role = ask.path.startsWith('site:') ? ask.path.slice('site:'.length) : 'named'
    const at = role === 'named' ? given.scripts.findIndex((entry) => entry.path === ask.path) : given.addresses.findIndex((entry) => entry.purpose === role)
    const script = given.scripts[at]
    const address = given.addresses[at]
    return script === undefined || address === undefined ? [] : [{ role, path: script.path, publicKey: script.publicKey, format: format(address.addressType, given.network) }]
  })
}

export const ROWS: ReadonlyArray<readonly [string, string]> = [['BTC_0_1', 'addresses'], ['BTC_0_1', 'sign'], ['BTC_NET_0_1_READONLY', 'read'], ['BTC_NET_0_1', 'read'], ['BTC_NET_0_1', 'broadcast']]

export function handlerOf (overrides: { site?: Site } = {}) {
  const gone: string[] = []
  const named: unknown[] = []
  const site = overrides.site ?? { given: async () => GIVEN, network: async () => 'mainnet' as const }
  const driver = createDoorDriver({
    page: createBtcPage(),
    coin: 'BTC_0_1',
    door: BITCOIN_DOOR,
    rows: ROWS,
    keys: async (asks) => await keysOf(site, asks),
    named: (also) => { named.push(also) },
    revoked: (origin) => { gone.push(origin) }
  })
  return { ...driver, gone, named }
}

export const ok = (result: unknown): CompatReply => ({ ok: true, result })
export const refused = (code: number): CompatReply => ({ ok: false, code, message: expect.any(String) as unknown as string })

export const spend = (extra: Partial<SpendInput> = {}): SpendInput => ({ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT, ...extra })
/** The person's other coin, at an index no address was given for, that lists the person's key. */
export const hidden = (): SpendInput => ({ script: ownScript(BIP84(7), 'p2wpkh'), amount: 80_000n, proof: true, path: BIP84(7), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT })
export const psbtOf = (inputs: SpendInput[]): string => base64.encode(buildPsbt(inputs, [{ script: DESTINATION, amount: inputs.reduce((total, input) => total + input.amount, 0n) - 1_000n }]).bytes)
export const signedInputsOf = (text: string): number[] => {
  const tx = readPsbt(base64.decode(text)) as NonNullable<ReturnType<typeof readPsbt>>
  return Array.from({ length: tx.inputsLength }, (_, index) => index).filter((index) => tx.getInput(index).finalScriptWitness !== undefined)
}
